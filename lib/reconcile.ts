export type RTxn = { id: string; txn_date: string; description: string; amount: number }
export type RItem = { id: string; supplier: string | null; document_date: string | null; total: number }
export type Match = {
  transaction_id: string
  extracted_item_id: string | null
  state: 'matched' | 'probable' | 'ignored'
  score: number | null
  reason: string
}

// Words that appear on bank statements but say nothing about who was paid
const NOISE = new Set([
  'pty', 'ltd', 'limited', 'cc', 'inc', 'co', 'the', 'and', 'of', 'pos', 'purchase', 'payment',
  'debit', 'card', 'ib', 'eft', 'dr', 'cr', 'order', 'ref', 'reference', 'online', 'za', 'sa',
])

const tokens = (s: string | null | undefined): string[] => {
  if (!s) return []
  const seen = new Set<string>()
  for (const w of s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ')) {
    if (w.length < 2 || /^\d+$/.test(w) || NOISE.has(w)) continue
    seen.add(w)
  }
  return [...seen]
}

const tokenMatch = (a: string, b: string) =>
  a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a)))

// What share of the supplier's name words appear in the bank description
const nameScore = (supplier: string[], description: string[]) => {
  if (supplier.length === 0) return 0
  const hit = supplier.filter((s) => description.some((d) => tokenMatch(s, d))).length
  return hit / supplier.length
}

const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000)

// Conservative rules for lines that normally have no supporting document
const IGNORE: { re: RegExp; reason: string }[] = [
  {
    re: /\b(bank|service|account|monthly|admin|administration|transaction|card|cash|atm|notification|statement|sms|overdraft)\s*(fee|fees|charge|charges)\b/i,
    reason: 'Looks like a bank charge',
  },
  { re: /\b(bank|service)\s+(fee|fees|charge|charges)\b/i, reason: 'Looks like a bank charge' },
  {
    re: /\b(credit interest|debit interest|interest (paid|received|charged|earned|debit|credit))\b/i,
    reason: 'Looks like bank interest',
  },
  {
    re: /\b(transfer (to|from) (savings|own account|call account|notice deposit|credit card)|own account transfer|internal transfer)\b/i,
    reason: 'Looks like a transfer between own accounts',
  },
]

const ignoreReason = (d: string): string | null => {
  for (const r of IGNORE) if (r.re.test(d)) return r.reason
  return null
}

type Cand = {
  t: RTxn
  i: RItem
  tier: 'exact' | 'probable'
  score: number
  why: string
  ambiguous?: boolean
}

export function runMatch(args: {
  transactions: RTxn[]
  items: RItem[]
  rejected: Set<string> // "transactionId|itemId"
}): Match[] {
  const byAmount = new Map<number, RItem[]>()
  const itemTokens = new Map<string, string[]>()
  for (const i of args.items) {
    const k = Math.round(i.total * 100)
    const arr = byAmount.get(k) ?? []
    arr.push(i)
    byAmount.set(k, arr)
    itemTokens.set(i.id, tokens(i.supplier))
  }

  const cands: Cand[] = []
  for (const t of args.transactions) {
    if (t.amount === 0) continue
    const abs = Math.abs(t.amount)
    const k = Math.round(abs * 100)
    const dt = tokens(t.description)

    for (const key of [k - 1, k, k + 1]) {
      for (const i of byAmount.get(key) ?? []) {
        if (Math.abs(abs - i.total) > 0.01) continue
        if (args.rejected.has(`${t.id}|${i.id}`)) continue

        const name = nameScore(itemTokens.get(i.id) ?? [], dt)
        const diff = i.document_date ? daysBetween(i.document_date, t.txn_date) : null
        const dateOk = diff !== null && diff >= -3 && diff <= 21
        const dateNear = diff !== null && diff >= -3 && diff <= 7

        let tier: 'exact' | 'probable' | null = null
        if (name >= 0.6 && dateOk) tier = 'exact'
        else if (name >= 0.3 || dateNear) tier = 'probable'
        if (!tier) continue

        const dateScore = diff === null ? 0 : Math.max(0, 1 - Math.abs(diff) / 45)
        const parts = ['Same amount']
        parts.push(
          name >= 0.6 ? 'supplier name matches' : name >= 0.3 ? 'supplier name partly matches' : 'supplier name not recognised'
        )
        if (diff === null) parts.push('the document has no date')
        else if (diff === 0) parts.push('same day')
        else if (diff > 0) parts.push(`paid ${diff} day${diff === 1 ? '' : 's'} after the document date`)
        else parts.push(`${-diff} day${diff === -1 ? '' : 's'} before the document date`)

        cands.push({
          t,
          i,
          tier,
          score: Math.round(((tier === 'exact' ? 1 : 0) + name * 0.6 + dateScore * 0.4) * 100) / 100,
          why: parts.join(', '),
        })
      }
    }
  }

  // If two documents fit one payment about equally well (or the other way round),
  // do not guess: send them to a human.
  const exact = cands.filter((c) => c.tier === 'exact')
  const flag = (key: (c: Cand) => string) => {
    const groups = new Map<string, Cand[]>()
    for (const c of exact) {
      const g = groups.get(key(c)) ?? []
      g.push(c)
      groups.set(key(c), g)
    }
    for (const g of groups.values()) {
      if (g.length < 2) continue
      g.sort((a, b) => b.score - a.score)
      for (const c of g) if (g[0].score - c.score <= 0.05) c.ambiguous = true
    }
  }
  flag((c) => c.t.id)
  flag((c) => c.i.id)
  for (const c of cands) {
    if (c.ambiguous) {
      c.tier = 'probable'
      c.why += '. More than one document could fit, so please check'
    }
  }

  cands.sort((a, b) => (a.tier === b.tier ? b.score - a.score : a.tier === 'exact' ? -1 : 1))

  const out: Match[] = []
  const usedT = new Set<string>()
  const usedI = new Set<string>()
  for (const c of cands) {
    if (usedT.has(c.t.id) || usedI.has(c.i.id)) continue
    usedT.add(c.t.id)
    usedI.add(c.i.id)
    out.push({
      transaction_id: c.t.id,
      extracted_item_id: c.i.id,
      state: c.tier === 'exact' ? 'matched' : 'probable',
      score: c.score,
      reason: c.why,
    })
  }

  for (const t of args.transactions) {
    if (usedT.has(t.id)) continue
    const reason = t.amount === 0 ? 'Zero amount line (such as an opening balance)' : ignoreReason(t.description)
    if (reason) out.push({ transaction_id: t.id, extracted_item_id: null, state: 'ignored', score: null, reason })
  }

  return out
}
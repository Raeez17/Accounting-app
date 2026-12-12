export type ATxn = { id: string; import_id: string | null; txn_date: string; description: string; amount: number }
export type AItem = { id: string; supplier: string | null; document_date: string | null; total: number }
export type AImport = {
  id: string
  statement_start: string | null
  statement_end: string | null
  opening_balance: number | null
  closing_balance: number | null
  reconciles: boolean | null
  account_label: string | null
}
export type Finding = {
  kind: 'unusual_amount' | 'duplicate_payment' | 'missing_recurring' | 'balance_mismatch' | 'statement_gap'
  severity: 'high' | 'medium' | 'info'
  message: string
  fingerprint: string
  txn_id?: string
  item_id?: string
  import_id?: string
}

export const LOOKBACK_DAYS = 180

// ---------- helpers ----------
const NOISE = new Set([
  'pty', 'ltd', 'limited', 'inc', 'the', 'and', 'pos', 'purchase', 'payment', 'debit', 'credit',
  'card', 'order', 'ref', 'reference', 'online', 'cpt', 'jhb', 'dbn', 'pta', 'account', 'acc',
  'transfer', 'app', 'fnb', 'absa', 'nedbank', 'capitec', 'from', 'for', 'tfr',
])

// The first two meaningful words, so "BUILDERS WAREHOUSE 4521 CPT" and
// "Builders Warehouse (Pty) Ltd" end up with the same key.
export function payeeKey(s: string | null | undefined): string {
  if (!s) return ''
  const out: string[] = []
  for (const w of s.toLowerCase().replace(/[^a-z]+/g, ' ').split(' ')) {
    if (w.length < 3 || NOISE.has(w)) continue
    out.push(w)
    if (out.length === 2) break
  }
  return out.join(' ')
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  const n = s.length
  if (n === 0) return 0
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2
}

const money = (n: number) => {
  const [i, d] = Math.abs(n).toFixed(2).split('.')
  return (n < 0 ? '-' : '') + 'R' + i.replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + '.' + d
}

const fmtDate = (d: string) =>
  new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

const monthLabel = (m: string) =>
  new Date(m + '-01T00:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })

const short = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 40)

const dayDiff = (a: string, b: string) =>
  Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000)
const addDays = (d: string, n: number) =>
  new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10)
const monthOf = (d: string) => d.slice(0, 7)
const addMonths = (m: string, n: number) => {
  const [y, mo] = m.split('-').map(Number)
  const t = y * 12 + (mo - 1) + n
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`
}
const monthStart = (m: string) => m + '-01'
const monthEnd = (m: string) => addDays(addMonths(m, 1) + '-01', -1)

function groupBy<T>(rows: T[], key: (r: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>()
  for (const r of rows) {
    const k = key(r)
    if (!k) continue
    const g = m.get(k)
    if (g) g.push(r)
    else m.set(k, [r])
  }
  return m
}

// Months that a statement covers (allowing a few days of slack at each end)
export function coveredMonths(imports: AImport[]): Set<string> {
  const ranges = imports
    .filter((i) => i.statement_start && i.statement_end && i.reconciles !== false)
    .map((i) => [i.statement_start as string, i.statement_end as string] as [string, string])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))

  const merged: [string, string][] = []
  for (const r of ranges) {
    const last = merged[merged.length - 1]
    if (last && dayDiff(last[1], r[0]) <= 3) {
      if (r[1] > last[1]) last[1] = r[1]
    } else merged.push([r[0], r[1]])
  }

  const out = new Set<string>()
  for (const [s, e] of merged) {
    let m = monthOf(s)
    while (m <= monthOf(e)) {
      if (s <= addDays(monthStart(m), 6) && e >= addDays(monthEnd(m), -6)) out.add(m)
      m = addMonths(m, 1)
    }
  }
  return out
}

type Row = { id: string; key: string; amount: number; date: string }

function findUnusual(rows: Row[], since: string) {
  const out: (Row & { median: number; count: number })[] = []
  for (const g of groupBy(rows, (r) => r.key).values()) {
    if (g.length < 5) continue
    for (const r of g) {
      if (r.date < since) continue
      const med = median(g.filter((x) => x.id !== r.id).map((x) => x.amount))
      if (med > 0 && r.amount >= med * 3 && r.amount - med >= 200) out.push({ ...r, median: med, count: g.length })
    }
  }
  return out
}

// ---------- the checks ----------
export function detectAnomalies(a: { txns: ATxn[]; items: AItem[]; imports: AImport[]; today: string }): Finding[] {
  const since = addDays(a.today, -LOOKBACK_DAYS)
  const out: Finding[] = []
  const outs = a.txns.filter((t) => t.amount < 0)
  const txById = new Map(a.txns.map((t) => [t.id, t]))

  // 1a. Unusually large payments
  const payRows: Row[] = outs.map((t) => ({ id: t.id, key: payeeKey(t.description), amount: -t.amount, date: t.txn_date }))
  for (const u of findUnusual(payRows, since)) {
    const t = txById.get(u.id)
    if (!t) continue
    out.push({
      kind: 'unusual_amount',
      severity: 'medium',
      message: `${money(u.amount)} on ${fmtDate(u.date)} (${short(t.description)}) is about ${Math.round((u.amount / u.median) * 10) / 10} times the usual ${money(u.median)} for this payee, based on ${u.count - 1} earlier payments.`,
      fingerprint: `unusual:txn:${u.id}`,
      txn_id: t.id,
      import_id: t.import_id ?? undefined,
    })
  }

  // 1b. Unusually large documents
  const docs = a.items.filter((i) => i.document_date)
  const docRows: Row[] = docs.map((i) => ({ id: i.id, key: payeeKey(i.supplier), amount: i.total, date: i.document_date as string }))
  const docById = new Map(docs.map((i) => [i.id, i]))
  for (const u of findUnusual(docRows, since)) {
    const d = docById.get(u.id)
    if (!d) continue
    out.push({
      kind: 'unusual_amount',
      severity: 'medium',
      message: `The ${short(d.supplier ?? 'supplier')} document for ${money(u.amount)} dated ${fmtDate(u.date)} is about ${Math.round((u.amount / u.median) * 10) / 10} times the usual ${money(u.median)}, based on ${u.count - 1} earlier documents.`,
      fingerprint: `unusual:doc:${u.id}`,
      item_id: d.id,
    })
  }

  // 2. Possible double payments: same amount, same payee, within 3 days
  const big = outs.filter((t) => t.amount <= -100)
  const dupGroups = groupBy(
    big,
    (t) => `${Math.round(-t.amount * 100)}|${payeeKey(t.description) || t.description.toLowerCase().replace(/\s+/g, ' ').trim()}`
  )
  for (const g of dupGroups.values()) {
    g.sort((x, y) => (x.txn_date < y.txn_date ? -1 : x.txn_date > y.txn_date ? 1 : 0))
    for (let k = 1; k < g.length; k++) {
      const p = g[k - 1]
      const c = g[k]
      if (c.txn_date < since || dayDiff(p.txn_date, c.txn_date) > 3) continue
      out.push({
        kind: 'duplicate_payment',
        severity: 'medium',
        message: `Two payments of ${money(-c.amount)} to ${short(c.description)} within 3 days (${fmtDate(p.txn_date)} and ${fmtDate(c.txn_date)}). Check this was not paid twice.`,
        fingerprint: `dup:${p.id}:${c.id}`,
        txn_id: c.id,
        import_id: c.import_id ?? undefined,
      })
    }
  }

  // 3a. A regular monthly payment that is missing from the latest covered month
  const covered = [...coveredMonths(a.imports)].sort()
  const latest = covered[covered.length - 1]
  if (latest) {
    const prior = [1, 2, 3, 4].map((n) => addMonths(latest, -n))
    for (const [key, g] of groupBy(outs, (t) => payeeKey(t.description))) {
      if (/fee|interest|charge/.test(key)) continue
      const byMonth = new Map<string, number[]>()
      for (const t of g) {
        const m = monthOf(t.txn_date)
        const arr = byMonth.get(m) ?? []
        arr.push(-t.amount)
        byMonth.set(m, arr)
      }
      if (byMonth.has(latest)) continue
      const present = prior.filter((m) => byMonth.has(m))
      if (present.length < 3) continue
      const amts = present.map((m) => median(byMonth.get(m) as number[]))
      const med = median(amts)
      if (med < 100) continue
      if (amts.filter((x) => Math.abs(x - med) <= med * 0.35).length < 3) continue
      const last = g.reduce((p, c) => (c.txn_date > p.txn_date ? c : p))
      out.push({
        kind: 'missing_recurring',
        severity: 'medium',
        message: `A payment of about ${money(med)} to ${short(last.description)} appeared in ${present.length} of the 4 months before ${monthLabel(latest)}, but not in ${monthLabel(latest)}. It may have been paid from another account, or it is missing.`,
        fingerprint: `recurring:pay:${key}:${latest}`,
      })
    }
  }

  // 3b. A supplier who sends a document every month but nothing arrived last month
  const today = a.today
  if (Number(today.slice(8, 10)) >= 10) {
    const target = addMonths(monthOf(today), -1)
    const prior = [1, 2, 3, 4].map((n) => addMonths(target, -n))
    for (const [, g] of groupBy(docs, (i) => payeeKey(i.supplier))) {
      const months = new Set(g.map((i) => monthOf(i.document_date as string)))
      if (months.has(target)) continue
      const present = prior.filter((m) => months.has(m))
      if (present.length < 3) continue
      const last = g.reduce((p, c) => ((c.document_date as string) > (p.document_date as string) ? c : p))
      out.push({
        kind: 'missing_recurring',
        severity: 'medium',
        message: `${short(last.supplier ?? 'This supplier')} sent a document in ${present.length} of the 4 months before ${monthLabel(target)}, but none has arrived for ${monthLabel(target)}.`,
        fingerprint: `recurring:doc:${payeeKey(last.supplier)}:${target}`,
        item_id: last.id,
      })
    }
  }

  // 4. Statement continuity: opening balance should equal the previous closing balance
  const usable = a.imports.filter(
    (i): i is AImport & { statement_start: string; statement_end: string } =>
      !!i.statement_start && !!i.statement_end && i.reconciles !== false
  )
  for (const g of groupBy(usable, (i) => (i.account_label ?? '').trim().toLowerCase() || '_').values()) {
    g.sort((x, y) => (x.statement_start < y.statement_start ? -1 : x.statement_start > y.statement_start ? 1 : 0))
    let prev = g[0]
    for (let k = 1; k < g.length; k++) {
      const cur = g[k]
      if (cur.statement_start <= prev.statement_end) {
        if (cur.statement_end > prev.statement_end) prev = cur
        continue
      }
      const gap = dayDiff(prev.statement_end, cur.statement_start)
      if (gap > 45) {
        out.push({
          kind: 'statement_gap',
          severity: 'medium',
          message: `No bank statement covers ${fmtDate(addDays(prev.statement_end, 1))} to ${fmtDate(addDays(cur.statement_start, -1))} (${gap} days).`,
          fingerprint: `gap:${prev.id}:${cur.id}`,
          import_id: cur.id,
        })
      } else if (
        prev.closing_balance !== null &&
        cur.opening_balance !== null &&
        Math.abs(prev.closing_balance - cur.opening_balance) > 0.05
      ) {
        const diff = Math.round((cur.opening_balance - prev.closing_balance) * 100) / 100
        out.push({
          kind: 'balance_mismatch',
          severity: 'high',
          message: `The statement starting ${fmtDate(cur.statement_start)} opens at ${money(cur.opening_balance)}, but the previous statement closed at ${money(prev.closing_balance)} on ${fmtDate(prev.statement_end)}. Difference: ${money(diff)}. A statement may be missing, or a balance was misread.`,
          fingerprint: `bal:${prev.id}:${cur.id}`,
          import_id: cur.id,
        })
      }
      prev = cur
    }
  }

  const rank = { high: 0, medium: 1, info: 2 }
  out.sort((x, y) => rank[x.severity] - rank[y.severity])
  return out
}
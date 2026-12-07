export type Txn = { txn_date: string; description: string; amount: number; balance: number | null }
export type DateFmt = 'dmy' | 'mdy'

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
}

const round2 = (n: number) => Math.round(n * 100) / 100

// Handles: -1234.56  (1 234,56)  1,234.56  R1 234,56  123.45 DR  123.45 CR
export function parseAmount(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null
  let t = String(raw).trim()
  if (!t) return null

  let neg = false
  if (/^\(.*\)$/.test(t)) {
    neg = true
    t = t.slice(1, -1)
  }
  if (/(dr|db)\.?\s*$/i.test(t)) {
    neg = true
    t = t.replace(/\s*(dr|db)\.?\s*$/i, '')
  } else if (/cr\.?\s*$/i.test(t)) {
    t = t.replace(/\s*cr\.?\s*$/i, '')
  }
  if (/^-/.test(t) || /-\s*$/.test(t)) neg = true

  t = t.replace(/[^0-9.,]/g, '')
  if (!t) return null

  const hasComma = t.includes(',')
  const hasDot = t.includes('.')
  if (hasComma && hasDot) {
    t = t.lastIndexOf(',') > t.lastIndexOf('.') ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '')
  } else if (hasComma) {
    t = /^\d{1,3}(,\d{3})+$/.test(t) ? t.replace(/,/g, '') : t.replace(',', '.')
  } else if (hasDot && (t.match(/\./g) || []).length > 1) {
    t = t.replace(/\./g, '')
  }

  const n = Number(t)
  if (!Number.isFinite(n)) return null
  return round2(neg ? -n : n)
}

function build(y: number, m: number, d: number): string | null {
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null
  const dt = new Date(Date.UTC(y, m - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null
  return dt.toISOString().slice(0, 10)
}

// ISO dates and "03 Mar 2026" are unambiguous. 03/04/2026 follows the chosen format.
export function parseDate(raw: unknown, fmt: DateFmt): string | null {
  if (raw === null || raw === undefined) return null
  const t = String(raw).trim()
  if (!t) return null

  let m = t.match(/^(\d{4})[\/\-.\s]?(\d{2})[\/\-.\s]?(\d{2})/)
  if (m) return build(+m[1], +m[2], +m[3])

  m = t.match(/^(\d{1,2})[\s\-\/.,]+([A-Za-z]{3,9})[\s\-\/.,]+(\d{2,4})/)
  if (m) {
    const mon = MONTHS[m[2].slice(0, 3).toLowerCase()]
    if (!mon) return null
    let y = +m[3]
    if (m[3].length === 2) y += 2000
    return build(y, mon, +m[1])
  }

  m = t.match(/^(\d{1,2})[\/\-.\s](\d{1,2})[\/\-.\s](\d{2,4})/)
  if (m) {
    let y = +m[3]
    if (m[3].length === 2) y += 2000
    const a = +m[1]
    const b = +m[2]
    return fmt === 'mdy' ? build(y, a, b) : build(y, b, a)
  }
  return null
}

// Some banks list newest first. Put everything in date order.
export function orderChronological(txns: Txn[]): Txn[] {
  if (txns.length > 1 && txns[0].txn_date > txns[txns.length - 1].txn_date) return [...txns].reverse()
  return txns
}

// A stable fingerprint per transaction. Two genuinely identical rows on the same
// day get different numbers, so they are both kept.
export function withKeys(txns: Txn[]) {
  const seen = new Map<string, number>()
  return txns.map((t) => {
    const base = [
      t.txn_date,
      t.amount.toFixed(2),
      t.description.toLowerCase().replace(/\s+/g, ' ').trim(),
      t.balance === null ? '' : t.balance.toFixed(2),
    ].join('|')
    const n = (seen.get(base) ?? 0) + 1
    seen.set(base, n)
    return { ...t, dedupe_key: `${base}|${n}` }
  })
}

export function summarise(txns: Txn[], opening: number | null, closing: number | null) {
  const sum = round2(txns.reduce((s, t) => s + t.amount, 0))
  const first = txns[0]
  const last = txns[txns.length - 1]
  let o = opening
  let c = closing
  if (o === null && first && first.balance !== null) o = round2(first.balance - first.amount)
  if (c === null && last && last.balance !== null) c = last.balance
  const diff = o !== null && c !== null ? round2(o + sum - c) : null
  return {
    sum,
    opening: o,
    closing: c,
    diff,
    reconciles: diff === null ? null : Math.abs(diff) <= 0.05,
  }
}

export function explain(s: ReturnType<typeof summarise>): string | null {
  if (s.reconciles === true) return null
  if (s.reconciles === null) {
    return 'Opening or closing balance is missing, so the total could not be checked against the statement.'
  }
  return `Transactions do not add up to the statement: the difference is ${Math.abs(s.diff as number).toFixed(2)}. A row may be missing, misread, or have the wrong sign. Check against the original before relying on this.`
}
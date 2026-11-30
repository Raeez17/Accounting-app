export type Fields = {
  doc_type: string
  supplier: string
  document_date: string
  subtotal: number | null
  tax: number | null
  total: number | null
  opening_balance: number | null
  closing_balance: number | null
}

export const toNum = (v: string): number | null => {
  const t = v.trim().replace(/\s/g, '').replace(',', '.')
  if (t === '') return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

export function checkItem(
  f: Fields,
  period: { start_date: string; end_date: string } | null,
  today: string,
  isDuplicate: boolean
): string[] {
  const flags: string[] = []

  if (f.doc_type === 'bank_statement') {
    if (f.opening_balance === null) flags.push('Opening balance missing.')
    if (f.closing_balance === null) flags.push('Closing balance missing.')
    return flags
  }

  if (f.total === null) flags.push('Total amount missing.')
  if (
    f.subtotal !== null &&
    f.tax !== null &&
    f.total !== null &&
    Math.abs(f.subtotal + f.tax - f.total) > 0.05
  ) {
    flags.push('Subtotal plus tax does not equal the total.')
  }
  if (!f.supplier.trim()) flags.push('Supplier missing.')

  if (!f.document_date) {
    flags.push('Date missing.')
  } else {
    if (today && f.document_date > today) flags.push('Date is in the future.')
    if (period && (f.document_date < period.start_date || f.document_date > period.end_date)) {
      flags.push('Date is outside this period.')
    }
  }

  if (isDuplicate) flags.push('Possible duplicate of an earlier document.')
  return flags
}
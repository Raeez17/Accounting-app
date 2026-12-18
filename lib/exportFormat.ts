export type Kind = 'documents' | 'cashbook'
export type DateFmt = 'iso' | 'dmy' | 'mdy'
export type FieldType = 'text' | 'date' | 'num'
export type Col = { field: string; header: string }
export type Opts = { dateFmt: DateFmt; decimal: '.' | ','; thousands: '' | ',' | '.' | ' '; delimiter: ',' | ';' }
export type Raw = Record<string, string | number | null>
export type Cell = string | number | Date | null

export const DEFAULT_OPTS: Opts = { dateFmt: 'iso', decimal: '.', thousands: ',', delimiter: ',' }

export const FIELDS: Record<Kind, { key: string; label: string; type: FieldType }[]> = {
  documents: [
    { key: 'client', label: 'Client', type: 'text' },
    { key: 'document_date', label: 'Document date', type: 'date' },
    { key: 'supplier', label: 'Supplier', type: 'text' },
    { key: 'document_number', label: 'Document number', type: 'text' },
    { key: 'doc_type', label: 'Document type', type: 'text' },
    { key: 'currency', label: 'Currency', type: 'text' },
    { key: 'subtotal', label: 'Subtotal (before tax)', type: 'num' },
    { key: 'tax', label: 'Tax (VAT)', type: 'num' },
    { key: 'total', label: 'Total', type: 'num' },
    { key: 'notes', label: 'Notes', type: 'text' },
    { key: 'payment_status', label: 'Payment status', type: 'text' },
    { key: 'payment_date', label: 'Payment date', type: 'date' },
    { key: 'bank_description', label: 'Bank description', type: 'text' },
    { key: 'source_file', label: 'Original file name', type: 'text' },
  ],
  cashbook: [
    { key: 'client', label: 'Client', type: 'text' },
    { key: 'txn_date', label: 'Transaction date', type: 'date' },
    { key: 'description', label: 'Description', type: 'text' },
    { key: 'amount', label: 'Amount (money out is negative)', type: 'num' },
    { key: 'money_in', label: 'Money in', type: 'num' },
    { key: 'money_out', label: 'Money out', type: 'num' },
    { key: 'balance', label: 'Running balance', type: 'num' },
    { key: 'match_status', label: 'Document status', type: 'text' },
    { key: 'category', label: 'Category', type: 'text' },
    { key: 'category_type', label: 'Category type', type: 'text' },
    { key: 'supplier', label: 'Matched supplier', type: 'text' },
    { key: 'document_number', label: 'Matched document number', type: 'text' },
    { key: 'document_date', label: 'Matched document date', type: 'date' },
    { key: 'doc_subtotal', label: 'Document subtotal', type: 'num' },
    { key: 'doc_tax', label: 'Document tax (VAT)', type: 'num' },
    { key: 'doc_total', label: 'Document total', type: 'num' },
    { key: 'statement_check', label: 'Statement check', type: 'text' },
    { key: 'bank_name', label: 'Bank', type: 'text' },
    { key: 'account_label', label: 'Account label', type: 'text' },
  ],
}

export const PRESETS: Record<Kind, { name: string; cols: Col[] }[]> = {
  documents: [
    {
      name: 'Standard documents',
      cols: [
        { field: 'client', header: 'Client' },
        { field: 'document_date', header: 'Date' },
        { field: 'supplier', header: 'Supplier' },
        { field: 'document_number', header: 'Reference' },
        { field: 'doc_type', header: 'Type' },
        { field: 'currency', header: 'Currency' },
        { field: 'subtotal', header: 'Net' },
        { field: 'tax', header: 'VAT' },
        { field: 'total', header: 'Gross' },
        { field: 'payment_status', header: 'Payment status' },
      ],
    },
    {
      name: 'Minimal (date, supplier, reference, amount)',
      cols: [
        { field: 'document_date', header: 'Date' },
        { field: 'supplier', header: 'Supplier' },
        { field: 'document_number', header: 'Reference' },
        { field: 'total', header: 'Amount' },
      ],
    },
  ],
  cashbook: [
    {
      name: 'Standard cash book',
      cols: [
        { field: 'client', header: 'Client' },
        { field: 'txn_date', header: 'Date' },
        { field: 'description', header: 'Description' },
        { field: 'money_in', header: 'Money in' },
        { field: 'money_out', header: 'Money out' },
        { field: 'balance', header: 'Balance' },
        { field: 'match_status', header: 'Status' },
        { field: 'category', header: 'Category' },
        { field: 'supplier', header: 'Supplier' },
        { field: 'document_number', header: 'Document no.' },
        { field: 'doc_tax', header: 'VAT' },
        { field: 'doc_total', header: 'Document total' },
      ],
    },
    {
      name: 'Bank import style (date, description, amount)',
      cols: [
        { field: 'txn_date', header: 'Date' },
        { field: 'description', header: 'Description' },
        { field: 'amount', header: 'Amount' },
      ],
    },
  ],
}

const typeOf = (kind: Kind, field: string): FieldType =>
  FIELDS[kind].find((f) => f.key === field)?.type ?? 'text'

export function fmtDate(d: string, f: DateFmt): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d)
  if (!m) return d
  if (f === 'dmy') return `${m[3]}/${m[2]}/${m[1]}`
  if (f === 'mdy') return `${m[2]}/${m[3]}/${m[1]}`
  return d
}

export function formatNumber(value: number, opts: Opts): string {
  const [whole, fraction] = value.toFixed(2).split('.')
  const grouped = opts.thousands
    ? whole.replace(/\B(?=(\d{3})+(?!\d))/g, opts.thousands)
    : whole
  return `${grouped}${opts.decimal}${fraction}`
}

const excelNumberFormat = (opts: Opts) =>
  `${opts.thousands ? `#${opts.thousands}##0` : '0'}${opts.decimal}00`

const excelDateFormat: Record<DateFmt, string> = {
  iso: 'yyyy-mm-dd',
  dmy: 'dd/mm/yyyy',
  mdy: 'mm/dd/yyyy',
}

// Stops spreadsheet programs treating text as a formula (CSV injection)
const safeText = (s: string) => (/^[=+\-@\t\r]/.test(s) ? "'" + s : s)

export function buildTable(kind: Kind, cols: Col[], raws: Raw[], o: Opts, csv: boolean) {
  const types = cols.map((c) => typeOf(kind, c.field))
  const rows: Cell[][] = raws.map((r) =>
    cols.map((c, i): Cell => {
      const v = r[c.field]
      if (v === null || v === undefined || v === '') return csv ? '' : null
      const t = types[i]
      if (t === 'num') {
        const n = Number(v)
        if (!Number.isFinite(n)) return csv ? '' : null
        return csv ? formatNumber(n, o) : Math.round(n * 100) / 100
      }
      if (t === 'date') {
        const date = String(v).slice(0, 10)
        if (csv) return fmtDate(date, o.dateFmt)
        const parsed = new Date(`${date}T00:00:00.000Z`)
        return Number.isNaN(parsed.getTime()) ? null : parsed
      }
      const s = String(v)
      return csv ? safeText(s) : s
    })
  )
  return { headers: cols.map((c) => c.header), rows, types }
}

export function toCsv(headers: string[], rows: Cell[][], delimiter: string): string {
  const esc = (v: Cell) => {
    const s = v === null ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v)
    return s.includes(delimiter) || /["\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
  }
  // The leading mark helps Excel read accented characters correctly
  return '\uFEFF' + [headers, ...rows].map((r) => r.map(esc).join(delimiter)).join('\r\n') + '\r\n'
}

export async function buildXlsx(
  headers: string[],
  rows: Cell[][],
  types: FieldType[],
  sheetName: string,
  opts: Opts = DEFAULT_OPTS
): Promise<Blob> {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet(sheetName.replace(/[\[\]:*?/\\]/g, ' ').slice(0, 31) || 'Export')
  ws.addRow(headers)
  for (const r of rows) ws.addRow(r)
  ws.getRow(1).font = { bold: true }
  types.forEach((t, i) => {
    const col = ws.getColumn(i + 1)
    col.width = 20
    if (t === 'num') col.numFmt = excelNumberFormat(opts)
    if (t === 'date') col.numFmt = excelDateFormat[opts.dateFmt]
  })
  const buf = await wb.xlsx.writeBuffer()
  return new Blob([buf], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
}

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}
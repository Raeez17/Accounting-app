// Reads an .xlsx file in the browser and returns every visible sheet as rows of text.
export type SheetData = { name: string; rows: string[][]; truncated: boolean }

export const MAX_XLSX_BYTES = 5 * 1024 * 1024
export const MAX_XLSX_ROWS = 20000

function cellToString(v: any): string {
  if (v === null || v === undefined) return ''
  if (typeof v === 'string') return v
  if (typeof v === 'number') return Number.isFinite(v) ? String(Math.round(v * 1e6) / 1e6) : ''
  if (typeof v === 'boolean') return ''
  // Real date cells become YYYY-MM-DD, so there is no day/month guesswork
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10)
  if (typeof v === 'object') {
    if ('result' in v) return cellToString(v.result) // formula: use the saved result
    if (Array.isArray(v.richText)) return v.richText.map((r: any) => String(r?.text ?? '')).join('')
    if ('text' in v) return cellToString(v.text) // hyperlink
    return '' // error values such as #N/A
  }
  return ''
}

export async function readWorkbook(buf: ArrayBuffer): Promise<SheetData[]> {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(buf)

  const out: SheetData[] = []
  for (const ws of wb.worksheets) {
    if (ws.state && ws.state !== 'visible') continue

    const rows: string[][] = []
    let truncated = false
    ws.eachRow({ includeEmpty: false }, (row, n) => {
      if (n > MAX_XLSX_ROWS) {
        truncated = true
        return
      }
      const vals = Array.isArray(row.values) ? row.values.slice(1) : []
      rows[n - 1] = Array.from(vals, (v) => cellToString(v))
    })
    // Keep Excel's own row numbers: rows with nothing in them become empty rows
    for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = []

    if (rows.some((r) => r.some((c) => c.trim()))) out.push({ name: ws.name, rows, truncated })
  }
  return out
}
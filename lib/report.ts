import { toCsv } from '@/lib/exportFormat'

export type Kind = 'income' | 'expense' | 'other'
export type RCat = { id: string; name: string; kind: Kind; code: string | null }
export type RTxn = {
  id: string
  import_id: string | null
  txn_date: string
  description: string
  amount: number
  bad: boolean
  account_label: string | null
  bank_name: string | null
}
export type CatRow = { cat: RCat; byMonth: Record<string, number>; total: number; lines: RTxn[] }

export type Report = {
  months: string[]
  income: CatRow[]
  expense: CatRow[]
  other: CatRow[]
  incomeBy: Record<string, number>
  incomeAll: number
  expenseBy: Record<string, number>
  expenseAll: number
  netBy: Record<string, number>
  netAll: number
  cashMovementBy: Record<string, number>
  cashMovementAll: number
  transactionsByMonth: Record<string, number>
  otherAll: number
  uncatIn: Record<string, number>
  uncatInAll: number
  uncatOut: Record<string, number>
  uncatOutAll: number
  uncatLines: RTxn[]
  counts: {
    included: number
    categorised: number
    uncategorised: number
    excludedBad: number
    includedBad: number
    opposite: number
  }
}

const r2 = (n: number) => Math.round(n * 100) / 100

export const money = (n: number) => {
  const v = Math.round(n * 100) / 100
  if (v === 0) return '0.00'
  const [i, d] = Math.abs(v).toFixed(2).split('.')
  return (v < 0 ? '-' : '') + i.replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + '.' + d
}

export const monthLabel = (m: string) =>
  new Date(m + '-01T00:00:00Z').toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' })

export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = []
  let y = Number(from.slice(0, 4))
  let m = Number(from.slice(5, 7))
  const ey = Number(to.slice(0, 4))
  const em = Number(to.slice(5, 7))
  while ((y < ey || (y === ey && m <= em)) && out.length <= 120) {
    out.push(`${y}-${String(m).padStart(2, '0')}`)
    m++
    if (m > 12) {
      m = 1
      y++
    }
  }
  return out
}

export function buildReport(a: {
  txns: RTxn[]
  assigns: Record<string, string>
  cats: RCat[]
  months: string[]
  excludeBad: boolean
}): Report {
  const catById = new Map(a.cats.map((c) => [c.id, c]))
  const zero = () => Object.fromEntries(a.months.map((m) => [m, 0])) as Record<string, number>
  const rows = new Map<string, CatRow>()
  const uncatIn = zero()
  const uncatOut = zero()
  const cashMovementBy = zero()
  const transactionsByMonth = zero()
  const uncatLines: RTxn[] = []
  const counts = { included: 0, categorised: 0, uncategorised: 0, excludedBad: 0, includedBad: 0, opposite: 0 }

  for (const t of a.txns) {
    if (t.bad && a.excludeBad) {
      counts.excludedBad++
      continue
    }
    const month = t.txn_date.slice(0, 7)
    if (!(month in uncatIn)) continue
    if (t.bad) counts.includedBad++
    counts.included++
    cashMovementBy[month] = r2(cashMovementBy[month] + t.amount)
    transactionsByMonth[month]++

    const cat = a.assigns[t.id] ? catById.get(a.assigns[t.id]) : undefined
    if (!cat) {
      counts.uncategorised++
      uncatLines.push(t)
      if (t.amount > 0) uncatIn[month] = r2(uncatIn[month] + t.amount)
      else uncatOut[month] = r2(uncatOut[month] - t.amount)
      continue
    }

    counts.categorised++
    let row = rows.get(cat.id)
    if (!row) {
      row = { cat, byMonth: zero(), total: 0, lines: [] }
      rows.set(cat.id, row)
    }
    // Expenses are shown as positive numbers. Income and "other" keep the bank's sign.
    const v = cat.kind === 'expense' ? -t.amount : t.amount
    row.byMonth[month] = r2(row.byMonth[month] + v)
    row.total = r2(row.total + v)
    row.lines.push(t)
    if ((cat.kind === 'income' && t.amount < 0) || (cat.kind === 'expense' && t.amount > 0)) counts.opposite++
  }

  const group = (k: Kind) =>
    [...rows.values()].filter((r) => r.cat.kind === k).sort((x, y) => x.cat.name.localeCompare(y.cat.name))
  const sum = (list: CatRow[]) => {
    const by = zero()
    let all = 0
    for (const r of list) {
      for (const m of a.months) by[m] = r2(by[m] + r.byMonth[m])
      all = r2(all + r.total)
    }
    return { by, all }
  }

  const income = group('income')
  const expense = group('expense')
  const other = group('other')
  const inc = sum(income)
  const exp = sum(expense)
  const oth = sum(other)
  const netBy = zero()
  for (const m of a.months) netBy[m] = r2(inc.by[m] - exp.by[m])

  const total = (by: Record<string, number>) => a.months.reduce((s, m) => r2(s + by[m]), 0)

  return {
    months: a.months,
    income,
    expense,
    other,
    incomeBy: inc.by,
    incomeAll: inc.all,
    expenseBy: exp.by,
    expenseAll: exp.all,
    netBy,
    netAll: r2(inc.all - exp.all),
    cashMovementBy,
    cashMovementAll: total(cashMovementBy),
    transactionsByMonth,
    otherAll: oth.all,
    uncatIn,
    uncatInAll: total(uncatIn),
    uncatOut,
    uncatOutAll: total(uncatOut),
    uncatLines,
    counts,
  }
}

const colL = (n: number) => {
  let s = ''
  while (n > 0) {
    const r = (n - 1) % 26
    s = String.fromCharCode(65 + r) + s
    n = Math.floor((n - 1) / 26)
  }
  return s
}

const NUM = '"R" #,##0.00;[Red]"-R" #,##0.00'
type ReportCellValue = string | number | null | { formula: string; result: number }

export async function buildReportXlsx(
  rep: Report,
  meta: { client: string; from: string; to: string; prepared: string; excludeBad: boolean },
  warnings: string[]
): Promise<Blob> {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  const overview = wb.addWorksheet('Monthly overview')
  const ws = wb.addWorksheet('Income and expenses')
  const nM = rep.months.length
  const first = 2
  const last = nM + 1
  const totalCol = nM + 2
  const plain = { name: 'Arial', size: 10 }
  const strong = { name: 'Arial', size: 10, bold: true }

  overview.columns = [
    { key: 'month', width: 22 },
    { key: 'income', width: 18 },
    { key: 'expenses', width: 18 },
    { key: 'cashMovement', width: 26 },
    { key: 'transactions', width: 16 },
  ]
  overview.mergeCells('A1:E1')
  overview.getCell('A1').value = `${meta.client} · Monthly overview`
  overview.getCell('A1').font = strong
  overview.mergeCells('A2:E2')
  overview.getCell('A2').value = `Period: ${meta.from} to ${meta.to} · Currency: ZAR`
  overview.getCell('A2').font = plain
  overview.addRow(['Month', 'Income (ZAR)', 'Expenses (ZAR)', 'Net cash movement (ZAR)', 'Transactions'])
  overview.getRow(3).font = strong
  overview.addRows(
    rep.months.map((month) => [
      monthLabel(month),
      rep.incomeBy[month],
      rep.expenseBy[month],
      rep.cashMovementBy[month],
      rep.transactionsByMonth[month],
    ])
  )
  overview.addRow(['Total', rep.incomeAll, rep.expenseAll, rep.cashMovementAll, rep.counts.included])
  for (let row = 4; row <= overview.rowCount; row++) {
    for (const column of [2, 3, 4]) overview.getCell(row, column).numFmt = NUM
  }
  overview.getRow(overview.rowCount).font = strong
  overview.views = [{ state: 'frozen', ySplit: 3 }]

  const put = (r: number, c: number, v: ReportCellValue, o: { bold?: boolean; num?: boolean } = {}) => {
    const cell = ws.getCell(r, c)
    cell.value = v
    cell.font = o.bold ? strong : plain
    if (o.num) cell.numFmt = NUM
    return cell
  }

  put(1, 1, 'Income and expense summary (cash basis)', { bold: true })
  put(2, 1, `Client: ${meta.client}`)
  put(3, 1, `Period: ${meta.from} to ${meta.to}`)
  put(4, 1, 'Currency: South African rand (ZAR).')
  put(
    5,
    1,
    'Basis: money received and paid through the bank account, by bank transaction date, including VAT. Built from categories confirmed by a reviewer. This is a summary, not financial statements.'
  )
  put(
    6,
    1,
    `Prepared: ${meta.prepared}.` +
      (meta.excludeBad ? ' Lines from statements that do not add up are left out.' : '') +
      ' See the Notes sheet for warnings.'
  )

  const HEAD = 8
  put(HEAD, 1, 'Category', { bold: true })
  rep.months.forEach((m, i) => put(HEAD, first + i, monthLabel(m), { bold: true }))
  put(HEAD, totalCol, 'Total', { bold: true })

  let r = HEAD + 1

  const section = (
    title: string,
    list: CatRow[],
    totals?: { by: Record<string, number>; all: number; label: string }
  ) => {
    put(r, 1, title, { bold: true })
    r++
    const start = r
    for (const row of list) {
      put(r, 1, row.cat.name + (row.cat.code ? ` (${row.cat.code})` : ''))
      rep.months.forEach((m, i) => put(r, first + i, row.byMonth[m], { num: true }))
      put(r, totalCol, { formula: `SUM(${colL(first)}${r}:${colL(last)}${r})`, result: row.total }, { num: true })
      r++
    }
    let totalRow = 0
    if (totals) {
      totalRow = r
      put(r, 1, totals.label, { bold: true })
      rep.months.forEach((m, i) => {
        const c = first + i
        put(
          r,
          c,
          list.length ? { formula: `SUM(${colL(c)}${start}:${colL(c)}${r - 1})`, result: totals.by[m] } : 0,
          { bold: true, num: true }
        )
      })
      put(
        r,
        totalCol,
        list.length
          ? { formula: `SUM(${colL(totalCol)}${start}:${colL(totalCol)}${r - 1})`, result: totals.all }
          : 0,
        { bold: true, num: true }
      )
      r++
    }
    r++
    return totalRow
  }

  const incRow = section('Income', rep.income, { by: rep.incomeBy, all: rep.incomeAll, label: 'Total income' })
  const expRow = section('Expenses', rep.expense, { by: rep.expenseBy, all: rep.expenseAll, label: 'Total expenses' })

  put(r, 1, 'Net result (income less expenses)', { bold: true })
  for (let c = first; c <= totalCol; c++) {
    put(
      r,
      c,
      {
        formula: `${colL(c)}${incRow}-${colL(c)}${expRow}`,
        result: c === totalCol ? rep.netAll : rep.netBy[rep.months[c - first]],
      },
      { bold: true, num: true }
    )
  }
  r += 2

  if (rep.other.length > 0) {
    section('Not income or expense (net movement, not part of the result)', rep.other)
  }

  put(r, 1, 'Not categorised (not included in the result above)', { bold: true })
  r++
  const uncat = (label: string, by: Record<string, number>, all: number) => {
    put(r, 1, label)
    rep.months.forEach((m, i) => put(r, first + i, by[m], { num: true }))
    put(r, totalCol, { formula: `SUM(${colL(first)}${r}:${colL(last)}${r})`, result: all }, { num: true })
    r++
  }
  uncat('Money in', rep.uncatIn, rep.uncatInAll)
  uncat('Money out (shown as a positive number)', rep.uncatOut, rep.uncatOutAll)

  ws.getColumn(1).width = 46
  for (let c = 2; c <= totalCol; c++) ws.getColumn(c).width = 16
  ws.views = [{ state: 'frozen', xSplit: 1, ySplit: HEAD }]

  const ns = wb.addWorksheet('Notes')
  ns.getColumn(1).width = 120
  const notes = [
    'Notes and warnings',
    '',
    'Currency: South African rand (ZAR). Bank transaction records in this workspace do not carry a per-transaction currency code.',
    '',
    ...(warnings.length ? warnings : ['No warnings.']),
    '',
    'Expenses are shown as positive numbers. A refund of an expense reduces it.',
    '"Not income or expense" lines show net movement (money in less money out) and are not part of the net result.',
    'Amounts include VAT as banked. VAT is not separated.',
    'This summary covers only transactions that were categorised. It does not include invoices raised or owed.',
  ]
  notes.forEach((line, i) => {
    const cell = ns.getCell(i + 1, 1)
    cell.value = line
    cell.font = i === 0 ? strong : plain
    cell.alignment = { wrapText: true, vertical: 'top' }
  })

  const buf = await wb.xlsx.writeBuffer()
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}

export function buildReportCsv(rep: Report, warnings: string[] = []): string {
  const f = (n: number) => n.toFixed(2)
  const safe = (s: string) => (/^[=+\-@\t\r]/.test(s) ? "'" + s : s)
  const headers = ['Category', 'Type', ...rep.months.map((month) => `${monthLabel(month)} (ZAR)`), 'Total (ZAR)']
  const rows: string[][] = []
  const add = (name: string, type: string, by: Record<string, number>, all: number) =>
    rows.push([safe(name), type, ...rep.months.map((m) => f(by[m])), f(all)])

  for (const r of rep.income) add(r.cat.name, 'Income', r.byMonth, r.total)
  add('Total income', 'Total', rep.incomeBy, rep.incomeAll)
  for (const r of rep.expense) add(r.cat.name, 'Expense', r.byMonth, r.total)
  add('Total expenses', 'Total', rep.expenseBy, rep.expenseAll)
  add('Net result', 'Total', rep.netBy, rep.netAll)
  for (const r of rep.other) add(r.cat.name, 'Not income or expense (net movement)', r.byMonth, r.total)
  add('Not categorised: money in', 'Not categorised', rep.uncatIn, rep.uncatInAll)
  add('Not categorised: money out', 'Not categorised', rep.uncatOut, rep.uncatOutAll)
  const monthlyHeaders = ['Month', 'Income (ZAR)', 'Expenses (ZAR)', 'Net cash movement (ZAR)', 'Transactions']
  const monthlyRows: (string | number)[][] = rep.months.map((month) => [
    monthLabel(month),
    f(rep.incomeBy[month]),
    f(rep.expenseBy[month]),
    f(rep.cashMovementBy[month]),
    rep.transactionsByMonth[month],
  ])
  monthlyRows.push(['Total', f(rep.incomeAll), f(rep.expenseAll), f(rep.cashMovementAll), rep.counts.included])
  const warningRows = warnings.length ? warnings.map((warning) => [safe(warning)]) : [['No warnings.']]
  const warningCsv = `\r\nWarnings\r\n${toCsv(['Note'], warningRows, ',').replace(/^\uFEFF/, '')}`
  return `${toCsv(headers, rows, ',')}\r\nMonthly overview (ZAR)\r\n${toCsv(monthlyHeaders, monthlyRows, ',').replace(/^\uFEFF/, '')}${warningCsv}`
}
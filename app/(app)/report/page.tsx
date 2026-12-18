'use client'

import { Fragment, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  BarChart3,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Download,
  FileSpreadsheet,
  Landmark,
  LoaderCircle,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'
import { coveredMonths } from '@/lib/anomaly'
import { download } from '@/lib/exportFormat'
import {
  CatRow,
  RCat,
  RTxn,
  buildReport,
  buildReportCsv,
  buildReportXlsx,
  monthLabel,
  monthsBetween,
} from '@/lib/report'

type StatementRow = {
  id: string
  statement_start: string | null
  statement_end: string | null
  opening_balance: number | null
  closing_balance: number | null
  reconciles: boolean | null
  account_label: string | null
  bank_name: string | null
  file_name: string | null
}
type AnomalyRow = { id: string; kind: string; severity: string; message: string; import_id: string | null }
type Loaded = {
  txns: RTxn[]
  assigns: Record<string, string>
  cats: RCat[]
  imports: StatementRow[]
  importsError: string
  anomalies: AnomalyRow[]
  anomalyCount: number
  anomaliesError: string
}
type MonthSummary = {
  month: string
  income: number
  expenses: number
  cashMovement: number
  transactions: number
  lines: RTxn[]
}
type ReportWarning = { title: string; text: string; href: string; action: string }

const currency = new Intl.NumberFormat('en-ZA', { style: 'currency', currency: 'ZAR' })
const compactCurrency = new Intl.NumberFormat('en-ZA', {
  style: 'currency',
  currency: 'ZAR',
  notation: 'compact',
  maximumFractionDigits: 1,
})

const formatCurrency = (amount: number) => currency.format(amount)
const percent = (part: number, total: number) =>
  total === 0 ? '—' : new Intl.NumberFormat('en-ZA', { style: 'percent', maximumFractionDigits: 0 }).format(part / total)
const dateLabel = (value: string) =>
  new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric' })
const one = <T,>(value: T | T[] | null | undefined): T | null =>
  Array.isArray(value) ? value[0] ?? null : value ?? null

type PageResult<R> = { data: R[] | null; error: { message: string } | null }

async function fetchAll<R>(make: (from: number, to: number) => PromiseLike<PageResult<R>>): Promise<R[]> {
  const out: R[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await make(from, from + 999)
    if (error) throw new Error(error.message)
    out.push(...((data as R[]) ?? []))
    if (!data || data.length < 1000) break
  }
  return out
}

async function loadData(clientId: string, from: string, to: string): Promise<Loaded> {
  type TransactionJoin = {
    id: string
    import_id: string | null
    txn_date: string
    description: string | null
    amount: number
    bank_imports: {
      reconciles: boolean | null
      account_label: string | null
      bank_name: string | null
    } | {
      reconciles: boolean | null
      account_label: string | null
      bank_name: string | null
    }[] | null
  }
  const [transactions, assignmentRows, categories, statementResult, anomalyResult] = await Promise.all([
    fetchAll<TransactionJoin>((fromRow, toRow) =>
      supabase
        .from('bank_transactions')
        .select('id, import_id, txn_date, description, amount, bank_imports(reconciles, account_label, bank_name)')
        .eq('client_id', clientId)
        .neq('amount', 0)
        .gte('txn_date', from)
        .lte('txn_date', to)
        .order('txn_date')
        .order('id')
        .range(fromRow, toRow)
    ),
    fetchAll<{ transaction_id: string; category_id: string }>((fromRow, toRow) =>
      supabase
        .from('txn_categories')
        .select('transaction_id, category_id')
        .eq('client_id', clientId)
        .order('transaction_id')
        .range(fromRow, toRow)
    ),
    supabase.from('categories').select('id, name, kind, code'),
    fetchAll<StatementRow>((fromRow, toRow) =>
      supabase
        .from('bank_imports')
        .select('id, statement_start, statement_end, opening_balance, closing_balance, reconciles, account_label, bank_name, file_name')
        .eq('client_id', clientId)
        .order('id')
        .range(fromRow, toRow)
    ).then(
      (rows) => ({ rows, error: '' }),
      (error: unknown) => ({
        rows: [] as StatementRow[],
        error: error instanceof Error ? error.message : 'Could not load statement coverage.',
      })
    ),
    supabase
      .from('anomalies')
      .select('id, kind, severity, message, import_id', { count: 'exact' })
      .eq('client_id', clientId)
      .eq('status', 'open')
      .order('created_at', { ascending: false })
      .limit(100),
  ])
  if (categories.error) throw new Error(categories.error.message)

  const assigns: Record<string, string> = {}
  for (const assignment of assignmentRows) assigns[assignment.transaction_id] = assignment.category_id

  const txns: RTxn[] = transactions.map((transaction) => {
    const bankImport = one(transaction.bank_imports)
    return {
      id: transaction.id,
      import_id: transaction.import_id,
      txn_date: transaction.txn_date,
      description: transaction.description ?? '',
      amount: Number(transaction.amount),
      bad: bankImport?.reconciles === false,
      account_label: bankImport?.account_label ?? null,
      bank_name: bankImport?.bank_name ?? null,
    }
  })

  return {
    txns,
    assigns,
    cats: (categories.data as RCat[]) ?? [],
    imports: statementResult.rows,
    importsError: statementResult.error,
    anomalies: (anomalyResult.data as AnomalyRow[]) ?? [],
    anomalyCount: anomalyResult.count ?? anomalyResult.data?.length ?? 0,
    anomaliesError: anomalyResult.error?.message ?? '',
  }
}

function MonthlyChart({ rows }: { rows: MonthSummary[] }) {
  const width = Math.max(760, rows.length * 82 + 90)
  const height = 300
  const left = 72
  const right = 18
  const top = 14
  const bottom = 42
  const plotWidth = width - left - right
  const plotHeight = height - top - bottom
  const values = rows.flatMap((row) => [row.income, row.expenses, row.cashMovement])
  const minimum = Math.min(0, ...values)
  const maximum = Math.max(0, ...values)
  const range = maximum - minimum || 1
  const y = (value: number) => top + ((maximum - value) / range) * plotHeight
  const zeroY = y(0)
  const groupWidth = plotWidth / Math.max(rows.length, 1)
  const barWidth = Math.min(14, groupWidth * 0.16)
  const gap = Math.min(4, groupWidth * 0.04)
  const ticks = Array.from({ length: 5 }, (_, index) => maximum - (range * index) / 4)
  const series = [
    { key: 'income', label: 'Income', color: '#16a36a' },
    { key: 'expenses', label: 'Expenses', color: '#e5a126' },
    { key: 'cashMovement', label: 'Net cash movement', color: '#5426a8' },
  ] as const

  return (
    <figure className="report-chart-figure">
      <div className="report-chart-scroll">
        <svg
          className="report-chart"
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label="Monthly cash-basis income, expenses, and net cash movement"
        >
          <title>Monthly bank transaction totals. Hover on a bar for exact values.</title>
          {ticks.map((tick, index) => {
            const tickY = y(tick)
            return (
              <g key={index}>
                <line x1={left} x2={width - right} y1={tickY} y2={tickY} stroke="#eeeaf2" strokeWidth="1" />
                <text x={left - 10} y={tickY + 3} textAnchor="end" fill="#91889a" fontSize="9">
                  {compactCurrency.format(tick)}
                </text>
              </g>
            )
          })}
          <line x1={left} x2={width - right} y1={zeroY} y2={zeroY} stroke="#bdb4c8" strokeWidth="1.2" />
          {rows.map((row, rowIndex) => {
            const center = left + (rowIndex + 0.5) * groupWidth
            const groupBarsWidth = barWidth * series.length + gap * (series.length - 1)
            const startX = center - groupBarsWidth / 2
            return (
              <g key={row.month}>
                {series.map((item, index) => {
                  const value = row[item.key]
                  const valueY = y(value)
                  const barHeight = Math.abs(zeroY - valueY)
                  const title = `${monthLabel(row.month)} · ${item.label}: ${formatCurrency(value)} · ${row.transactions} transaction${row.transactions === 1 ? '' : 's'}`
                  return (
                    <rect
                      key={item.key}
                      x={startX + index * (barWidth + gap)}
                      y={Math.min(zeroY, valueY)}
                      width={barWidth}
                      height={barHeight}
                      rx="2.5"
                      fill={item.color}
                      opacity={value === 0 ? 0.22 : 0.92}
                    >
                      <title>{title}</title>
                    </rect>
                  )
                })}
                <text x={center} y={height - 15} textAnchor="middle" fill="#81758e" fontSize="9">
                  {monthLabel(row.month)}
                </text>
              </g>
            )
          })}
        </svg>
      </div>
      <figcaption className="report-chart-legend">
        {series.map((item) => (
          <span key={item.key}><i style={{ backgroundColor: item.color }} />{item.label}</span>
        ))}
        <small>All amounts in ZAR · Hover bars for exact values</small>
      </figcaption>
    </figure>
  )
}

export default function ReportPage() {
  const practice = usePractice()
  const [clients, setClients] = useState<{ id: string; name: string }[]>([])
  const [clientsLoading, setClientsLoading] = useState(true)
  const [clientId, setClientId] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [excludeBad, setExcludeBad] = useState(true)
  const [data, setData] = useState<Loaded | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [expandedMonth, setExpandedMonth] = useState<string | null>(null)
  const [expandedCategory, setExpandedCategory] = useState<string | null>(null)
  const [detailLimit, setDetailLimit] = useState(100)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const today = new Date()
      const first = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 6, 1))
      const last = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 0))
      setFrom(first.toISOString().slice(0, 10))
      setTo(last.toISOString().slice(0, 10))
    }, 0)
    return () => window.clearTimeout(timer)
  }, [])

  useEffect(() => {
    if (!practice) return
    let active = true
    void (async () => {
      try {
        const { data: clientRows, error: clientsError } = await supabase
          .from('clients')
          .select('id, name')
          .eq('active', true)
          .order('name')
        if (!active) return
        if (clientsError) setError(`Could not load clients: ${clientsError.message}`)
        else setClients((clientRows as { id: string; name: string }[]) ?? [])
        setClientsLoading(false)
      } catch {
        if (!active) return
        setError('Could not load clients. Check your connection and retry.')
        setClientsLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [practice])

  const months = useMemo(() => (from && to && from <= to ? monthsBetween(from, to) : []), [from, to])
  const tooLong = months.length > 24
  const clientName = clients.find((client) => client.id === clientId)?.name ?? ''

  useEffect(() => {
    let cancelled = false
    const timer = window.setTimeout(() => {
      setExpandedMonth(null)
      setExpandedCategory(null)
      setMessage('')
      if (!practice || !clientId || !from || !to) {
        setData(null)
        setLoading(false)
        setError('')
        return
      }
      if (from > to) {
        setData(null)
        setLoading(false)
        setError('The start date must be before the end date.')
        return
      }
      if (tooLong) {
        setData(null)
        setLoading(false)
        setError('Choose a reporting range of 24 months or less.')
        return
      }
      setLoading(true)
      setError('')
      void loadData(clientId, from, to)
        .then((loaded) => {
          if (!cancelled) setData(loaded)
        })
        .catch((loadError: unknown) => {
          if (!cancelled) {
            setData(null)
            setError(loadError instanceof Error ? loadError.message : 'Could not load report data.')
          }
        })
        .finally(() => {
          if (!cancelled) setLoading(false)
        })
    }, 0)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [practice, clientId, from, to, tooLong])

  const report = useMemo(
    () =>
      data && months.length > 0 && !tooLong
        ? buildReport({ txns: data.txns, assigns: data.assigns, cats: data.cats, months, excludeBad })
        : null,
    [data, months, tooLong, excludeBad]
  )

  const monthlyRows = useMemo<MonthSummary[]>(() => {
    if (!data || !report) return []
    const linesByMonth = new Map<string, RTxn[]>()
    for (const transaction of data.txns) {
      if (excludeBad && transaction.bad) continue
      const month = transaction.txn_date.slice(0, 7)
      if (!months.includes(month)) continue
      const lines = linesByMonth.get(month) ?? []
      lines.push(transaction)
      linesByMonth.set(month, lines)
    }
    return months.map((month) => ({
      month,
      income: report.incomeBy[month] ?? 0,
      expenses: report.expenseBy[month] ?? 0,
      cashMovement: report.cashMovementBy[month] ?? 0,
      transactions: report.transactionsByMonth[month] ?? 0,
      lines: linesByMonth.get(month) ?? [],
    }))
  }, [data, report, months, excludeBad])

  const warnings = useMemo<ReportWarning[]>(() => {
    if (!data || !report) return []
    const result: ReportWarning[] = []
    if (data.importsError) {
      result.push({
        title: 'Statement coverage could not be checked',
        text: `Report figures are available, but statement completeness could not be confirmed: ${data.importsError}`,
        href: '/bank',
        action: 'Review Bank',
      })
    } else if (data.imports.length === 0) {
      result.push({
        title: 'No bank statements imported',
        text: 'This client has no imported bank statements. The report can still show available transaction data, but its coverage may be incomplete.',
        href: '/bank',
        action: 'Open Bank',
      })
    } else {
      const relevantImports = data.imports.filter((statement) =>
        !statement.statement_start ||
        !statement.statement_end ||
        (statement.statement_end >= from && statement.statement_start <= to)
      )
      if (relevantImports.length === 0) {
        result.push({
          title: 'No statements overlap this period',
          text: 'No imported statement periods overlap the selected date range. The report may not contain the client’s complete cash activity.',
          href: '/bank',
          action: 'Review statements',
        })
      }
      const covered = coveredMonths(relevantImports)
      const missingMonths = months.filter((month) => !covered.has(month))
      if (missingMonths.length > 0) {
        result.push({
          title: 'Statement coverage is incomplete',
          text: `No balanced or unflagged statement covers these full calendar months: ${missingMonths.map(monthLabel).join(', ')}. Coverage combines the client’s imported accounts.`,
          href: '/bank',
          action: 'Review statement imports',
        })
      }
      const discrepancies = relevantImports.filter((statement) => statement.reconciles === false).length
      if (discrepancies > 0) {
        result.push({
          title: `${discrepancies} statement${discrepancies === 1 ? '' : 's'} do not balance`,
          text: `${report.counts.excludedBad > 0 ? `${report.counts.excludedBad} transaction${report.counts.excludedBad === 1 ? '' : 's'} from these imports ${excludeBad ? 'are excluded' : 'remain included'} under the current report setting.` : 'Review the statement balance check; no transactions from them appear in this date range.'}`,
          href: '/bank',
          action: 'Review Bank',
        })
      }
      const unverified = relevantImports.filter((statement) => statement.reconciles === null).length
      if (unverified > 0) {
        result.push({
          title: `${unverified} statement${unverified === 1 ? ' could' : 's could'} not be verified`,
          text: 'A balance check is unavailable for these imports, so their completeness may be uncertain.',
          href: '/bank',
          action: 'Review Bank',
        })
      }
    }
    if (report.counts.uncategorised > 0) {
      result.push({
        title: `${report.counts.uncategorised} transaction${report.counts.uncategorised === 1 ? '' : 's'} are uncategorised`,
        text: `They are shown separately and are included in net cash movement, but not in income or expense totals. Money in ${formatCurrency(report.uncatInAll)} · money out ${formatCurrency(report.uncatOutAll)}.`,
        href: '/categorise',
        action: 'Categorise transactions',
      })
    }
    if (report.counts.includedBad > 0 && !excludeBad) {
      result.push({
        title: 'Unbalanced statement transactions are included',
        text: `${report.counts.includedBad} transaction${report.counts.includedBad === 1 ? '' : 's'} from statements that do not balance remain in the figures.`,
        href: '/bank',
        action: 'Review Bank',
      })
    }
    if (report.counts.opposite > 0) {
      result.push({
        title: 'Check transaction directions',
        text: `${report.counts.opposite} categorised transaction${report.counts.opposite === 1 ? '' : 's'} move opposite to the assigned income or expense category.`,
        href: '/categorise',
        action: 'Review categories',
      })
    }
    if (data.anomaliesError) {
      result.push({
        title: 'Other data checks could not be loaded',
        text: 'The report is available, but the client’s open anomaly checks could not be retrieved.',
        href: '/anomalies',
        action: 'Open Anomalies',
      })
    } else if (data.anomalyCount > 0) {
      for (const anomaly of data.anomalies.filter((item) =>
        item.kind === 'statement_gap' || item.kind === 'balance_mismatch'
      ).slice(0, 3)) {
        result.push({
          title: anomaly.kind === 'statement_gap' ? 'Statement period gap detected' : 'Statement balance mismatch detected',
          text: anomaly.message,
          href: anomaly.import_id ? `/bank/${anomaly.import_id}` : '/anomalies',
          action: anomaly.import_id ? 'Review statement' : 'Review Anomalies',
        })
      }
      result.push({
        title: `${data.anomalyCount} open data check${data.anomalyCount === 1 ? '' : 's'} for this client`,
        text: 'Open checks can include statement gaps, balance mismatches, and other items. They are client-wide and may fall outside this reporting range.',
        href: '/anomalies',
        action: 'Review Anomalies',
      })
    }
    return result
  }, [data, report, months, from, to, excludeBad])

  const categoryById = useMemo(() => new Map((data?.cats ?? []).map((category) => [category.id, category.name])), [data])

  async function exportFile(kind: 'xlsx' | 'csv') {
    if (!report || !practice || !clientName || busy) return
    setError('')
    setMessage('')
    setBusy(true)
    try {
      const safeClient = clientName.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '')
      const filename = `${safeClient || 'client'}-income-expense-${from}-to-${to}.${kind}`
      if (kind === 'xlsx') {
        const blob = await buildReportXlsx(
          report,
          { client: clientName, from, to, prepared: new Date().toISOString().slice(0, 10), excludeBad },
          warnings.map((warning) => `${warning.title}: ${warning.text}`)
        )
        download(blob, filename)
      } else {
        download(
          new Blob([buildReportCsv(report, warnings.map((warning) => `${warning.title}: ${warning.text}`))], {
            type: 'text/csv;charset=utf-8',
          }),
          filename
        )
      }
      const { data: userData } = await supabase.auth.getUser()
      await supabase.from('audit_log').insert({
        practice_id: practice.id,
        user_id: userData.user?.id ?? null,
        action: 'export',
        entity: 'income_expense_report',
        entity_id: clientId,
        details: { from, to, format: kind },
      })
      setMessage(`Downloaded the ${kind === 'xlsx' ? 'Excel' : 'CSV'} report.${warnings.length ? ' Warnings are included.' : ''}`)
    } catch (exportError: unknown) {
      setError(exportError instanceof Error ? exportError.message : 'The report download failed.')
    } finally {
      setBusy(false)
    }
  }

  function transactionTable(lines: RTxn[], fixedCategory?: string) {
    return (
      <div className="report-transaction-wrap">
        <table className="report-transaction-table">
          <thead><tr><th>Date</th><th>Description / reference</th><th>Category</th><th>Bank account</th><th className="numeric">Amount</th></tr></thead>
          <tbody>
            {lines.slice(0, detailLimit).map((transaction) => {
              const bankLabel = [transaction.account_label, transaction.bank_name].filter(Boolean).join(' · ') || 'Unlabelled account'
              const category = fixedCategory ?? categoryById.get(data?.assigns[transaction.id] ?? '') ?? 'Uncategorised'
              return (
                <tr key={transaction.id}>
                  <td>{dateLabel(transaction.txn_date)}</td>
                  <td className="report-transaction-description">{transaction.description || 'No description'}</td>
                  <td>{category}</td>
                  <td>
                    {transaction.import_id
                      ? <Link href={`/bank/${transaction.import_id}`}>{bankLabel}</Link>
                      : <span>{bankLabel}</span>}
                  </td>
                  <td className={`numeric ${transaction.amount < 0 ? 'outflow' : 'inflow'}`}>{formatCurrency(transaction.amount)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {lines.length > detailLimit && (
          <button type="button" className="report-show-more" onClick={() => setDetailLimit((limit) => limit + 100)}>
            Show more transactions ({lines.length - detailLimit} remaining)
          </button>
        )}
      </div>
    )
  }

  function categoryPanel(title: string, rows: CatRow[], total: number, keyPrefix: string, emptyText: string) {
    return (
      <section className="report-panel report-category-panel">
        <header className="report-panel-header">
          <div><p className="report-eyebrow">CATEGORY BREAKDOWN</p><h2>{title}</h2></div>
          <span className="report-panel-total">{formatCurrency(total)}</span>
        </header>
        {rows.length === 0 ? (
          <div className="report-panel-empty"><span>{emptyText}</span></div>
        ) : (
          <div className="report-table-scroll">
            <table className="report-category-table">
              <thead><tr><th>Category</th><th className="numeric">Total</th><th className="numeric">Share</th><th className="numeric">Transactions</th></tr></thead>
              <tbody>
                {rows.map((row) => {
                  const key = `${keyPrefix}:${row.cat.id}`
                  const isExpanded = expandedCategory === key
                  return (
                    <Fragment key={key}>
                      <tr>
                        <td>
                          <button
                            type="button"
                            className="report-category-expand"
                            aria-expanded={isExpanded}
                            onClick={() => {
                              setExpandedCategory(isExpanded ? null : key)
                              setDetailLimit(100)
                            }}
                          >
                            {isExpanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                            <span>{row.cat.name}</span>
                          </button>
                        </td>
                        <td className="numeric">{formatCurrency(row.total)}</td>
                        <td className="numeric">{percent(row.total, total)}</td>
                        <td className="numeric">{row.lines.length}</td>
                      </tr>
                      {isExpanded && (
                        <tr className="report-expanded-row"><td colSpan={4}>{transactionTable(row.lines, row.cat.name)}</td></tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    )
  }

  if (!practice) return <main className="report-loading">Loading report…</main>

  return (
    <main className="report-page">
      <header className="report-header">
        <div className="report-title">
          <span className="report-header-icon"><BarChart3 size={21} /></span>
          <div>
            <p className="report-eyebrow">FINANCIAL ANALYSIS</p>
            <h1>Report</h1>
            <p>Analyse a client&apos;s income and expenses across a selected reporting period.</p>
          </div>
        </div>
        <div className="report-header-actions">
          <span className="report-currency-badge"><Landmark size={14} />South African rand · ZAR</span>
          <button type="button" className="report-secondary-button" onClick={() => void exportFile('csv')} disabled={!report || loading || busy}>
            <Download size={15} />CSV
          </button>
          <button type="button" className="report-primary-button" onClick={() => void exportFile('xlsx')} disabled={!report || loading || busy}>
            {busy ? <LoaderCircle size={15} className="report-spinner" /> : <FileSpreadsheet size={15} />}
            {busy ? 'Preparing…' : 'Export Excel'}
          </button>
        </div>
      </header>

      {message && <div className="report-alert success" role="status"><CheckCircle2 size={16} /><span>{message}</span></div>}
      {error && <div className="report-alert error" role="alert"><CircleAlert size={16} /><span>{error}</span></div>}

      <section className="report-filter-panel">
        <div className="report-filter-heading">
          <div><p className="report-eyebrow">REPORTING SCOPE</p><h2>Choose client and dates</h2></div>
          <span><CalendarDays size={14} />Up to 24 months</span>
        </div>
        <div className="report-filter-grid">
          <label className="report-field report-client-field">
            <span>Client</span>
            <select value={clientId} onChange={(event) => {
              setClientId(event.target.value)
              setData(null)
              setError('')
              setMessage('')
            }} disabled={clientsLoading}>
              <option value="">{clientsLoading ? 'Loading clients…' : 'Choose a client'}</option>
              {clients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}
            </select>
          </label>
          <label className="report-field">
            <span>From</span>
            <input type="date" value={from} max={to || undefined} onChange={(event) => setFrom(event.target.value)} />
          </label>
          <label className="report-field">
            <span>To</span>
            <input type="date" value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} />
          </label>
          <label className="report-check-field">
            <input type="checkbox" checked={excludeBad} onChange={(event) => setExcludeBad(event.target.checked)} />
            <span><strong>Exclude unbalanced statements</strong><small>Recommended for more reliable totals</small></span>
          </label>
        </div>
        <p className="report-currency-note">Bank transactions are not stored with a currency code in this workspace; amounts follow the app&apos;s ZAR convention.</p>
      </section>

      {loading && (
        <div className="report-loading-card" aria-live="polite">
          <LoaderCircle size={18} className="report-spinner" /><span>Calculating the selected client&apos;s report…</span>
        </div>
      )}

      {!loading && !clientId && (
        <section className="report-empty">
          <span><Landmark size={22} /></span>
          <h2>Select a client to begin</h2>
          <p>Choose an active client and reporting range to view bank-based income, expenses, and transaction details.</p>
          {!clientsLoading && clients.length === 0 && <small>No active clients are available in this practice.</small>}
        </section>
      )}

      {!loading && report && data && (
        <>
          <div className="report-context-line">
            <span><strong>{clientName}</strong></span>
            <i />
            <span>{dateLabel(from)} – {dateLabel(to)}</span>
            <i />
            <span>{months.length} months</span>
          </div>

          {report.counts.included === 0 ? (
            <section className="report-no-transactions">
              <span><Wallet size={21} /></span>
              <div><h2>No transactions in this period</h2><p>No non-zero bank transactions were found for {clientName} between these dates.</p></div>
              <Link href="/bank">Review bank imports <ChevronRight size={15} /></Link>
            </section>
          ) : (
            <>
              <section className="report-summary-grid" aria-label="Financial summary">
                <article className="report-summary-card">
                  <span className="report-summary-icon income"><TrendingUp size={17} /></span>
                  <div><p>Total income</p><strong>{formatCurrency(report.incomeAll)}</strong><small>From categorised income lines</small></div>
                </article>
                <article className="report-summary-card">
                  <span className="report-summary-icon expense"><TrendingDown size={17} /></span>
                  <div><p>Total expenses</p><strong>{formatCurrency(report.expenseAll)}</strong><small>Outflows shown as positive amounts</small></div>
                </article>
                <article className="report-summary-card featured">
                  <span className="report-summary-icon movement"><Wallet size={17} /></span>
                  <div><p>Net cash movement</p><strong>{formatCurrency(report.cashMovementAll)}</strong><small>All included bank lines, including uncategorised</small></div>
                </article>
                <article className="report-summary-card">
                  <span className="report-summary-icon transactions"><Landmark size={17} /></span>
                  <div><p>Transactions</p><strong>{report.counts.included.toLocaleString()}</strong><small>{report.counts.categorised.toLocaleString()} categorised · {report.counts.uncategorised.toLocaleString()} uncategorised</small></div>
                </article>
              </section>

              {report.counts.categorised === 0 && (
                <div className="report-inline-note">
                  <CircleAlert size={16} /><span>No transactions in this period are categorised. Income and expense totals will appear after categorisation; all cash movement remains visible.</span>
                  <Link href="/categorise">Categorise <ChevronRight size={14} /></Link>
                </div>
              )}
            </>
          )}

          <section className="report-warnings-panel">
            <header className="report-section-heading">
              <div><p className="report-eyebrow">DATA QUALITY</p><h2>Reporting notes</h2></div>
              <span className={warnings.length ? 'report-warning-count has-warnings' : 'report-warning-count'}>
                {warnings.length ? `${warnings.length} item${warnings.length === 1 ? '' : 's'} to review` : 'No known issues'}
              </span>
            </header>
            {warnings.length === 0 ? (
              <div className="report-no-warnings"><CheckCircle2 size={17} /><span>No statement coverage or category warnings were detected in the available data.</span></div>
            ) : (
              <div className="report-warning-list">
                {warnings.map((warning, index) => (
                  <article className="report-warning-item" key={`${warning.title}-${index}`}>
                    <span className="report-warning-icon"><CircleAlert size={16} /></span>
                    <div><strong>{warning.title}</strong><p>{warning.text}</p></div>
                    <Link href={warning.href}>{warning.action}<ChevronRight size={14} /></Link>
                  </article>
                ))}
              </div>
            )}
          </section>

          {report.counts.included > 0 && (
            <>
              <section className="report-panel report-chart-panel">
                <header className="report-panel-header">
                  <div><p className="report-eyebrow">MONTHLY OVERVIEW</p><h2>Cash activity over time</h2><p>Actual bank transactions grouped by transaction date.</p></div>
                  <span className="report-chart-period">{months.length} months</span>
                </header>
                <MonthlyChart rows={monthlyRows} />
              </section>

              <section className="report-panel report-monthly-panel">
                <header className="report-panel-header">
                  <div><p className="report-eyebrow">PERIOD DETAIL</p><h2>Monthly breakdown</h2><p>Select a month to inspect its underlying bank transactions.</p></div>
                </header>
                <div className="report-table-scroll">
                  <table className="report-monthly-table">
                    <thead><tr><th>Month</th><th className="numeric">Income</th><th className="numeric">Expenses</th><th className="numeric">Net cash movement</th><th className="numeric">Transactions</th></tr></thead>
                    <tbody>
                      {monthlyRows.map((row) => {
                        const isExpanded = expandedMonth === row.month
                        return (
                          <Fragment key={row.month}>
                            <tr className={isExpanded ? 'selected' : ''}>
                              <td>
                                {row.transactions > 0 ? (
                                  <button type="button" className="report-month-expand" aria-expanded={isExpanded} onClick={() => {
                                    setExpandedMonth(isExpanded ? null : row.month)
                                    setDetailLimit(100)
                                  }}>
                                    {isExpanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}{monthLabel(row.month)}
                                  </button>
                                ) : <span className="report-month-empty">{monthLabel(row.month)} <small>No activity</small></span>}
                              </td>
                              <td className="numeric">{formatCurrency(row.income)}</td>
                              <td className="numeric">{formatCurrency(row.expenses)}</td>
                              <td className={`numeric ${row.cashMovement < 0 ? 'outflow' : 'inflow'}`}>{formatCurrency(row.cashMovement)}</td>
                              <td className="numeric">{row.transactions.toLocaleString()}</td>
                            </tr>
                            {isExpanded && (
                              <tr className="report-expanded-row"><td colSpan={5}>{transactionTable(row.lines)}</td></tr>
                            )}
                          </Fragment>
                        )
                      })}
                    </tbody>
                    <tfoot>
                      <tr><th>Total</th><th className="numeric">{formatCurrency(report.incomeAll)}</th><th className="numeric">{formatCurrency(report.expenseAll)}</th><th className="numeric">{formatCurrency(report.cashMovementAll)}</th><th className="numeric">{report.counts.included.toLocaleString()}</th></tr>
                    </tfoot>
                  </table>
                </div>
              </section>

              <div className="report-category-grid">
                {categoryPanel('Income categories', report.income, report.incomeAll, 'income', 'No categorised income in this range.')}
                {categoryPanel('Expense categories', report.expense, report.expenseAll, 'expense', 'No categorised expenses in this range.')}
              </div>

              <div className="report-category-grid report-secondary-breakdowns">
                {categoryPanel('Other movements', report.other, report.otherAll, 'other', 'No other-category movements.')}
                <section className="report-panel report-uncategorised-panel">
                  <header className="report-panel-header">
                    <div><p className="report-eyebrow">SEPARATE FROM INCOME & EXPENSES</p><h2>Uncategorised transactions</h2></div>
                    <span className="report-panel-total">{report.counts.uncategorised} lines</span>
                  </header>
                  {report.counts.uncategorised === 0 ? (
                    <div className="report-panel-empty"><span>All included transactions have a category.</span></div>
                  ) : (
                    <>
                      <div className="report-uncategorised-totals">
                        <div><span>Money in</span><strong>{formatCurrency(report.uncatInAll)}</strong></div>
                        <div><span>Money out</span><strong>{formatCurrency(report.uncatOutAll)}</strong></div>
                      </div>
                      <button type="button" className="report-uncategorised-toggle" aria-expanded={expandedCategory === 'uncategorised'} onClick={() => {
                        setExpandedCategory(expandedCategory === 'uncategorised' ? null : 'uncategorised')
                        setDetailLimit(100)
                      }}>
                        {expandedCategory === 'uncategorised' ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                        {expandedCategory === 'uncategorised' ? 'Hide transactions' : 'Inspect transactions'}
                      </button>
                      {expandedCategory === 'uncategorised' && transactionTable(report.uncatLines, 'Uncategorised')}
                    </>
                  )}
                </section>
              </div>
            </>
          )}

          <footer className="report-footnote">
            <CircleAlert size={15} /><p>Cash-basis summary of bank activity by transaction date. Figures include VAT as banked, and are not formal financial statements. Net cash movement includes categorised, other, and uncategorised bank lines.</p>
          </footer>
        </>
      )}
    </main>
  )
}

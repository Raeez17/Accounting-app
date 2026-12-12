'use client'
import { Fragment, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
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
  money,
  monthLabel,
  monthsBetween,
} from '@/lib/report'

type Loaded = {
  txns: RTxn[]
  assigns: Record<string, string>
  cats: RCat[]
  imports: {
    id: string
    statement_start: string | null
    statement_end: string | null
    opening_balance: number | null
    closing_balance: number | null
    reconciles: boolean | null
    account_label: string | null
  }[]
  anomalies: number
}

const one = (v: any) => (Array.isArray(v) ? v[0] ?? null : v ?? null)
const num = (v: any) => (v === null || v === undefined ? null : Number(v))

async function fetchAll<R>(make: (from: number, to: number) => any): Promise<R[]> {
  const out: R[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await make(from, from + 999)
    if (error) throw new Error(error.message)
    out.push(...((data as R[]) ?? []))
    if (!data || data.length < 1000) break
  }
  return out
}

async function loadData(cid: string, from: string, to: string): Promise<Loaded> {
  const t = await fetchAll<any>((f, e) =>
    supabase
      .from('bank_transactions')
      .select('id, txn_date, description, amount, bank_imports(reconciles)')
      .eq('client_id', cid)
      .neq('amount', 0)
      .gte('txn_date', from)
      .lte('txn_date', to)
      .order('txn_date')
      .order('id')
      .range(f, e)
  )
  const a = await fetchAll<any>((f, e) =>
    supabase
      .from('txn_categories')
      .select('transaction_id, category_id')
      .eq('client_id', cid)
      .order('transaction_id')
      .range(f, e)
  )
  const c = await supabase.from('categories').select('id, name, kind, code')
  if (c.error) throw new Error(c.error.message)
  const imps = await fetchAll<any>((f, e) =>
    supabase
      .from('bank_imports')
      .select('id, statement_start, statement_end, opening_balance, closing_balance, reconciles, account_label')
      .eq('client_id', cid)
      .order('id')
      .range(f, e)
  )
  const an = await supabase
    .from('anomalies')
    .select('id', { count: 'exact', head: true })
    .eq('client_id', cid)
    .eq('status', 'open')

  const assigns: Record<string, string> = {}
  for (const x of a) assigns[x.transaction_id] = x.category_id

  return {
    txns: t.map((x) => ({
      id: x.id,
      txn_date: x.txn_date,
      description: x.description ?? '',
      amount: Number(x.amount),
      bad: one(x.bank_imports)?.reconciles === false,
    })),
    assigns,
    cats: (c.data as RCat[]) ?? [],
    imports: imps.map((i) => ({
      id: i.id,
      statement_start: i.statement_start,
      statement_end: i.statement_end,
      opening_balance: num(i.opening_balance),
      closing_balance: num(i.closing_balance),
      reconciles: i.reconciles,
      account_label: i.account_label,
    })),
    anomalies: an.count ?? 0,
  }
}

export default function ReportPage() {
  const practice = usePractice()
  const [clients, setClients] = useState<{ id: string; name: string }[]>([])
  const [clientId, setClientId] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [excludeBad, setExcludeBad] = useState(true)
  const [data, setData] = useState<Loaded | null>(null)
  const [loading, setLoading] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  // Default range: the six months up to the end of last month
  useEffect(() => {
    const d = new Date()
    const first = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 6, 1))
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 0))
    setFrom(first.toISOString().slice(0, 10))
    setTo(last.toISOString().slice(0, 10))
  }, [])

  useEffect(() => {
    if (!practice) return
    supabase
      .from('clients')
      .select('id, name')
      .eq('active', true)
      .order('name')
      .then(({ data }) => setClients(data ?? []))
  }, [practice])

  const months = useMemo(() => (from && to && from <= to ? monthsBetween(from, to) : []), [from, to])
  const tooLong = months.length > 24
  const clientName = clients.find((c) => c.id === clientId)?.name ?? ''

  useEffect(() => {
    setOpen(null)
    setMessage('')
    if (!practice || !clientId || !from || !to) {
      setData(null)
      return
    }
    if (from > to) {
      setData(null)
      setError('The start date is after the end date.')
      return
    }
    if (tooLong) {
      setData(null)
      setError('Choose a range of 24 months or less.')
      return
    }
    let cancelled = false
    setLoading(true)
    setError('')
    loadData(clientId, from, to)
      .then((d) => {
        if (cancelled) return
        setData(d)
        setLoading(false)
      })
      .catch((e) => {
        if (cancelled) return
        setError(e.message)
        setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [practice, clientId, from, to, tooLong])

  const report = useMemo(
    () =>
      data && months.length > 0 && !tooLong
        ? buildReport({ txns: data.txns, assigns: data.assigns, cats: data.cats, months, excludeBad })
        : null,
    [data, months, tooLong, excludeBad]
  )

  const warnings = useMemo(() => {
    if (!data || !report) return []
    const w: string[] = []
    const c = report.counts
    const s = (n: number) => (n === 1 ? '' : 's')

    if (data.imports.length === 0) {
      w.push('This client has no bank statements imported, so the report is empty.')
    } else {
      const covered = coveredMonths(data.imports)
      const missing = months.filter((m) => !covered.has(m))
      if (missing.length > 0) {
        w.push(
          `No statement that adds up covers the whole of: ${missing.map(monthLabel).join(', ')}. Figures for those months may be incomplete. (This looks at calendar months, and combines all of the client's accounts.)`
        )
      }
    }
    if (c.uncategorised > 0) {
      w.push(
        `${c.uncategorised} line${s(c.uncategorised)} not categorised (money in ${money(report.uncatInAll)}, money out ${money(report.uncatOutAll)}). They are shown separately at the bottom and are not part of the net result.`
      )
    }
    if (c.excludedBad > 0) {
      w.push(
        `${c.excludedBad} line${s(c.excludedBad)} left out because ${c.excludedBad === 1 ? 'its' : 'their'} statement does not add up. Fix it on the Bank page, or untick the option above.`
      )
    }
    if (c.includedBad > 0) {
      w.push(`${c.includedBad} line${s(c.includedBad)} included come from a statement that does not add up. Treat the figures with care.`)
    }
    if (c.opposite > 0) {
      w.push(
        `${c.opposite} categorised line${s(c.opposite)} go the opposite way to ${c.opposite === 1 ? 'its' : 'their'} category (for example, money out in an income category). ${c.opposite === 1 ? 'It reduces' : 'They reduce'} that category's total. Check ${c.opposite === 1 ? 'it is' : 'they are'} right.`
      )
    }
    if (data.anomalies > 0) {
      w.push(`${data.anomalies} open anomal${data.anomalies === 1 ? 'y' : 'ies'} for this client. Review ${data.anomalies === 1 ? 'it' : 'them'} on the Anomalies page.`)
    }
    return w
  }, [data, report, months])

  async function exportFile(kind: 'xlsx' | 'csv') {
    if (!report || !practice) return
    setError('')
    setMessage('')
    setBusy(true)
    try {
      const safeClient = (clientName || 'client').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '')
      const name = `${safeClient}-income-expense-${from}-to-${to}.${kind}`
      if (kind === 'xlsx') {
        const blob = await buildReportXlsx(
          report,
          { client: clientName, from, to, prepared: new Date().toISOString().slice(0, 10), excludeBad },
          warnings
        )
        download(blob, name)
      } else {
        download(new Blob([buildReportCsv(report)], { type: 'text/csv;charset=utf-8' }), name)
      }
      const { data: u } = await supabase.auth.getUser()
      await supabase.from('audit_log').insert({
        practice_id: practice.id,
        user_id: u.user?.id ?? null,
        action: 'export',
        entity: 'income_expense_report',
        entity_id: clientId,
        details: { from, to, format: kind },
      })
      setMessage('Downloaded.' + (warnings.length > 0 ? ' The warnings are included in the file.' : ''))
    } catch (e: any) {
      setError(e.message ?? 'The download failed.')
    }
    setBusy(false)
  }

  if (!practice) return <p className="p-10">Loading...</p>

  const cell = (n: number) =>
    n === 0 ? <span className="text-gray-300">-</span> : <span className={n < 0 ? 'text-red-700' : ''}>{money(n)}</span>

  const lineTable = (lines: RTxn[]) => (
    <div className="space-y-1">
      <table className="text-sm">
        <tbody>
          {lines.slice(0, 200).map((l) => (
            <tr key={l.id}>
              <td className="pr-6 whitespace-nowrap">{l.txn_date}</td>
              <td className="pr-6">{l.description}</td>
              <td className={'text-right whitespace-nowrap ' + (l.amount < 0 ? 'text-red-700' : 'text-green-700')}>
                {money(l.amount)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {lines.length > 200 && <p className="text-xs text-gray-400">Showing the first 200 of {lines.length}.</p>}
    </div>
  )

  const catRows = (list: CatRow[]) =>
    list.map((row) => (
      <Fragment key={row.cat.id}>
        <tr className="border-t">
          <td className="p-3 pl-6 sticky left-0 bg-white">
            <button onClick={() => setOpen(open === row.cat.id ? null : row.cat.id)} className="text-left text-blue-600">
              {row.cat.name}
            </button>
            <span className="ml-2 text-xs text-gray-400">{row.lines.length}</span>
          </td>
          {months.map((m) => (
            <td key={m} className="p-3 text-right whitespace-nowrap">{cell(row.byMonth[m])}</td>
          ))}
          <td className="p-3 text-right font-medium whitespace-nowrap">{cell(row.total)}</td>
        </tr>
        {open === row.cat.id && (
          <tr className="bg-gray-50">
            <td colSpan={months.length + 2} className="p-3">{lineTable(row.lines)}</td>
          </tr>
        )}
      </Fragment>
    ))

  const totalRow = (label: string, by: Record<string, number>, all: number) => (
    <tr className="border-t bg-gray-50 font-semibold">
      <td className="p-3 sticky left-0 bg-gray-50">{label}</td>
      {months.map((m) => (
        <td key={m} className="p-3 text-right whitespace-nowrap">{cell(by[m])}</td>
      ))}
      <td className="p-3 text-right whitespace-nowrap">{cell(all)}</td>
    </tr>
  )

  const sectionHead = (title: string) => (
    <tr className="bg-gray-100">
      <td colSpan={months.length + 2} className="p-3 font-semibold">{title}</td>
    </tr>
  )

  const input = 'border rounded-lg p-2 bg-white text-sm'
  const movement = report
    ? Math.round((report.netAll + report.otherAll + report.uncatInAll - report.uncatOutAll) * 100) / 100
    : 0

  return (
    <main className="max-w-6xl mx-auto p-8 space-y-6">
      <h1 className="text-xl font-semibold">Income and expense report</h1>
      <p className="text-sm text-gray-500">
        A cash-basis summary of categorised bank lines, by the date each line hit the bank, including VAT. It is not a set of
        financial statements.
      </p>
      {message && <p className="text-green-700 text-sm">{message}</p>}
      {error && <p className="text-red-600 text-sm">{error}</p>}

      <div className="bg-white rounded-xl shadow p-6 flex flex-wrap items-end gap-4">
        <div>
          <label className="text-xs text-gray-500 block mb-1">Client</label>
          <select className={input + ' w-64'} value={clientId} onChange={(e) => setClientId(e.target.value)}>
            <option value="">Choose a client...</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="text-xs text-gray-500 block mb-1">From</label>
          <input type="date" className={input} value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div>
          <label className="text-xs text-gray-500 block mb-1">To</label>
          <input type="date" className={input} value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        <label className="flex items-center gap-2 text-sm pb-2">
          <input type="checkbox" checked={excludeBad} onChange={(e) => setExcludeBad(e.target.checked)} />
          Leave out lines from statements that do not add up
        </label>
      </div>

      {loading && <p className="text-sm text-gray-500">Loading...</p>}

      {report && !loading && (
        <>
          {report.counts.categorised === 0 && (
            <p className="text-sm bg-amber-50 text-amber-900 rounded-lg p-3">
              No lines in this range have been categorised yet. Do that on the{' '}
              <Link href="/categorise" className="text-blue-600">Categorise</Link> page first.
            </p>
          )}

          <div className="grid sm:grid-cols-4 gap-4">
            <div className="bg-white rounded-xl shadow p-5">
              <p className="text-sm text-gray-500">Income</p>
              <p className="text-2xl font-semibold">{money(report.incomeAll)}</p>
            </div>
            <div className="bg-white rounded-xl shadow p-5">
              <p className="text-sm text-gray-500">Expenses</p>
              <p className="text-2xl font-semibold">{money(report.expenseAll)}</p>
            </div>
            <div className="bg-white rounded-xl shadow p-5">
              <p className="text-sm text-gray-500">Net result</p>
              <p className={'text-2xl font-semibold ' + (report.netAll < 0 ? 'text-red-700' : '')}>{money(report.netAll)}</p>
            </div>
            <div className="bg-white rounded-xl shadow p-5">
              <p className="text-sm text-gray-500">Lines categorised</p>
              <p className="text-2xl font-semibold">
                {report.counts.included ? Math.round((report.counts.categorised / report.counts.included) * 100) : 0}%
              </p>
              <p className="text-xs text-gray-400">{report.counts.categorised} of {report.counts.included}</p>
            </div>
          </div>

          {warnings.length > 0 && (
            <div className="bg-amber-50 text-amber-900 rounded-xl p-5 space-y-2">
              <p className="font-medium text-sm">Please read before relying on this report</p>
              <ul className="list-disc ml-5 text-sm space-y-1">
                {warnings.map((w, i) => <li key={i}>{w}</li>)}
              </ul>
            </div>
          )}

          <div className="flex flex-wrap gap-3">
            <button
              onClick={() => exportFile('xlsx')}
              disabled={busy}
              className="bg-blue-600 text-white rounded-lg px-4 py-2 text-sm disabled:opacity-50"
            >
              {busy ? 'Preparing...' : 'Download Excel'}
            </button>
            <button
              onClick={() => exportFile('csv')}
              disabled={busy}
              className="border rounded-lg px-4 py-2 text-sm bg-white disabled:opacity-50"
            >
              Download CSV
            </button>
          </div>

          <div className="bg-white rounded-xl shadow overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-gray-500 border-b">
                <tr>
                  <th className="p-3 sticky left-0 bg-white">Category</th>
                  {months.map((m) => (
                    <th key={m} className="p-3 text-right whitespace-nowrap">{monthLabel(m)}</th>
                  ))}
                  <th className="p-3 text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {sectionHead('Income')}
                {catRows(report.income)}
                {totalRow('Total income', report.incomeBy, report.incomeAll)}

                {sectionHead('Expenses')}
                {catRows(report.expense)}
                {totalRow('Total expenses', report.expenseBy, report.expenseAll)}

                {totalRow('Net result (income less expenses)', report.netBy, report.netAll)}

                {report.other.length > 0 && (
                  <>
                    {sectionHead('Not income or expense (net movement, not part of the result)')}
                    {catRows(report.other)}
                  </>
                )}

                {sectionHead('Not categorised (not included in the result)')}
                <tr className="border-t">
                  <td className="p-3 pl-6 sticky left-0 bg-white">
                    <button onClick={() => setOpen(open === 'uncat' ? null : 'uncat')} className="text-left text-blue-600">
                      Money in and out
                    </button>
                    <span className="ml-2 text-xs text-gray-400">{report.uncatLines.length}</span>
                  </td>
                  {months.map((m) => (
                    <td key={m} className="p-3 text-right whitespace-nowrap">
                      <div>{cell(report.uncatIn[m])}</div>
                      <div className="text-xs">{report.uncatOut[m] === 0 ? '' : '-' + money(report.uncatOut[m])}</div>
                    </td>
                  ))}
                  <td className="p-3 text-right whitespace-nowrap">
                    <div>{cell(report.uncatInAll)}</div>
                    <div className="text-xs">{report.uncatOutAll === 0 ? '' : '-' + money(report.uncatOutAll)}</div>
                  </td>
                </tr>
                {open === 'uncat' && (
                  <tr className="bg-gray-50">
                    <td colSpan={months.length + 2} className="p-3">{lineTable(report.uncatLines)}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="bg-white rounded-xl shadow p-5 text-sm space-y-1">
            <p>
              <span className="font-medium">Cross-check:</span> money that moved through the bank on the lines in this report
              is <span className="font-medium">{money(movement)}</span> (net result + not income or expense + uncategorised).
            </p>
            <p className="text-gray-500">
              For a single account with complete statements, this should equal the closing balance less the opening
              balance for the same dates. If it does not, a statement is missing or a line was left out.
            </p>
          </div>
        </>
      )}
    </main>
  )
}
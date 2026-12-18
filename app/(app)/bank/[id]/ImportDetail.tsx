'use client'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Search,
  Trash2,
} from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'
import FilterMenu from '@/components/FilterMenu'

type RelatedClient = { name: string }
type ImportRow = {
  id: string
  client_id: string
  source: string
  file_name: string | null
  bank_name: string | null
  account_label: string | null
  statement_start: string | null
  statement_end: string | null
  opening_balance: number | null
  closing_balance: number | null
  row_count: number
  reconciles: boolean | null
  note: string | null
  created_at: string
  clients: RelatedClient | RelatedClient[] | null
}
type TransactionRow = {
  id: string
  txn_date: string
  description: string
  amount: number
  balance: number | null
}
type Direction = 'all' | 'credit' | 'debit'
type SortField = 'txn_date' | 'amount'

const PAGE_SIZE = 50
const money = (value: number | null | undefined) =>
  value === null || value === undefined
    ? '—'
    : new Intl.NumberFormat('en-ZA', { style: 'currency', currency: 'ZAR' }).format(Number(value))
const dateLabel = (value: string | null) =>
  value
    ? new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString('en-ZA', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : '—'
const one = <T,>(value: T | T[] | null): T | null =>
  Array.isArray(value) ? value[0] ?? null : value as T | null

export default function ImportDetail() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const practice = usePractice()
  const [imp, setImp] = useState<ImportRow | null>(null)
  const [clientName, setClientName] = useState('')
  const [transactions, setTransactions] = useState<TransactionRow[]>([])
  const [allAmounts, setAllAmounts] = useState<{ amount: number; balance: number | null; txn_date: string }[]>([])
  const [total, setTotal] = useState(0)
  const [label, setLabel] = useState('')
  const [search, setSearch] = useState('')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [direction, setDirection] = useState<Direction>('all')
  const [sortField, setSortField] = useState<SortField>('txn_date')
  const [ascending, setAscending] = useState(true)
  const [page, setPage] = useState(0)
  const [loading, setLoading] = useState(true)
  const [savingLabel, setSavingLabel] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const loadImport = useCallback(async () => {
    const result = await supabase
      .from('bank_imports')
      .select('id, client_id, source, file_name, bank_name, account_label, statement_start, statement_end, opening_balance, closing_balance, row_count, reconciles, note, created_at, clients(name)')
      .eq('id', id)
      .maybeSingle()
    if (result.error) throw new Error(result.error.message)
    if (!result.data) throw new Error('Import not found.')
    return result.data as ImportRow
  }, [id])

  useEffect(() => {
    if (!practice) return
    void loadImport().then((row) => {
      setImp(row)
      setClientName(one(row.clients)?.name ?? '')
      setLabel(row.account_label ?? '')
      setLoading(false)
    }).catch((loadError: unknown) => {
      setError(loadError instanceof Error ? loadError.message : 'Import not found.')
      setLoading(false)
    })
  }, [practice, loadImport])

  const loadAllAmounts = useCallback(async () => {
    const out: { amount: number; balance: number | null; txn_date: string }[] = []
    for (let offset = 0; ; offset += 1000) {
      const result = await supabase
        .from('bank_transactions')
        .select('amount, balance, txn_date')
        .eq('import_id', id)
        .order('txn_date')
        .order('id')
        .range(offset, offset + 999)
      if (result.error) throw new Error(result.error.message)
      out.push(...((result.data as { amount: number; balance: number | null; txn_date: string }[]) ?? []))
      if (!result.data || result.data.length < 1000) break
    }
    return out.map((row) => ({ ...row, amount: Number(row.amount) }))
  }, [id])

  const loadTransactions = useCallback(async () => {
    if (!imp) return
    let query = supabase
      .from('bank_transactions')
      .select('id, txn_date, description, amount, balance', { count: 'exact' })
      .eq('import_id', id)
    const term = search.trim()
    if (term) query = query.ilike('description', `%${term}%`)
    if (fromDate) query = query.gte('txn_date', fromDate)
    if (toDate) query = query.lte('txn_date', toDate)
    if (direction === 'credit') query = query.gt('amount', 0)
    if (direction === 'debit') query = query.lt('amount', 0)
    const result = await query
      .order(sortField, { ascending })
      .order('id', { ascending })
      .range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1)
    if (result.error) {
      setError(result.error.message)
      return
    }
    setTransactions((result.data as TransactionRow[]) ?? [])
    setTotal(result.count ?? 0)
  }, [ascending, direction, fromDate, id, imp, page, search, sortField, toDate])

  useEffect(() => {
    if (!imp) return
    void loadAllAmounts().then(setAllAmounts).catch((loadError: unknown) => {
      setError(loadError instanceof Error ? loadError.message : 'Could not load transaction totals.')
    })
  }, [imp, loadAllAmounts])

  useEffect(() => {
    if (!imp) return
    const timer = window.setTimeout(() => { void loadTransactions() }, search ? 250 : 0)
    return () => window.clearTimeout(timer)
  }, [imp, loadTransactions, search])

  const amountSummary = useMemo(() => {
    const sum = (Math.round(allAmounts.reduce((totalAmount, row) => totalAmount + row.amount, 0) * 100) / 100)
    const credits = Math.round(allAmounts.filter((row) => row.amount > 0).reduce((totalAmount, row) => totalAmount + row.amount, 0) * 100) / 100
    const debits = Math.round(Math.abs(allAmounts.filter((row) => row.amount < 0).reduce((totalAmount, row) => totalAmount + row.amount, 0)) * 100) / 100
    const opening = imp?.opening_balance ?? (allAmounts[0]?.balance !== null && allAmounts[0]?.balance !== undefined
      ? Math.round((allAmounts[0].balance - allAmounts[0].amount) * 100) / 100
      : null)
    const closing = imp?.closing_balance ?? allAmounts[allAmounts.length - 1]?.balance ?? null
    const expected = opening === null ? null : Math.round((opening + sum) * 100) / 100
    const difference = expected === null || closing === null ? null : Math.round((expected - closing) * 100) / 100
    const status = difference === null ? 'unverified' : Math.abs(difference) <= 0.05 ? 'balanced' : 'discrepancy'
    return { credits, debits, sum, opening, closing, expected, difference, status }
  }, [allAmounts, imp])

  async function saveLabel() {
    if (!imp) return
    setError('')
    setMessage('')
    setSavingLabel(true)
    let update = supabase
      .from('bank_imports')
      .update({ account_label: label.trim() || null })
      .eq('client_id', imp.client_id)
    if (imp.bank_name) update = update.eq('bank_name', imp.bank_name)
    else update = update.is('bank_name', null)
    if (imp.account_label?.trim()) update = update.eq('account_label', imp.account_label)
    else update = update.eq('id', id)
    const result = await update.select('id').limit(1)
    setSavingLabel(false)
    if (result.error || !result.data?.length) {
      setError(result.error?.message ?? 'No matching bank imports were updated.')
      return
    }
    setImp({ ...imp, account_label: label.trim() || null })
    setMessage('Account label saved.')
  }

  async function remove() {
    if (!practice || !imp) return
    const confirmed = window.confirm('Delete this import and all its transactions? You can import the statement again afterwards.')
    if (!confirmed) return
    setError('')
    setDeleting(true)
    const { data: userResult } = await supabase.auth.getUser()
    const deletion = await supabase.from('bank_imports').delete().eq('id', id)
    if (deletion.error) {
      setDeleting(false)
      setError(deletion.error.message)
      return
    }
    const audit = await supabase.from('audit_log').insert({
      practice_id: practice.id,
      user_id: userResult.user?.id ?? null,
      action: 'delete',
      entity: 'bank_import',
      entity_id: id,
    })
    if (audit.error) console.error('bank import audit logging failed:', audit.error.message)
    router.push('/bank')
  }

  function changeFilters(update: () => void) {
    setPage(0)
    update()
  }

  if (!practice || loading) {
    return <main className="bank-detail-page"><div className="bank-detail-loading">Loading statement details…</div></main>
  }
  if (!imp) {
    return <main className="bank-detail-page"><div className="bank-detail-error">{error || 'Import not found.'}</div></main>
  }

  const maxPage = Math.max(0, Math.ceil(total / PAGE_SIZE) - 1)
  const statusText = amountSummary.status === 'balanced' ? 'Balanced' : amountSummary.status === 'discrepancy' ? 'Discrepancy' : 'Unable to verify'

  return (
    <main className="bank-detail-page">
      <Link href="/bank" className="bank-back-link"><ArrowLeft size={15} /> Bank statements</Link>
      <header className="bank-detail-header">
        <div>
          <p className="bank-eyebrow">{clientName || 'CLIENT'} · STATEMENT IMPORT</p>
          <h1>{imp.account_label || imp.bank_name || imp.file_name || 'Bank statement'}</h1>
          <p>{dateLabel(imp.statement_start)} <span>—</span> {dateLabel(imp.statement_end)}</p>
        </div>
        <button className="bank-danger-button" onClick={() => void remove()} disabled={deleting}>
          <Trash2 size={15} /> {deleting ? 'Deleting…' : 'Delete import'}
        </button>
      </header>

      {error && <div className="bank-notice error" role="alert"><CircleAlert size={16} /><span>{error}</span></div>}
      {message && <div className="bank-notice success" role="status"><Check size={16} /><span>{message}</span></div>}

      <section className="bank-detail-summary">
        <div className="bank-detail-summary-heading">
          <div><h2>Statement summary</h2><p>Imported {new Date(imp.created_at).toLocaleDateString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric' })}</p></div>
          <span className={'bank-status ' + amountSummary.status}><span />{statusText}</span>
        </div>
        <div className="bank-detail-metrics">
          <div><span>Bank</span><strong>{imp.bank_name || 'Not identified'}</strong></div>
          <div><span>Import method</span><strong>{imp.source === 'ai' ? 'AI extraction' : imp.source.toUpperCase()}</strong></div>
          <div><span>Transactions</span><strong>{Number(imp.row_count).toLocaleString()}</strong></div>
          <div><span>Opening balance</span><strong>{money(amountSummary.opening)}</strong></div>
          <div><span>Closing balance</span><strong>{money(amountSummary.closing)}</strong></div>
        </div>
        <div className="bank-reconciliation-grid">
          <div><span>Total credits</span><strong className="credit-amount">{money(amountSummary.credits)}</strong></div>
          <div><span>Total debits</span><strong className="debit-amount">{money(amountSummary.debits)}</strong></div>
          <div><span>Net movement</span><strong>{money(amountSummary.sum)}</strong></div>
          <div><span>Expected closing</span><strong>{money(amountSummary.expected)}</strong></div>
          <div><span>Closing reference</span><strong>{money(amountSummary.closing)}</strong></div>
          <div><span>Difference</span><strong>{money(amountSummary.difference)}</strong></div>
        </div>
        {amountSummary.status === 'discrepancy' && (
          <p className="bank-reconciliation-note discrepancy">
            <CircleAlert size={15} />
            Expected closing balance differs from the stored closing reference by {money(Math.abs(amountSummary.difference ?? 0))}. Compare the transactions with the original statement; no amounts have been changed.
          </p>
        )}
        {amountSummary.status === 'unverified' && (
          <p className="bank-reconciliation-note">
            <CircleAlert size={15} />
            Unable to verify the balance because the opening balance, closing balance, or required transaction balances are unavailable.
          </p>
        )}
        {imp.note && <p className="bank-import-note">{imp.note}</p>}
      </section>

      <section className="bank-account-label-panel">
        <div>
          <strong>Account label</strong>
          <small>Use a clear name to distinguish this account in statement history.</small>
        </div>
        <input value={label} onChange={(event) => setLabel(event.target.value)} placeholder="e.g. Main business account" aria-label="Account label" />
        <button className="bank-secondary-button" onClick={() => void saveLabel()} disabled={savingLabel}>
          {savingLabel ? 'Saving…' : 'Save label'}
        </button>
      </section>

      <section className="bank-detail-transactions">
        <header className="bank-section-heading">
          <div><h2>Transactions</h2><p>Negative amounts are money out; positive amounts are money in.</p></div>
          <span className="bank-record-count">{total.toLocaleString()} matching</span>
        </header>
        <div className="bank-transaction-toolbar">
          <label className="bank-search">
            <Search size={16} />
            <input value={search} onChange={(event) => changeFilters(() => setSearch(event.target.value))} placeholder="Search descriptions" aria-label="Search transaction descriptions" />
          </label>
          <label className="bank-date-filter"><span>From</span><input type="date" value={fromDate} onChange={(event) => changeFilters(() => setFromDate(event.target.value))} /></label>
          <label className="bank-date-filter"><span>To</span><input type="date" value={toDate} onChange={(event) => changeFilters(() => setToDate(event.target.value))} /></label>
          <FilterMenu
            id="bank-transaction-direction"
            label="Transaction direction"
            value={direction}
            options={[
              { value: 'all', label: 'All transactions' },
              { value: 'credit', label: 'Money in' },
              { value: 'debit', label: 'Money out' },
            ]}
            onChange={(value) => changeFilters(() => setDirection(value as Direction))}
          />
          <FilterMenu
            id="bank-transaction-sort"
            label="Sort transactions"
            value={sortField}
            options={[
              { value: 'txn_date', label: 'Sort by date' },
              { value: 'amount', label: 'Sort by amount' },
            ]}
            onChange={(value) => changeFilters(() => setSortField(value as SortField))}
          />
          <button className="bank-sort-direction" onClick={() => changeFilters(() => setAscending((value) => !value))} aria-label={ascending ? 'Sort descending' : 'Sort ascending'}>
            {ascending ? 'Ascending' : 'Descending'}
          </button>
        </div>

        <div className="bank-table-wrap">
          <table className="bank-table bank-transactions-table">
            <thead><tr><th>Date</th><th>Description</th><th>Direction</th><th className="numeric">Amount</th><th className="numeric">Running balance</th></tr></thead>
            <tbody>
              {transactions.map((transaction) => (
                <tr key={transaction.id}>
                  <td>{dateLabel(transaction.txn_date)}</td>
                  <td><strong className="bank-cell-primary">{transaction.description || 'No description'}</strong></td>
                  <td>
                    <span className={'bank-direction ' + (Number(transaction.amount) < 0 ? 'debit' : 'credit')}>
                      {Number(transaction.amount) < 0 ? <ArrowUpRight size={14} /> : <ArrowDownLeft size={14} />}
                      {Number(transaction.amount) < 0 ? 'Money out' : 'Money in'}
                    </span>
                  </td>
                  <td className={'numeric bank-transaction-amount ' + (Number(transaction.amount) < 0 ? 'debit-amount' : 'credit-amount')}>{money(Number(transaction.amount))}</td>
                  <td className="numeric">{money(transaction.balance === null ? null : Number(transaction.balance))}</td>
                </tr>
              ))}
              {transactions.length === 0 && (
                <tr><td className="bank-table-empty" colSpan={5}>{total ? 'No transactions match these filters.' : 'No transactions were saved with this import.'}</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <footer className="bank-pagination">
          <span>Showing {total === 0 ? 0 : page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, total)} of {total.toLocaleString()}</span>
          <div>
            <button onClick={() => setPage((value) => Math.max(0, value - 1))} disabled={page === 0} aria-label="Previous page"><ChevronLeft size={16} /> Previous</button>
            <span>Page {page + 1} of {maxPage + 1}</span>
            <button onClick={() => setPage((value) => Math.min(maxPage, value + 1))} disabled={page >= maxPage} aria-label="Next page">Next <ChevronRight size={16} /></button>
          </div>
        </footer>
      </section>
    </main>
  )
}

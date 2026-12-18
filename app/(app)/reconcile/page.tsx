'use client'
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  ArrowDownLeft,
  ArrowDownUp,
  ArrowLeftRight,
  ArrowUpRight,
  Check,
  CheckCheck,
  ChevronRight,
  CircleAlert,
  Clock3,
  FileCheck2,
  FileSearch,
  FileText,
  Link2,
  LoaderCircle,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'
import { runMatch } from '@/lib/reconcile'
import FilterMenu from '@/components/FilterMenu'
import DatePicker from '@/components/DatePicker'

type ImportInfo = {
  id: string
  reconciles: boolean | null
  file_name: string | null
  bank_name: string | null
  account_label: string | null
}
type T = {
  id: string
  import_id: string | null
  txn_date: string
  description: string
  amount: number
  balance: number | null
  bank_import: ImportInfo | null
}
type DocumentInfo = { original_name: string | null } | { original_name: string | null }[] | null
type It = {
  id: string
  document_id: string
  supplier: string | null
  document_date: string | null
  total: number
  document_number: string | null
  doc_type: string | null
  documents: DocumentInfo
}
type M = {
  transaction_id: string
  extracted_item_id: string | null
  state: string
  reason: string | null
  score: number | null
  decided_by: string | null
  item: It | null
}
type AuditEvent = { id: string; action: string; created_at: string; user_id: string | null }
type TransactionRow = Omit<T, 'bank_import'> & { bank_imports: ImportInfo | ImportInfo[] | null }
type MatchRow = Omit<M, 'item'> & {
  extracted_items: (Omit<It, 'documents'> & { documents: DocumentInfo }) | (Omit<It, 'documents'> & { documents: DocumentInfo })[] | null
}
type ApprovedItemRow = It
type RejectionRow = { transaction_id: string; extracted_item_id: string }
type StatusFilter = 'all' | 'unmatched' | 'matched' | 'probable' | 'no_document' | 'blocked'
type Direction = 'all' | 'out' | 'in'
type SortField = 'txn_date' | 'amount'

const PAGE_SIZE = 40
const STATUS_OPTIONS = [
  { value: 'all', label: 'All statuses' },
  { value: 'unmatched', label: 'Unmatched' },
  { value: 'probable', label: 'Suggested match' },
  { value: 'matched', label: 'Matched' },
  { value: 'no_document', label: 'No document required' },
  { value: 'blocked', label: 'Blocked' },
]
const money = (amount: number) =>
  new Intl.NumberFormat('en-ZA', { style: 'currency', currency: 'ZAR' }).format(amount)
const dateLabel = (value: string | null | undefined) =>
  value
    ? new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString('en-ZA', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : 'Date unavailable'
const one = <TValue,>(value: TValue | TValue[] | null | undefined): TValue | null =>
  Array.isArray(value) ? value[0] ?? null : value ?? null

async function fetchAll<R>(
  make: (from: number, to: number) => PromiseLike<{ data: R[] | null; error: { message: string } | null }>
): Promise<R[]> {
  const rows: R[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await make(from, from + 999)
    if (error) throw new Error(error.message)
    rows.push(...((data as R[]) ?? []))
    if (!data || data.length < 1000) return rows
  }
}

function bucket(transaction: T, match: M | undefined): StatusFilter {
  if (!match && transaction.bank_import?.reconciles === false) return 'blocked'
  if (!match) return 'unmatched'
  if (match.state === 'probable') return 'probable'
  if (match.state === 'matched' || match.state === 'confirmed') return 'matched'
  if (match.state === 'no_document' || match.state === 'ignored') return 'no_document'
  return 'all'
}

function statusText(transaction: T, match: M | undefined) {
  const state = bucket(transaction, match)
  if (state === 'blocked') return 'Blocked'
  if (state === 'unmatched') return 'Unmatched'
  if (state === 'probable') return 'Needs review'
  if (state === 'matched') return match?.state === 'confirmed' ? 'Confirmed' : 'Matched'
  if (state === 'no_document') return match?.state === 'ignored' ? 'Set aside' : 'No document required'
  return 'Set aside'
}

function documentName(item: It | null | undefined) {
  return one(item?.documents)?.original_name || item?.supplier || 'Supporting document'
}

function scoreLabel(score: number | null) {
  if (score === null) return null
  return `${Math.round(score * 100)}% match score`
}

export default function ReconcilePage() {
  const practice = usePractice()
  const [clients, setClients] = useState<{ id: string; name: string }[]>([])
  const [clientId, setClientId] = useState('')
  const [txns, setTxns] = useState<T[]>([])
  const [matches, setMatches] = useState<M[]>([])
  const [items, setItems] = useState<It[]>([])
  const [rejections, setRejections] = useState<Set<string>>(new Set())
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('unmatched')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [accountKey, setAccountKey] = useState('')
  const [direction, setDirection] = useState<Direction>('all')
  const [sortField, setSortField] = useState<SortField>('txn_date')
  const [ascending, setAscending] = useState(false)
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [manualSearch, setManualSearch] = useState('')
  const [selectedItemId, setSelectedItemId] = useState('')
  const [noDocumentReason, setNoDocumentReason] = useState('')
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([])
  const [loading, setLoading] = useState(false)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [savingDecision, setSavingDecision] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  useEffect(() => {
    if (!practice) return
    let active = true
    supabase
      .from('clients')
      .select('id, name')
      .eq('active', true)
      .order('name')
      .then(({ data, error: clientsError }) => {
        if (!active) return
        if (clientsError) setError(clientsError.message)
        else setClients(data ?? [])
      })
    return () => { active = false }
  }, [practice])

  const load = useCallback(async (selectedClient: string) => {
    if (!selectedClient) {
      setTxns([])
      setMatches([])
      setItems([])
      setRejections(new Set())
      setLoading(false)
      return
    }
    setLoading(true)
    setError('')
    try {
      const transactions = await fetchAll<TransactionRow>((from, to) =>
        supabase
          .from('bank_transactions')
          .select('id, import_id, txn_date, description, amount, balance, bank_imports(id, reconciles, file_name, bank_name, account_label)')
          .eq('client_id', selectedClient)
          .order('txn_date')
          .order('id')
          .range(from, to)
      )
      setTxns(transactions.map((row) => {
        const importInfo = one(row.bank_imports)
        return {
          id: row.id,
          import_id: row.import_id,
          txn_date: row.txn_date,
          description: row.description ?? '',
          amount: Number(row.amount),
          balance: row.balance === null ? null : Number(row.balance),
          bank_import: importInfo ? { ...importInfo } : null,
        }
      }))

      const matchRows = await fetchAll<MatchRow>((from, to) =>
        supabase
          .from('txn_matches')
          .select('transaction_id, extracted_item_id, state, reason, score, decided_by, extracted_items(id, document_id, supplier, total, document_date, document_number, doc_type, documents(original_name))')
          .eq('client_id', selectedClient)
          .order('transaction_id')
          .range(from, to)
      )
      setMatches(matchRows.map((row) => {
        const item = one(row.extracted_items)
        return {
          transaction_id: row.transaction_id,
          extracted_item_id: row.extracted_item_id,
          state: row.state,
          reason: row.reason,
          score: row.score === null ? null : Number(row.score),
          decided_by: row.decided_by ?? null,
          item: item ? { ...item, total: Number(item.total) } : null,
        }
      }))

      const approved = await fetchAll<ApprovedItemRow>((from, to) =>
        supabase
          .from('extracted_items')
          .select('id, document_id, supplier, document_date, total, document_number, doc_type, documents(original_name)')
          .eq('client_id', selectedClient)
          .eq('status', 'approved')
          .neq('doc_type', 'bank_statement')
          .not('total', 'is', null)
          .order('id')
          .range(from, to)
      )
      setItems(approved.map((row) => ({ ...row, total: Number(row.total) })))

      const rejected = await fetchAll<RejectionRow>((from, to) =>
        supabase
          .from('match_rejections')
          .select('transaction_id, extracted_item_id')
          .eq('client_id', selectedClient)
          .order('transaction_id')
          .range(from, to)
      )
      setRejections(new Set(rejected.map((row) => `${row.transaction_id}|${row.extracted_item_id}`)))
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load reconciliation data.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!clientId) return
    const timer = window.setTimeout(() => { void load(clientId) }, 0)
    return () => window.clearTimeout(timer)
  }, [clientId, load])

  const matchBy = useMemo(() => {
    const result: Record<string, M> = {}
    for (const match of matches) result[match.transaction_id] = match
    return result
  }, [matches])
  const usedFinal = useMemo(
    () => new Set(matches.filter((match) => ['matched', 'confirmed'].includes(match.state) && match.extracted_item_id).map((match) => match.extracted_item_id as string)),
    [matches]
  )
  const usedAny = useMemo(
    () => new Set(matches.filter((match) => match.extracted_item_id).map((match) => match.extracted_item_id as string)),
    [matches]
  )

  const counts = useMemo(() => {
    const result = { awaiting: 0, matched: 0, attention: 0, unmatched: 0, blocked: 0, confirmed: 0 }
    for (const transaction of txns) {
      const match = matchBy[transaction.id]
      const state = bucket(transaction, match)
      if (state === 'unmatched') result.awaiting++
      if (state === 'matched') {
        result.matched++
        if (match?.state === 'confirmed') result.confirmed++
      }
      if (state === 'probable') result.attention++
      if (state === 'no_document' || state === 'all') result.unmatched++
      if (state === 'blocked') result.blocked++
    }
    return result
  }, [matchBy, txns])

  const accountOptions = useMemo(() => {
    const options = new Map<string, string>()
    for (const transaction of txns) {
      const info = transaction.bank_import
      if (!info) continue
      const key = `${info.bank_name ?? ''}|${info.account_label ?? ''}`
      const label = [info.account_label, info.bank_name].filter(Boolean).join(' · ') || 'Unlabelled account'
      options.set(key, label)
    }
    return [{ value: '', label: 'All accounts' }, ...[...options].map(([value, label]) => ({ value, label }))]
  }, [txns])

  const visible = useMemo(() => {
    const query = search.trim().toLowerCase()
    return txns.filter((transaction) => {
      const match = matchBy[transaction.id]
      const state = bucket(transaction, match)
      if (statusFilter !== 'all' && state !== statusFilter) return false
      if (fromDate && transaction.txn_date < fromDate) return false
      if (toDate && transaction.txn_date > toDate) return false
      if (direction === 'out' && transaction.amount >= 0) return false
      if (direction === 'in' && transaction.amount <= 0) return false
      if (accountKey) {
        const info = transaction.bank_import
        if (!info || `${info.bank_name ?? ''}|${info.account_label ?? ''}` !== accountKey) return false
      }
      if (query) {
        const text = [
          transaction.description,
          transaction.bank_import?.file_name,
          transaction.bank_import?.bank_name,
          transaction.bank_import?.account_label,
          match?.item?.supplier,
          documentName(match?.item),
        ].filter(Boolean).join(' ').toLowerCase()
        if (!text.includes(query)) return false
      }
      return true
    }).sort((a, b) => {
      const comparison = sortField === 'txn_date'
        ? a.txn_date.localeCompare(b.txn_date)
        : a.amount - b.amount
      return ascending ? comparison : -comparison
    })
  }, [accountKey, ascending, direction, fromDate, matchBy, search, sortField, statusFilter, toDate, txns])

  const totalPages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE))
  const pageRows = visible.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
  const selected = selectedId ? txns.find((transaction) => transaction.id === selectedId) ?? null : null
  const selectedMatch = selected ? matchBy[selected.id] : undefined
  const currentSuggestion = selectedMatch?.item ?? null
  const selectedCandidate = items.find((item) => item.id === selectedItemId) ?? null
  const withoutPayment = items.filter((item) => !usedAny.has(item.id))
  const manualCandidates = useMemo(() => {
    if (!selected) return []
    const query = manualSearch.trim().toLowerCase()
    return items.filter((item) => {
      if (usedFinal.has(item.id) && item.id !== selectedMatch?.extracted_item_id) return false
      if (Math.abs(Math.abs(selected.amount) - item.total) > 0.01) return false
      if (rejections.has(`${selected.id}|${item.id}`)) return false
      if (!query) return true
      return `${item.supplier ?? ''} ${item.document_number ?? ''} ${item.doc_type ?? ''} ${documentName(item)}`.toLowerCase().includes(query)
    }).slice(0, 40)
  }, [items, manualSearch, rejections, selected, selectedMatch?.extracted_item_id, usedFinal])

  const recentAudit = useCallback(async (transactionId: string) => {
    setHistoryLoading(true)
    const result = await supabase
      .from('audit_log')
      .select('id, action, created_at, user_id')
      .eq('entity', 'txn_match')
      .eq('entity_id', transactionId)
      .order('created_at', { ascending: false })
      .limit(10)
    if (result.error) {
      setError(`Could not load match history: ${result.error.message}`)
      setAuditEvents([])
    } else {
      setAuditEvents((result.data as AuditEvent[]) ?? [])
    }
    setHistoryLoading(false)
  }, [])

  useEffect(() => {
    if (!selectedId) return
    const timer = window.setTimeout(() => { void recentAudit(selectedId) }, 0)
    return () => window.clearTimeout(timer)
  }, [recentAudit, selectedId])

  function openTransaction(transaction: T) {
    setSelectedId(transaction.id)
    setSelectedItemId(matchBy[transaction.id]?.item?.id ?? '')
    setManualSearch('')
    setError('')
  }

  async function audit(action: string, transactionId: string) {
    if (!practice) return null
    const { data: user } = await supabase.auth.getUser()
    const result = await supabase.from('audit_log').insert({
      practice_id: practice.id,
      user_id: user.user?.id ?? null,
      action,
      entity: 'txn_match',
      entity_id: transactionId,
    })
    return result.error
  }

  async function runMatching() {
    if (!practice || !clientId) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const lockedTransactions = new Set(
        matches.filter((match) => match.state === 'confirmed' || match.state === 'no_document').map((match) => match.transaction_id)
      )
      const usedByLocked = new Set(
        matches.filter((match) => match.state === 'confirmed' && match.extracted_item_id).map((match) => match.extracted_item_id as string)
      )
      const eligible = txns.filter((transaction) => !lockedTransactions.has(transaction.id) && transaction.bank_import?.reconciles !== false)
      const skipped = txns.filter((transaction) => !lockedTransactions.has(transaction.id) && transaction.bank_import?.reconciles === false).length
      const output = runMatch({
        transactions: eligible.map(({ id, txn_date, description, amount }) => ({ id, txn_date, description, amount })),
        items: items.filter((item) => !usedByLocked.has(item.id)),
        rejected: rejections,
      })

      const deletion = await supabase
        .from('txn_matches')
        .delete()
        .eq('client_id', clientId)
        .in('state', ['matched', 'probable', 'ignored'])
      if (deletion.error) throw new Error(deletion.error.message)
      for (let index = 0; index < output.length; index += 500) {
        const batch = output.slice(index, index + 500).map((match) => ({ ...match, practice_id: practice.id, client_id: clientId }))
        const insertion = await supabase.from('txn_matches').insert(batch)
        if (insertion.error) throw new Error(insertion.error.message)
      }
      const run = await supabase
        .from('recon_runs')
        .upsert({ client_id: clientId, practice_id: practice.id, ran_at: new Date().toISOString() }, { onConflict: 'client_id' })
      if (run.error) throw new Error(run.error.message)

      const total = (state: string) => output.filter((match) => match.state === state).length
      setMessage(
        `Matched ${total('matched')} automatically, ${total('probable')} need a check, ${total('ignored')} set aside.` +
        (skipped > 0 ? ` ${skipped} transactions were excluded because their statement does not balance.` : '')
      )
      setStatusFilter(total('probable') > 0 ? 'probable' : 'unmatched')
      setPage(0)
      await load(clientId)
    } catch (runError) {
      setError('Matching failed: ' + (runError instanceof Error ? runError.message : String(runError)))
    } finally {
      setBusy(false)
    }
  }

  async function saveDecision(transaction: T, itemId: string | null, state: 'confirmed' | 'no_document', reason?: string) {
    if (!practice) return
    setError('')
    if (state === 'confirmed') {
      const item = items.find((candidate) => candidate.id === itemId)
      if (!item || Math.abs(Math.abs(transaction.amount) - item.total) > 0.01) {
        setError('Choose an approved document with the same amount. Partial-payment matching is not supported.')
        return
      }
      const conflictingMatch = matches.find((match) =>
        match.extracted_item_id === itemId &&
        ['matched', 'confirmed'].includes(match.state) &&
        match.transaction_id !== transaction.id
      )
      if (conflictingMatch) {
        setError('That document is already linked to another transaction.')
        return
      }
    }
    setSavingDecision(true)
    try {
      const { data: user, error: userError } = await supabase.auth.getUser()
      if (userError) throw new Error(userError.message)
      const result = await supabase.from('txn_matches').upsert(
        {
          transaction_id: transaction.id,
          practice_id: practice.id,
          client_id: clientId,
          extracted_item_id: itemId,
          state,
          score: null,
          reason: state === 'no_document'
            ? reason?.trim() || 'Marked as needing no document'
            : selectedMatch?.state === 'probable' && itemId === selectedMatch.extracted_item_id
              ? 'Confirmed by a reviewer'
              : 'Linked by a reviewer',
          decided_by: user.user?.id ?? null,
        },
        { onConflict: 'transaction_id' }
      )
      if (result.error) throw new Error(result.error.message)
      const auditError = await audit(state === 'no_document' ? 'no_document' : 'link', transaction.id)
      setMessage(state === 'no_document' ? 'Transaction marked as not requiring a document.' : 'Match saved.')
      if (auditError) setError(`Decision saved, but audit logging failed: ${auditError.message}`)
      setSelectedId(null)
      await load(clientId)
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not save this decision.')
    } finally {
      setSavingDecision(false)
    }
  }

  async function confirmSuggestion(transaction: T) {
    const match = matchBy[transaction.id]
    if (!match?.item) return
    await saveDecision(transaction, match.item.id, 'confirmed')
  }

  async function rejectSuggestion(transaction: T) {
    const match = matchBy[transaction.id]
    if (!practice || !match?.extracted_item_id) return
    setError('')
    setSavingDecision(true)
    try {
      const rejection = await supabase.from('match_rejections').upsert(
        { transaction_id: transaction.id, extracted_item_id: match.extracted_item_id, practice_id: practice.id, client_id: clientId },
        { onConflict: 'transaction_id,extracted_item_id', ignoreDuplicates: true }
      )
      if (rejection.error) throw new Error(rejection.error.message)
      const deletion = await supabase.from('txn_matches').delete().eq('transaction_id', transaction.id)
      if (deletion.error) throw new Error(deletion.error.message)
      const auditError = await audit('reject', transaction.id)
      if (auditError) setError(`Suggestion rejected, but audit logging failed: ${auditError.message}`)
      setMessage('Suggestion rejected. It will not be suggested again for this transaction.')
      setSelectedId(null)
      await load(clientId)
    } catch (rejectError) {
      setError(rejectError instanceof Error ? rejectError.message : 'Could not reject this suggestion.')
    } finally {
      setSavingDecision(false)
    }
  }

  async function unlink(transaction: T, rememberRejection: boolean) {
    if (!practice) return
    const match = matchBy[transaction.id]
    if (rememberRejection && match?.extracted_item_id) {
      const rejection = await supabase.from('match_rejections').upsert(
        { transaction_id: transaction.id, extracted_item_id: match.extracted_item_id, practice_id: practice.id, client_id: clientId },
        { onConflict: 'transaction_id,extracted_item_id', ignoreDuplicates: true }
      )
      if (rejection.error) {
        setError(rejection.error.message)
        return
      }
    }
    const result = await supabase.from('txn_matches').delete().eq('transaction_id', transaction.id)
    if (result.error) {
      setError(result.error.message)
      return
    }
    const auditError = await audit(rememberRejection ? 'reject' : 'unlink', transaction.id)
    if (auditError) setError(`Match removed, but audit logging failed: ${auditError.message}`)
    else setMessage(rememberRejection ? 'Suggestion rejected.' : 'Match removed.')
    setSelectedId(null)
    await load(clientId)
  }

  function applyCardFilter(filter: StatusFilter) {
    setStatusFilter(filter)
    setPage(0)
  }

  if (!practice) return <main className="reconcile-page"><div className="reconcile-loading">Loading workspace…</div></main>

  const selectedBlocked = selected?.bank_import?.reconciles === false
  const pageStart = visible.length ? page * PAGE_SIZE + 1 : 0
  const pageEnd = Math.min((page + 1) * PAGE_SIZE, visible.length)
  const noDocumentReasons = ['Bank charge', 'Bank interest', 'Internal transfer', 'Other']

  return (
    <main className="reconcile-page">
      <header className="reconcile-header">
        <div>
          <p className="reconcile-eyebrow">BOOKKEEPING WORKSPACE</p>
          <h1>Reconcile</h1>
          <p>Match bank transactions with their supporting documents and resolve outstanding items.</p>
        </div>
        <button type="button" className="reconcile-run-button" onClick={() => void runMatching()} disabled={!clientId || busy || txns.length === 0}>
          {busy ? <LoaderCircle size={16} className="reconcile-spin" /> : <Sparkles size={16} />}
          {busy ? 'Finding matches…' : 'Run matching'}
        </button>
      </header>

      {(message || error) && (
        <div className={`reconcile-alert ${error ? 'error' : 'success'}`} role={error ? 'alert' : 'status'}>
          {error ? <CircleAlert size={16} /> : <Check size={16} />}
          <span>{error || message}</span>
          <button type="button" onClick={() => { setError(''); setMessage('') }} aria-label="Dismiss message"><X size={15} /></button>
        </div>
      )}

      <section className="reconcile-controls">
        <div className="reconcile-client-control">
          <span className="reconcile-control-label">Client</span>
          <FilterMenu
            id="reconcile-client"
            label="Client"
            value={clientId}
            options={[
              { value: '', label: 'Choose a client' },
              ...clients.map((client) => ({ value: client.id, label: client.name })),
            ]}
            onChange={(value) => {
              setClientId(value)
              setTxns([])
              setMatches([])
              setItems([])
              setStatusFilter('unmatched')
              setFromDate('')
              setToDate('')
              setAccountKey('')
              setSearch('')
              setPage(0)
              setSelectedId(null)
              setMessage('')
              setError('')
            }}
          />
        </div>
        {clientId && (
          <>
            <div className="reconcile-control-divider" />
            <div className="reconcile-data-caption">
              <span>{txns.length.toLocaleString()} transactions</span>
              <span>{items.length.toLocaleString()} approved documents</span>
            </div>
            <button type="button" className="reconcile-refresh-button" onClick={() => void load(clientId)} disabled={loading || busy} aria-label="Refresh reconciliation data">
              <RefreshCw size={15} className={loading ? 'reconcile-spin' : ''} />
              Refresh
            </button>
          </>
        )}
      </section>

      {!clientId ? (
        <section className="reconcile-empty">
          <span className="reconcile-empty-icon"><ArrowLeftRight size={22} /></span>
          <h2>Select a client to begin</h2>
          <p>Choose a client to review bank transactions and match them with approved invoices or receipts.</p>
        </section>
      ) : loading ? (
        <div className="reconcile-loading"><LoaderCircle size={18} className="reconcile-spin" />Loading reconciliation data…</div>
      ) : txns.length === 0 ? (
        <section className="reconcile-empty">
          <span className="reconcile-empty-icon"><FileSearch size={22} /></span>
          <h2>No transactions to reconcile</h2>
          <p>Import a bank statement first. New transactions will appear here once they’re available.</p>
          <Link href="/bank" className="reconcile-secondary-link">Open Bank <ChevronRight size={15} /></Link>
        </section>
      ) : (
        <>
          <section className="reconcile-summary-grid" aria-label="Reconciliation summary">
            <button type="button" className="reconcile-summary-card" onClick={() => applyCardFilter('unmatched')}>
              <span className="reconcile-summary-icon lavender"><Clock3 size={18} /></span>
              <span className="reconcile-summary-label">Awaiting reconciliation</span>
              <strong>{counts.awaiting.toLocaleString()}</strong>
              <small>Eligible transactions without a decision</small>
            </button>
            <button type="button" className="reconcile-summary-card" onClick={() => applyCardFilter('matched')}>
              <span className="reconcile-summary-icon green"><CheckCheck size={18} /></span>
              <span className="reconcile-summary-label">Automatically matched</span>
              <strong>{Math.max(0, counts.matched - counts.confirmed).toLocaleString()}</strong>
              <small>{counts.confirmed} additionally confirmed by a reviewer</small>
            </button>
            <button type="button" className="reconcile-summary-card" onClick={() => applyCardFilter('probable')}>
              <span className="reconcile-summary-icon amber"><CircleAlert size={18} /></span>
              <span className="reconcile-summary-label">Needs attention</span>
              <strong>{counts.attention.toLocaleString()}</strong>
              <small>Suggested matches waiting for review</small>
            </button>
            <button type="button" className="reconcile-summary-card" onClick={() => applyCardFilter('no_document')}>
              <span className="reconcile-summary-icon neutral"><FileText size={18} /></span>
              <span className="reconcile-summary-label">Unmatched</span>
              <strong>{counts.unmatched.toLocaleString()}</strong>
              <small>Set aside or marked no document required</small>
            </button>
          </section>

          {counts.blocked > 0 && (
            <div className="reconcile-blocked-banner">
              <span><ShieldAlert size={17} /></span>
              <div>
                <strong>{counts.blocked} transaction{counts.blocked === 1 ? '' : 's'} blocked from automatic matching</strong>
                <p>These transactions belong to a statement with a balance discrepancy. Review the statement in Bank. Manual matching remains available if you verify the source first.</p>
              </div>
              <button type="button" onClick={() => applyCardFilter('blocked')}>Review blocked</button>
            </div>
          )}

          <section className="reconcile-workspace">
            <header className="reconcile-workspace-heading">
              <div>
                <h2>Transaction matching</h2>
                <p>Compare bank activity with approved supporting documents.</p>
              </div>
              <span className="reconcile-result-count">{visible.length.toLocaleString()} transaction{visible.length === 1 ? '' : 's'}</span>
            </header>
            <div className="reconcile-toolbar">
              <label className="reconcile-search">
                <Search size={15} />
                <input value={search} onChange={(event) => { setSearch(event.target.value); setPage(0) }} placeholder="Search descriptions, suppliers or statements" aria-label="Search transactions" />
              </label>
              <FilterMenu
                id="reconcile-status"
                label="Status"
                value={statusFilter}
                options={STATUS_OPTIONS}
                onChange={(value) => { setStatusFilter(value as StatusFilter); setPage(0) }}
              />
              <FilterMenu
                id="reconcile-account"
                label="Bank account"
                value={accountKey}
                options={accountOptions}
                onChange={(value) => { setAccountKey(value); setPage(0) }}
              />
              <FilterMenu
                id="reconcile-direction"
                label="Transaction direction"
                value={direction}
                options={[
                  { value: 'all', label: 'Money in and out' },
                  { value: 'out', label: 'Money out' },
                  { value: 'in', label: 'Money in' },
                ]}
                onChange={(value) => { setDirection(value as Direction); setPage(0) }}
              />
              <FilterMenu
                id="reconcile-sort"
                label="Sort transactions"
                value={sortField}
                options={[
                  { value: 'txn_date', label: 'Sort by date' },
                  { value: 'amount', label: 'Sort by amount' },
                ]}
                onChange={(value) => { setSortField(value as SortField); setPage(0) }}
              />
              <button type="button" className="reconcile-sort-order" onClick={() => { setAscending((value) => !value); setPage(0) }} aria-label={ascending ? 'Sort descending' : 'Sort ascending'}>
                <ArrowDownUp size={14} /> {ascending ? 'Oldest first' : 'Newest first'}
              </button>
            </div>
            <div className="reconcile-date-filters">
              <span>Date range</span>
              <DatePicker value={fromDate} onChange={(value) => { setFromDate(value); setPage(0) }} label="Start date" />
              <span className="reconcile-date-separator">to</span>
              <DatePicker value={toDate} onChange={(value) => { setToDate(value); setPage(0) }} label="End date" />
              {(fromDate || toDate) && <button type="button" onClick={() => { setFromDate(''); setToDate(''); setPage(0) }}>Clear dates</button>}
            </div>

            {visible.length === 0 ? (
              <div className="reconcile-table-empty">
                <FileSearch size={20} />
                <strong>{search || fromDate || toDate || accountKey ? 'No matching results' : 'All caught up'}</strong>
                <p>{search || fromDate || toDate || accountKey ? 'Try changing the search or filters.' : 'No transactions are in this status.'}</p>
              </div>
            ) : (
              <div className="reconcile-table-wrap">
                <table className="reconcile-table">
                  <thead>
                    <tr>
                      <th>Transaction</th>
                      <th>Bank account</th>
                      <th>Amount</th>
                      <th>Suggested document</th>
                      <th>Status</th>
                      <th><span className="sr-only">Open transaction</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageRows.map((transaction) => {
                      const match = matchBy[transaction.id]
                      const state = bucket(transaction, match)
                      const info = transaction.bank_import
                      const label = info?.account_label || info?.bank_name || 'Bank account'
                      return (
                        <tr
                          key={transaction.id}
                          className={selectedId === transaction.id ? 'selected' : ''}
                          onClick={() => openTransaction(transaction)}
                        >
                          <td>
                            <span className="reconcile-transaction-cell">
                              <span className={`reconcile-direction-icon ${transaction.amount < 0 ? 'out' : 'in'}`}>
                                {transaction.amount < 0 ? <ArrowUpRight size={15} /> : <ArrowDownLeft size={15} />}
                              </span>
                              <span><strong>{transaction.description || 'No description'}</strong><small>{dateLabel(transaction.txn_date)}</small></span>
                            </span>
                          </td>
                          <td><span className="reconcile-account-cell"><strong>{label}</strong><small>{info?.bank_name && label !== info.bank_name ? info.bank_name : info?.file_name || 'Statement source unavailable'}</small></span></td>
                          <td className={`reconcile-amount ${transaction.amount < 0 ? 'out' : 'in'}`}>{money(transaction.amount)}</td>
                          <td>
                            {match?.item ? (
                              <span className="reconcile-document-cell">
                                <span className="reconcile-document-icon"><FileCheck2 size={15} /></span>
                                <span><strong>{documentName(match.item)}</strong><small>{match.item.supplier || 'Approved document'} · {dateLabel(match.item.document_date)}</small></span>
                              </span>
                            ) : match?.state === 'no_document' || match?.state === 'ignored' ? (
                              <span className="reconcile-muted-value">{match.reason || 'No document required'}</span>
                            ) : (
                              <span className="reconcile-muted-value">{match?.state === 'probable' ? 'Suggestion unavailable' : 'No document linked'}</span>
                            )}
                          </td>
                          <td><span className={`reconcile-status ${state}`}><span />{statusText(transaction, match)}</span></td>
                          <td><button type="button" className="reconcile-row-open" aria-label={`Review transaction ${transaction.description}`} onClick={(event) => { event.stopPropagation(); openTransaction(transaction) }}><ChevronRight size={16} /></button></td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <footer className="reconcile-pagination">
              <span>Showing {pageStart}–{pageEnd} of {visible.length.toLocaleString()} transactions</span>
              <div>
                <button type="button" onClick={() => setPage((value) => Math.max(0, value - 1))} disabled={page === 0}>Previous</button>
                <span>Page {page + 1} of {totalPages}</span>
                <button type="button" onClick={() => setPage((value) => Math.min(totalPages - 1, value + 1))} disabled={page >= totalPages - 1}>Next</button>
              </div>
            </footer>
          </section>

          <section className="reconcile-unpaid-section">
            <details>
              <summary><span>Approved documents with no payment found</span><strong>{withoutPayment.length}</strong></summary>
              <p>These may be unpaid, paid from another account, or outside the statement dates currently imported.</p>
              {withoutPayment.slice(0, 50).map((item) => (
                <Link key={item.id} href={`/review/${item.document_id}`} className="reconcile-unpaid-link">
                  <span><FileText size={14} />{documentName(item)}</span>
                  <small>{item.supplier || 'Supplier unknown'} · {dateLabel(item.document_date)}</small>
                  <strong>{money(item.total)}</strong>
                  <ChevronRight size={14} />
                </Link>
              ))}
            </details>
          </section>
        </>
      )}

      {selected && (
        <div className="reconcile-drawer-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedId(null) }}>
          <aside className="reconcile-drawer" role="dialog" aria-modal="true" aria-labelledby="reconcile-drawer-title">
            <header className="reconcile-drawer-header">
              <div><p>TRANSACTION REVIEW</p><h2 id="reconcile-drawer-title">{statusText(selected, selectedMatch)}</h2></div>
              <button type="button" onClick={() => setSelectedId(null)} aria-label="Close transaction details"><X size={18} /></button>
            </header>
            <div className="reconcile-drawer-body">
              {selectedBlocked && (
                <div className="reconcile-drawer-warning">
                  <ShieldAlert size={17} />
                  <span>Automatic matching is blocked because this statement does not balance. Check the original statement before linking a document.</span>
                  {selected.import_id && <Link href={`/bank/${selected.import_id}`}>Review statement <ChevronRight size={14} /></Link>}
                </div>
              )}
              <div className="reconcile-comparison">
                <section className="reconcile-record-card">
                  <div className="reconcile-record-heading"><span className="reconcile-record-icon bank"><ArrowLeftRight size={16} /></span><div><small>BANK TRANSACTION</small><strong>{money(selected.amount)}</strong></div></div>
                  <dl>
                    <div><dt>Date</dt><dd>{dateLabel(selected.txn_date)}</dd></div>
                    <div><dt>Description</dt><dd>{selected.description || 'No description'}</dd></div>
                    <div><dt>Direction</dt><dd>{selected.amount < 0 ? 'Money out (debit)' : selected.amount > 0 ? 'Money in (credit)' : 'Zero amount'}</dd></div>
                    <div><dt>Bank account</dt><dd>{selected.bank_import?.account_label || selected.bank_import?.bank_name || 'Not labelled'}</dd></div>
                    <div><dt>Statement</dt><dd>{selected.bank_import?.file_name || 'Import details unavailable'}</dd></div>
                    <div><dt>Running balance</dt><dd>{selected.balance === null ? 'Not available' : money(selected.balance)}</dd></div>
                  </dl>
                  {selected.import_id && <Link href={`/bank/${selected.import_id}`} className="reconcile-record-link">Open bank statement <ChevronRight size={14} /></Link>}
                </section>

                <section className="reconcile-record-card supporting">
                  <div className="reconcile-record-heading"><span className="reconcile-record-icon document"><FileCheck2 size={16} /></span><div><small>APPROVED DOCUMENT</small><strong>{currentSuggestion ? money(currentSuggestion.total) : selectedCandidate ? money(selectedCandidate.total) : 'Choose a document'}</strong></div></div>
                  {(currentSuggestion || selectedCandidate) ? (
                    <>
                      <h3>{documentName(selectedCandidate ?? currentSuggestion)}</h3>
                      <dl>
                        <div><dt>Supplier / customer</dt><dd>{(selectedCandidate ?? currentSuggestion)?.supplier || 'Not identified'}</dd></div>
                        <div><dt>Document date</dt><dd>{dateLabel((selectedCandidate ?? currentSuggestion)?.document_date)}</dd></div>
                        <div><dt>Document number</dt><dd>{(selectedCandidate ?? currentSuggestion)?.document_number || 'Not available'}</dd></div>
                        <div><dt>Document type</dt><dd>{(selectedCandidate ?? currentSuggestion)?.doc_type?.replace(/_/g, ' ') || 'Not available'}</dd></div>
                        <div><dt>Approval</dt><dd><span className="reconcile-approved-label"><Check size={12} /> Approved</span></dd></div>
                      </dl>
                      <Link href={`/review/${(selectedCandidate ?? currentSuggestion)?.document_id}`} className="reconcile-record-link">View document <ChevronRight size={14} /></Link>
                    </>
                  ) : (
                    <div className="reconcile-no-document"><FileSearch size={19} /><p>Choose an approved document with a matching amount to compare and link it.</p></div>
                  )}
                </section>
              </div>

              {selectedMatch?.reason && (
                <div className={`reconcile-match-explanation ${selectedMatch.state === 'probable' ? 'probable' : ''}`}>
                  <Sparkles size={15} />
                  <span><strong>{selectedMatch.state === 'probable' ? 'Why this was suggested' : 'Match details'}</strong>{selectedMatch.reason}</span>
                  {selectedMatch.state === 'probable' && scoreLabel(selectedMatch.score) && <small>{scoreLabel(selectedMatch.score)}</small>}
                </div>
              )}

              <section className="reconcile-manual-section">
                <div className="reconcile-panel-heading"><div><h3>{currentSuggestion ? 'Choose another document' : 'Find a supporting document'}</h3><p>Only approved documents for this client with the same amount are available.</p></div></div>
                <label className="reconcile-search manual">
                  <Search size={15} />
                  <input value={manualSearch} onChange={(event) => { setManualSearch(event.target.value); setSelectedItemId('') }} placeholder="Search supplier, document name or number" aria-label="Search approved documents" />
                </label>
                {manualCandidates.length === 0 ? (
                  <div className="reconcile-no-candidates">
                    <FileSearch size={17} />
                    <span>{items.length === 0 ? 'No approved supporting documents are available for this client.' : 'No unused approved document has this exact amount. Partial payments are not supported.'}</span>
                  </div>
                ) : (
                  <div className="reconcile-candidate-list">
                    {manualCandidates.map((item) => (
                      <button key={item.id} type="button" className={`reconcile-candidate ${selectedItemId === item.id ? 'selected' : ''}`} onClick={() => setSelectedItemId(item.id)}>
                        <span className="reconcile-candidate-icon"><FileText size={15} /></span>
                        <span className="reconcile-candidate-copy"><strong>{documentName(item)}</strong><small>{item.supplier || 'Supplier unknown'} · {dateLabel(item.document_date)}{item.document_number ? ` · ${item.document_number}` : ''}</small></span>
                        <strong className="reconcile-candidate-amount">{money(item.total)}</strong>
                        {selectedItemId === item.id && <Check size={15} />}
                      </button>
                    ))}
                  </div>
                )}
              </section>

              {selectedMatch?.state === 'probable' && (
                <section className="reconcile-no-doc-action">
                  <strong>Suggestion not correct?</strong>
                  <button type="button" onClick={() => void rejectSuggestion(selected)} disabled={savingDecision}>
                    Reject suggestion
                  </button>
                </section>
              )}
              {(!selectedMatch || selectedMatch.state === 'probable' || selectedMatch.state === 'ignored' || selectedMatch.state === 'no_document') && (
                <section className="reconcile-no-doc-action">
                  <strong>No supporting document needed?</strong>
                  <FilterMenu
                    id="reconcile-no-document-reason"
                    label="Reason no document is needed"
                    variant="compact"
                    value={noDocumentReason}
                    options={[
                      { value: '', label: 'Choose a reason' },
                      ...noDocumentReasons.map((reason) => ({ value: reason, label: reason })),
                    ]}
                    onChange={setNoDocumentReason}
                  />
                  <button type="button" onClick={() => void saveDecision(selected, null, 'no_document', noDocumentReason)} disabled={savingDecision || !noDocumentReason}>
                    Mark no document required
                  </button>
                </section>
              )}

              <section className="reconcile-history-section">
                <div className="reconcile-panel-heading"><div><h3>Decision history</h3><p>Available match actions from the audit log.</p></div></div>
                {historyLoading ? (
                  <div className="reconcile-history-loading"><LoaderCircle size={14} className="reconcile-spin" />Loading history…</div>
                ) : auditEvents.length ? (
                  <div className="reconcile-history-list">
                    {auditEvents.map((event) => (
                      <div key={event.id} className="reconcile-history-event">
                        <span className="reconcile-history-dot" />
                        <div><strong>{event.action.replace(/_/g, ' ')}</strong><small>{new Date(event.created_at).toLocaleString()}</small></div>
                        {event.user_id && <small title={event.user_id}>User {event.user_id.slice(0, 8)}</small>}
                      </div>
                    ))}
                  </div>
                ) : <p className="reconcile-history-empty">No recorded decisions for this transaction yet.</p>}
              </section>
            </div>
            <footer className="reconcile-drawer-footer">
              {selectedMatch && selectedMatch.state !== 'no_document' && (
                <button type="button" className="reconcile-unlink-button" onClick={() => void unlink(selected, selectedMatch.state === 'probable' || selectedMatch.state === 'matched')} disabled={savingDecision}>
                  {selectedMatch.state === 'matched' || selectedMatch.state === 'confirmed' ? 'Unlink' : 'Leave unmatched'}
                </button>
              )}
              {selectedMatch?.state === 'no_document' && <button type="button" className="reconcile-unlink-button" onClick={() => void unlink(selected, false)} disabled={savingDecision}>Undo no-document decision</button>}
              <button type="button" className="reconcile-secondary-button" onClick={() => setSelectedId(null)}>Close</button>
              {selectedItemId && <button type="button" className="reconcile-confirm-button" onClick={() => void saveDecision(selected, selectedItemId, 'confirmed')} disabled={savingDecision}><Link2 size={15} />{savingDecision ? 'Saving…' : 'Confirm match'}</button>}
              {!selectedItemId && selectedMatch?.state === 'probable' && <button type="button" className="reconcile-confirm-button" onClick={() => void confirmSuggestion(selected)} disabled={savingDecision}><Check size={15} />Confirm suggestion</button>}
            </footer>
          </aside>
        </div>
      )}
    </main>
  )
}

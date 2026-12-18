'use client'
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  ArrowDownLeft,
  ChevronRight,
  CircleAlert,
  FileSpreadsheet,
  Landmark,
  Plus,
  Search,
  Sparkles,
  Upload,
  X,
} from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'
import CsvImport from '@/components/CsvImport'
import BankAIImport from '@/components/BankAIImport'
import FilterMenu from '@/components/FilterMenu'

type ClientRow = { id: string; name: string }
type ImportRow = {
  id: string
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
  created_at: string
}
type AccountGroup = {
  key: string
  bankName: string | null
  label: string | null
  imports: ImportRow[]
}
type RecordFilter = 'all' | 'recent' | 'discrepancy' | 'unverified'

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

const accountKey = (row: ImportRow) =>
  `${(row.bank_name ?? '').trim().toLowerCase()}|${(row.account_label ?? '').trim().toLowerCase()}`

const statusLabel = (reconciles: boolean | null) =>
  reconciles === true ? 'Balanced' : reconciles === false ? 'Discrepancy' : 'Unable to verify'

export default function BankPage() {
  const practice = usePractice()
  const [clients, setClients] = useState<ClientRow[]>([])
  const [clientId, setClientId] = useState('')
  const [imports, setImports] = useState<ImportRow[]>([])
  const [transactionCount, setTransactionCount] = useState(0)
  const [referenceTime, setReferenceTime] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [search, setSearch] = useState('')
  const [recordFilter, setRecordFilter] = useState<RecordFilter>('all')
  const [accountFilter, setAccountFilter] = useState('')
  const [showImport, setShowImport] = useState(false)
  const [importMethod, setImportMethod] = useState<'csv' | 'ai' | null>(null)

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
        else setClients((data as ClientRow[]) ?? [])
      })
    return () => {
      active = false
    }
  }, [practice])

  const load = useCallback(async (selectedClientId: string) => {
    if (!selectedClientId) {
      setImports([])
      setTransactionCount(0)
      setReferenceTime(0)
      setLoading(false)
      return
    }
    setLoading(true)
    setError('')
    setImports([])
    setTransactionCount(0)
    setReferenceTime(0)
    try {
      const allImports: ImportRow[] = []
      for (let from = 0; ; from += 1000) {
        const result = await supabase
          .from('bank_imports')
          .select('id, source, file_name, bank_name, account_label, statement_start, statement_end, opening_balance, closing_balance, row_count, reconciles, created_at')
          .eq('client_id', selectedClientId)
          .order('created_at', { ascending: false })
          .range(from, from + 999)
        if (result.error) throw new Error(result.error.message)
        const page = (result.data as ImportRow[]) ?? []
        allImports.push(...page)
        if (page.length < 1000) break
      }

      const countResult = await supabase
        .from('bank_transactions')
        .select('id', { count: 'exact', head: true })
        .eq('client_id', selectedClientId)
      if (countResult.error) throw new Error(countResult.error.message)

      setImports(allImports)
      setTransactionCount(countResult.count ?? 0)
      setReferenceTime(Date.now())
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load bank imports.')
    } finally {
      setLoading(false)
    }
  }, [])

  const accounts = useMemo(() => {
    const groups = new Map<string, AccountGroup>()
    for (const row of imports) {
      const key = accountKey(row)
      const group = groups.get(key) ?? {
        key,
        bankName: row.bank_name,
        label: row.account_label,
        imports: [],
      }
      group.imports.push(row)
      groups.set(key, group)
    }
    return [...groups.values()].sort((a, b) =>
      `${a.label ?? ''}${a.bankName ?? ''}`.localeCompare(`${b.label ?? ''}${b.bankName ?? ''}`)
    )
  }, [imports])

  const recentCount = useMemo(() => {
    const cutoff = referenceTime - 30 * 24 * 60 * 60 * 1000
    return imports.filter((row) => {
      const importedAt = new Date(row.created_at).getTime()
      return importedAt >= cutoff && importedAt <= referenceTime
    }).length
  }, [imports, referenceTime])

  const filteredImports = useMemo(() => {
    const query = search.trim().toLowerCase()
    return imports.filter((row) => {
      const matchesAccount = !accountFilter || accountKey(row) === accountFilter
      const matchesQuery =
        !query ||
        [row.file_name, row.bank_name, row.account_label, row.source]
          .some((value) => value?.toLowerCase().includes(query))
      const age = referenceTime - new Date(row.created_at).getTime()
      const matchesStatus =
        recordFilter === 'all' ||
        (recordFilter === 'recent' && age >= 0 && age <= 30 * 24 * 60 * 60 * 1000) ||
        (recordFilter === 'discrepancy' && row.reconciles === false) ||
        (recordFilter === 'unverified' && row.reconciles === null)
      return matchesAccount && matchesQuery && matchesStatus
    })
  }, [accountFilter, imports, recordFilter, referenceTime, search])

  const selectedClient = clients.find((client) => client.id === clientId)

  function closeImport() {
    setShowImport(false)
    setImportMethod(null)
  }

  function onImportDone(text: string) {
    setMessage(text)
    closeImport()
    void load(clientId)
  }

  if (!practice) return <p className="p-10">Loading workspace…</p>

  return (
    <main className="bank-page">
      <header className="bank-page-header">
        <div>
          <p className="bank-eyebrow">TRANSACTION WORKSPACE</p>
          <h1>Bank</h1>
          <p>Import, extract and manage client bank transactions in one place.</p>
        </div>
        <button className="bank-primary-button" onClick={() => setShowImport(true)}>
          <Plus size={17} />
          Import statement
        </button>
      </header>

      <section className="bank-client-bar">
        <div className="bank-client-copy">
          <span className="bank-client-icon"><Landmark size={17} /></span>
          <div>
            <label htmlFor="bank-client">Client workspace</label>
            <strong>{selectedClient?.name ?? 'Choose a client to view statements'}</strong>
          </div>
        </div>
        <div className="bank-client-select-wrap">
        <FilterMenu
          id="bank-client"
          label="Client"
          variant="compact"
          value={clientId}
          options={[
            { value: '', label: 'Select client' },
            ...clients.map((client) => ({ value: client.id, label: client.name })),
          ]}
          onChange={(nextClientId) => {
              setClientId(nextClientId)
              void load(nextClientId)
              setError('')
              setMessage('')
              setAccountFilter('')
              setRecordFilter('all')
            }}
        />
        </div>
      </section>

      {message && (
        <div className="bank-notice success" role="status">
          <span>{message}</span>
          <button onClick={() => setMessage('')} aria-label="Dismiss import message"><X size={15} /></button>
        </div>
      )}
      {error && (
        <div className="bank-notice error" role="alert">
          <CircleAlert size={16} />
          <span>{error}</span>
        </div>
      )}

      {!clientId ? (
        <section className="bank-empty-state">
          <span><Landmark size={22} /></span>
          <h2>Select a client</h2>
          <p>Choose a client above to see their bank accounts, statement imports and transaction totals.</p>
        </section>
      ) : (
        <>
          <section className="bank-overview-grid" aria-label="Bank import overview">
            <button className="bank-stat-card" onClick={() => { setAccountFilter(''); setRecordFilter('all') }}>
              <span className="bank-stat-icon purple"><Landmark size={18} /></span>
              <span className="bank-stat-label">Account groups</span>
              <strong>{loading ? '—' : accounts.length}</strong>
              <small>Based on imported bank and account labels</small>
            </button>
            <button className="bank-stat-card" onClick={() => { setAccountFilter(''); setRecordFilter('all') }}>
              <span className="bank-stat-icon lavender"><ArrowDownLeft size={18} /></span>
              <span className="bank-stat-label">Transactions</span>
              <strong>{loading ? '—' : transactionCount.toLocaleString()}</strong>
              <small>Imported for {selectedClient?.name ?? 'this client'}</small>
            </button>
            <button className="bank-stat-card" onClick={() => { setAccountFilter(''); setRecordFilter('recent') }}>
              <span className="bank-stat-icon green"><Upload size={17} /></span>
              <span className="bank-stat-label">Latest imports</span>
              <strong>{loading ? '—' : recentCount}</strong>
              <small>Statements imported in the last 30 days</small>
            </button>
            <button className="bank-stat-card" onClick={() => { setAccountFilter(''); setRecordFilter('discrepancy') }}>
              <span className="bank-stat-icon amber"><CircleAlert size={17} /></span>
              <span className="bank-stat-label">Discrepancies</span>
              <strong>{loading ? '—' : imports.filter((row) => row.reconciles === false).length}</strong>
              <small>Imports where balances do not reconcile</small>
            </button>
          </section>

          <section className="bank-section">
            <div className="bank-section-heading">
              <div>
                <h2>Bank accounts</h2>
                <p>Accounts are grouped using the bank and account labels available on imports.</p>
              </div>
            </div>
            {accounts.length === 0 ? (
              <div className="bank-inline-empty">
                <span><Landmark size={18} /></span>
                <div><strong>No bank accounts yet</strong><p>Import a statement to create the first account group.</p></div>
              </div>
            ) : (
              <div className="bank-account-grid">
                {accounts.map((account) => {
                  const latest = [...account.imports].sort((a, b) => b.created_at.localeCompare(a.created_at))[0]
                  return (
                    <button
                      key={account.key}
                      className={'bank-account-card' + (accountFilter === account.key ? ' selected' : '')}
                      onClick={() => { setAccountFilter(accountFilter === account.key ? '' : account.key); setRecordFilter('all') }}
                    >
                      <span className="bank-account-icon"><Landmark size={17} /></span>
                      <span className="bank-account-content">
                        <strong>{account.label || account.bankName || 'Unlabelled account'}</strong>
                        <small>{account.bankName && account.label ? account.bankName : account.imports.length === 1 ? 'Bank account' : 'Statement group'}</small>
                        <span>{account.imports.length} {account.imports.length === 1 ? 'import' : 'imports'} · latest close {money(latest?.closing_balance)}</span>
                      </span>
                      <ChevronRight size={16} />
                    </button>
                  )
                })}
              </div>
            )}
          </section>

          <section className="bank-section bank-history">
            <div className="bank-section-heading bank-history-heading">
              <div>
                <h2>Statement imports</h2>
                <p>Review imported statements and their balance-check status.</p>
              </div>
              <span className="bank-record-count">{filteredImports.length} {filteredImports.length === 1 ? 'statement' : 'statements'}</span>
            </div>
            <div className="bank-toolbar">
              <label className="bank-search">
                <Search size={16} />
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search statements or accounts"
                  aria-label="Search statements or accounts"
                />
              </label>
              <FilterMenu
                id="bank-import-filter"
                label="Statement filter"
                value={recordFilter}
                options={[
                  { value: 'all', label: 'All statements' },
                  { value: 'recent', label: 'Last 30 days' },
                  { value: 'discrepancy', label: 'Discrepancies' },
                  { value: 'unverified', label: 'Unable to verify' },
                ]}
                onChange={(value) => setRecordFilter(value as RecordFilter)}
              />
              {(accountFilter || recordFilter !== 'all' || search) && (
                <button className="bank-clear-filter" onClick={() => { setAccountFilter(''); setRecordFilter('all'); setSearch('') }}>
                  Clear filters
                </button>
              )}
            </div>

            <div className="bank-table-wrap">
              <table className="bank-table">
                <thead>
                  <tr>
                    <th>Statement</th>
                    <th>Account</th>
                    <th>Statement period</th>
                    <th>Imported</th>
                    <th className="numeric">Transactions</th>
                    <th className="numeric">Opening</th>
                    <th className="numeric">Closing</th>
                    <th>Status</th>
                    <th><span className="sr-only">Open import</span></th>
                  </tr>
                </thead>
                <tbody>
                  {loading && (
                    <tr><td className="bank-table-empty" colSpan={9}>Loading statement history…</td></tr>
                  )}
                  {!loading && filteredImports.length === 0 && (
                    <tr>
                      <td className="bank-table-empty" colSpan={9}>
                        {imports.length === 0 ? (
                          <span>No statement imports for this client yet. Choose “Import statement” to get started.</span>
                        ) : (
                          <span>No statements match these filters.</span>
                        )}
                      </td>
                    </tr>
                  )}
                  {!loading && filteredImports.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <span className="bank-statement-name">
                          <span className="bank-file-icon"><FileSpreadsheet size={16} /></span>
                          <span><strong>{row.file_name || 'Bank statement'}</strong><small>{row.source === 'ai' ? 'AI extraction' : row.source.toUpperCase()}</small></span>
                        </span>
                      </td>
                      <td>
                        <strong className="bank-cell-primary">{row.account_label || row.bank_name || 'Unlabelled account'}</strong>
                        {row.account_label && row.bank_name && <small className="bank-cell-secondary">{row.bank_name}</small>}
                      </td>
                      <td>{dateLabel(row.statement_start)} <span className="bank-period-separator">—</span> {dateLabel(row.statement_end)}</td>
                      <td>{new Date(row.created_at).toLocaleDateString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric' })}</td>
                      <td className="numeric">{Number(row.row_count).toLocaleString()}</td>
                      <td className="numeric">{money(row.opening_balance)}</td>
                      <td className="numeric">{money(row.closing_balance)}</td>
                      <td>
                        <span className={'bank-status ' + (row.reconciles === true ? 'balanced' : row.reconciles === false ? 'discrepancy' : 'unverified')}>
                          <span />
                          {statusLabel(row.reconciles)}
                        </span>
                      </td>
                      <td className="bank-row-link">
                        <Link href={`/bank/${row.id}`} aria-label={`View ${row.file_name || 'bank statement'}`}>
                          <ChevronRight size={17} />
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {showImport && (
        <div
          className="bank-modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeImport()
          }}
        >
          <section className="bank-import-modal" role="dialog" aria-modal="true" aria-labelledby="bank-import-title">
            <header className="bank-modal-header">
              <div>
                <span className="bank-modal-kicker">STATEMENT IMPORT</span>
                <h2 id="bank-import-title">{importMethod ? 'Import a statement' : 'Choose an import method'}</h2>
                <p>{selectedClient ? `Importing for ${selectedClient.name}` : 'Select a client before importing a statement.'}</p>
              </div>
              <button onClick={closeImport} className="bank-modal-close" aria-label="Close import dialog"><X size={19} /></button>
            </header>

            {!clientId ? (
              <div className="bank-modal-empty">Choose a client from the page before starting an import.</div>
            ) : !importMethod ? (
              <div className="bank-method-grid">
                <button className="bank-method-card" onClick={() => setImportMethod('csv')}>
                  <span className="bank-method-icon"><FileSpreadsheet size={20} /></span>
                  <strong>CSV or Excel</strong>
                  <small>Map columns, review transactions and check balances before importing.</small>
                  <span className="bank-method-action">Choose file <ChevronRight size={15} /></span>
                </button>
                <button className="bank-method-card" onClick={() => setImportMethod('ai')}>
                  <span className="bank-method-icon ai"><Sparkles size={20} /></span>
                  <strong>AI statement extraction</strong>
                  <small>Extract transactions from a PDF or image, then review and correct them.</small>
                  <span className="bank-method-action">Upload statement <ChevronRight size={15} /></span>
                </button>
              </div>
            ) : (
              <div className="bank-import-flow">
                <button className="bank-back-link" onClick={() => setImportMethod(null)}>← Choose another method</button>
                {importMethod === 'csv' ? (
                  <>
                    <div className="bank-flow-intro">
                      <span className="bank-method-icon"><FileSpreadsheet size={18} /></span>
                      <div><strong>CSV / Excel import</strong><p>Supported formats: CSV and .xlsx · Excel files up to 5 MB</p></div>
                    </div>
                    <CsvImport practiceId={practice.id} clientId={clientId} onDone={onImportDone} />
                  </>
                ) : (
                  <>
                    <div className="bank-flow-intro">
                      <span className="bank-method-icon ai"><Sparkles size={18} /></span>
                      <div><strong>AI statement extraction</strong><p>PDF, JPG or PNG · Maximum 15 MB · Review before saving</p></div>
                    </div>
                    <BankAIImport clientId={clientId} onDone={onImportDone} />
                  </>
                )}
              </div>
            )}
          </section>
        </div>
      )}
    </main>
  )
}

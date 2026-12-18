'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  ClipboardCheck,
  RefreshCcw,
  Search,
  X,
  XCircle,
  ExternalLink,
  Sparkles,
  LoaderCircle,
} from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'
import { detectAnomalies } from '@/lib/anomaly'

type Row = {
  id: string
  client_id: string
  kind: string
  severity: string
  message: string
  status: string
  note: string | null
  created_at: string
  updated_at: string | null
  import_id: string | null
  txn_id: string | null
  item_id: string | null
  fingerprint: string
  clients: { name: string } | null
  extracted_items: { document_id: string } | null
}

type AuditRow = {
  id: string
  action: string
  created_at: string
  user_id: string | null
  details: any
}

const KIND: Record<string, { label: string; category: string }> = {
  unusual_amount: { label: 'Unusual amount', category: 'Unusual transactions' },
  duplicate_payment: { label: 'Possible double payment', category: 'Duplicate payments' },
  missing_recurring: { label: 'Expected item missing', category: 'Missing records' },
  balance_mismatch: { label: 'Balance mismatch', category: 'Bank balance mismatches' },
  statement_gap: { label: 'Statement gap', category: 'Statement period gaps' },
}
const RANK: Record<string, number> = { high: 0, medium: 1, info: 2 }

const one = <T,>(value: T | T[] | null): T | null =>
  Array.isArray(value) ? value[0] ?? null : value ?? null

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

const chunk = <T,>(values: T[], size: number) => {
  const out: T[][] = []
  for (let i = 0; i < values.length; i += size) out.push(values.slice(i, i + size))
  return out
}

export default function AnomaliesPage() {
  const practice = usePractice()
  const [clients, setClients] = useState<{ id: string; name: string }[]>([])
  const [clientId, setClientId] = useState('')
  const [rows, setRows] = useState<Row[]>([])
  const [status, setStatus] = useState('open')
  const [severity, setSeverity] = useState('all')
  const [category, setCategory] = useState('all')
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState('severity')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [selected, setSelected] = useState<Row | null>(null)
  const [decision, setDecision] = useState<{ row: Row; action: 'dismiss' | 'resolve' } | null>(null)
  const [decisionNote, setDecisionNote] = useState('')
  const [auditRows, setAuditRows] = useState<AuditRow[]>([])

  useEffect(() => {
    if (!practice) return
    supabase
      .from('clients')
      .select('id, name')
      .eq('active', true)
      .order('name')
      .then(({ data }) => setClients(data ?? []))
  }, [practice])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    let query = supabase
      .from('anomalies')
      .select('id, client_id, kind, severity, message, status, note, created_at, updated_at, import_id, txn_id, item_id, fingerprint, clients(name), extracted_items(document_id)')
      .order('created_at', { ascending: false })
      .limit(500)
    if (clientId) query = query.eq('client_id', clientId)
    const { data, error } = await query
    if (error) setError(error.message)
    else {
      setRows(
        (((data as unknown) as Array<Omit<Row, 'clients' | 'extracted_items'> & {
          clients: Row['clients'] | Row['clients'][]
          extracted_items: Row['extracted_items'] | Row['extracted_items'][]
        }>) ?? []).map((row) => ({
          ...row,
          clients: one(row.clients),
          extracted_items: one(row.extracted_items),
        }))
      )
    }
    setLoading(false)
  }, [clientId])

  useEffect(() => {
    if (practice) load()
  }, [practice, load])

  async function openInvestigation(row: Row) {
    setSelected(row)
    setAuditRows([])
    const { data } = await supabase
      .from('audit_log')
      .select('id, action, created_at, user_id, details')
      .eq('entity', 'anomaly')
      .eq('entity_id', row.id)
      .order('created_at', { ascending: false })
    setAuditRows((data as AuditRow[]) ?? [])
  }

  async function runFor(cid: string) {
    if (!practice) throw new Error('Not ready yet.')
    const today = new Date().toISOString().slice(0, 10)
    const raw = await fetchAll<any>((from, to) =>
      supabase.from('bank_transactions').select('id, txn_date, description, amount, import_id')
        .eq('client_id', cid).order('txn_date').order('id').range(from, to)
    )
    const imports = await fetchAll<any>((from, to) =>
      supabase.from('bank_imports')
        .select('id, statement_start, statement_end, opening_balance, closing_balance, reconciles, account_label')
        .eq('client_id', cid).order('id').range(from, to)
    )
    const docs = await fetchAll<any>((from, to) =>
      supabase.from('extracted_items')
        .select('id, supplier, document_date, total')
        .eq('client_id', cid).eq('status', 'approved').neq('doc_type', 'bank_statement')
        .not('total', 'is', null).order('id').range(from, to)
    )
    const bad = new Set(imports.filter((item) => item.reconciles === false).map((item) => item.id))
    const num = (value: any) => value === null || value === undefined ? null : Number(value)
    const findings = detectAnomalies({
      txns: raw.filter((transaction) => !bad.has(transaction.import_id)).map((transaction) => ({
        id: transaction.id,
        import_id: transaction.import_id,
        txn_date: transaction.txn_date,
        description: transaction.description ?? '',
        amount: Number(transaction.amount),
      })),
      items: docs.map((document) => ({
        id: document.id,
        supplier: document.supplier,
        document_date: document.document_date,
        total: Number(document.total),
      })),
      imports: imports.map((item) => ({
        id: item.id,
        statement_start: item.statement_start,
        statement_end: item.statement_end,
        opening_balance: num(item.opening_balance),
        closing_balance: num(item.closing_balance),
        reconciles: item.reconciles,
        account_label: item.account_label,
      })),
      today,
    })

    const existing = await fetchAll<any>((from, to) =>
      supabase.from('anomalies').select('id, fingerprint, status')
        .eq('client_id', cid).order('id').range(from, to)
    )
    const known = new Set(existing.map((item) => item.fingerprint))
    const found = new Set(findings.map((item) => item.fingerprint))
    const fresh = findings.filter((item) => !known.has(item.fingerprint)).map((item) => ({
      practice_id: practice.id,
      client_id: cid,
      kind: item.kind,
      severity: item.severity,
      message: item.message,
      fingerprint: item.fingerprint,
      txn_id: item.txn_id ?? null,
      item_id: item.item_id ?? null,
      import_id: item.import_id ?? null,
    }))
    for (const batch of chunk(fresh, 200)) {
      const result = await supabase.from('anomalies').upsert(batch, { onConflict: 'client_id,fingerprint', ignoreDuplicates: true })
      if (result.error) throw new Error(result.error.message)
    }
    const now = new Date().toISOString()
    const reopen = existing.filter((item) => item.status === 'resolved' && found.has(item.fingerprint)).map((item) => item.id)
    const resolve = existing.filter((item) => item.status === 'open' && !found.has(item.fingerprint)).map((item) => item.id)
    for (const ids of chunk(reopen, 100)) {
      const result = await supabase.from('anomalies').update({ status: 'open', updated_at: now }).in('id', ids)
      if (result.error) throw new Error(result.error.message)
    }
    for (const ids of chunk(resolve, 100)) {
      const result = await supabase.from('anomalies').update({ status: 'resolved', updated_at: now }).in('id', ids)
      if (result.error) throw new Error(result.error.message)
    }
    return { added: fresh.length, reopened: reopen.length, resolved: resolve.length, updated: existing.filter((item) => found.has(item.fingerprint)).length }
  }

  async function run(all: boolean) {
    setError('')
    setMessage('')
    setBusy(true)
    try {
      const targets = all ? clients : clients.filter((client) => client.id === clientId)
      let added = 0
      let reopened = 0
      let resolved = 0
      let updated = 0
      for (let i = 0; i < targets.length; i++) {
        setProgress(`Checking ${i + 1} of ${targets.length}...`)
        const result = await runFor(targets[i].id)
        added += result.added
        reopened += result.reopened
        resolved += result.resolved
        updated += result.updated
      }
      setMessage(`Checks complete · ${targets.length} client${targets.length === 1 ? '' : 's'} checked · ${added} new · ${reopened} reopened · ${resolved} resolved · ${updated} updated`)
      await load()
    } catch (caught) {
      setError(`Checks failed: ${caught instanceof Error ? caught.message : 'Please try again.'}`)
    }
    setProgress('')
    setBusy(false)
  }

  async function audit(action: string, id: string, details: object = {}) {
    if (!practice) return
    const { data: auth } = await supabase.auth.getUser()
    await supabase.from('audit_log').insert({
      practice_id: practice.id,
      user_id: auth.user?.id ?? null,
      action,
      entity: 'anomaly',
      entity_id: id,
      details,
    })
  }

  async function changeStatus(row: Row, action: 'dismiss' | 'resolve' | 'reopen', note = '') {
    const { data: auth } = await supabase.auth.getUser()
    const nextStatus = action === 'reopen' ? 'open' : action === 'dismiss' ? 'dismissed' : 'resolved'
    const payload: any = {
      status: nextStatus,
      note: action === 'reopen' ? null : note.trim() || row.note || null,
      decided_by: auth.user?.id ?? null,
      updated_at: new Date().toISOString(),
    }
    const { error } = await supabase.from('anomalies').update(payload).eq('id', row.id)
    if (error) {
      setError(error.message)
      return
    }
    await audit(action, row.id, note.trim() ? { note: note.trim() } : {})
    setDecision(null)
    setDecisionNote('')
    setSelected((current) => current?.id === row.id ? { ...current, ...payload } : current)
    setMessage(action === 'resolve' ? 'Anomaly marked as resolved.' : action === 'dismiss' ? 'Anomaly dismissed.' : 'Anomaly reopened.')
    await load()
  }

  const openCount = rows.filter((row) => row.status === 'open').length
  const highCount = rows.filter((row) => row.status === 'open' && row.severity === 'high').length
  const mediumCount = rows.filter((row) => row.status === 'open' && row.severity === 'medium').length
  const resolvedCount = rows.filter((row) => row.status === 'resolved').length

  const visible = useMemo(() => rows.filter((row) => {
    if (status !== 'all' && row.status !== status) return false
    if (severity !== 'all' && row.severity !== severity) return false
    if (category !== 'all' && KIND[row.kind]?.category !== category) return false
    if (search.trim()) {
      const query = search.trim().toLowerCase()
      const text = `${row.message} ${row.clients?.name ?? ''} ${KIND[row.kind]?.label ?? row.kind}`.toLowerCase()
      if (!text.includes(query)) return false
    }
    return true
  }).sort((a, b) => {
    if (sort === 'client') return (a.clients?.name ?? '').localeCompare(b.clients?.name ?? '')
    if (sort === 'date') return b.created_at.localeCompare(a.created_at)
    return (RANK[a.severity] ?? 9) - (RANK[b.severity] ?? 9)
  }), [rows, status, severity, category, search, sort])

  function linkFor(row: Row) {
    if (row.extracted_items?.document_id) return { href: `/review/${row.extracted_items.document_id}`, label: 'Open document' }
    if (row.import_id) return { href: `/bank/${row.import_id}`, label: 'Open statement' }
    return { href: `/clients/${row.client_id}`, label: 'Open client' }
  }

  if (!practice) return <p className="p-10">Loading...</p>

  return (
    <main className="anomalies-page">
      <section className="anomalies-header">
        <div>
          <p className="anomalies-eyebrow">Exception monitoring</p>
          <h1>Anomalies</h1>
          <p>Identify unusual transactions, missing records and potential bookkeeping inconsistencies.</p>
        </div>
        <div className="anomalies-actions">
          <select value={clientId} onChange={(event) => setClientId(event.target.value)} aria-label="Client for anomaly checks">
            <option value="">All active clients</option>
            {clients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}
          </select>
          <button type="button" className="anomalies-primary" onClick={() => run(!clientId)} disabled={busy || (!clientId && clients.length === 0)}>
            {busy ? <LoaderCircle className="spin" size={16} /> : <RefreshCcw size={16} />}
            {busy ? progress || 'Running checks...' : clientId ? 'Run checks for client' : 'Run checks'}
          </button>
        </div>
      </section>

      {(message || error) && (
        <div className={error ? 'anomalies-alert error' : 'anomalies-alert success'} role="alert">
          {error ? <CircleAlert size={16} /> : <CheckCircle2 size={16} />}
          <span>{error || message}</span>
          <button type="button" onClick={() => { setError(''); setMessage('') }} aria-label="Dismiss"><X size={14} /></button>
        </div>
      )}

      {loading ? (
        <div className="anomalies-loading"><span className="loading-dot" />Loading anomalies...</div>
      ) : (
        <>
          <section className="anomalies-kpis">
            <button type="button" onClick={() => setStatus('open')}><span className="anomaly-kpi-icon"><CircleAlert size={18} /></span><div><p>Open anomalies</p><strong>{openCount}</strong></div></button>
            <button type="button" onClick={() => { setStatus('open'); setSeverity('high') }}><span className="anomaly-kpi-icon high"><AlertTriangle size={18} /></span><div><p>High priority</p><strong>{highCount}</strong></div></button>
            <button type="button" onClick={() => { setStatus('open'); setSeverity('medium') }}><span className="anomaly-kpi-icon medium"><ClipboardCheck size={18} /></span><div><p>Medium priority</p><strong>{mediumCount}</strong></div></button>
            <button type="button" onClick={() => setStatus('resolved')}><span className="anomaly-kpi-icon resolved"><CheckCircle2 size={18} /></span><div><p>Resolved</p><strong>{resolvedCount}</strong></div></button>
          </section>

          <section className="anomalies-panel">
            <div className="anomalies-toolbar">
              <label className="anomalies-search"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search findings or clients" />{search && <button type="button" onClick={() => setSearch('')}><X size={14} /></button>}</label>
              <select value={status} onChange={(event) => setStatus(event.target.value)} aria-label="Status"><option value="all">All statuses</option><option value="open">Open</option><option value="dismissed">Dismissed</option><option value="resolved">Resolved</option></select>
              <select value={severity} onChange={(event) => setSeverity(event.target.value)} aria-label="Severity"><option value="all">All severities</option><option value="high">High</option><option value="medium">Medium</option><option value="info">Info</option></select>
              <select value={category} onChange={(event) => setCategory(event.target.value)} aria-label="Category"><option value="all">All categories</option>{Array.from(new Set(Object.values(KIND).map((item) => item.category))).map((item) => <option key={item} value={item}>{item}</option>)}</select>
              <select value={sort} onChange={(event) => setSort(event.target.value)} aria-label="Sort"><option value="severity">Sort: Severity</option><option value="date">Sort: Detected date</option><option value="client">Sort: Client</option></select>
              {(search || status !== 'open' || severity !== 'all' || category !== 'all') && (
                <button type="button" className="anomalies-reset" onClick={() => { setSearch(''); setStatus('open'); setSeverity('all'); setCategory('all'); setSort('severity') }}>Reset</button>
              )}
              <span className="anomalies-count">{visible.length} finding{visible.length === 1 ? '' : 's'}</span>
            </div>

            <div className="anomalies-table-wrap">
              <table>
                <thead><tr><th>Severity</th><th>Finding</th><th>Client</th><th>Category</th><th>Detected</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {visible.length === 0 ? (
                    <tr><td colSpan={7}><div className="anomalies-empty"><span><Sparkles size={20} /></span><strong>{rows.length === 0 ? 'No anomalies detected' : 'No findings match these filters'}</strong><p>{rows.length === 0 ? 'Run checks to inspect current bank and document records.' : 'Clear or change the active filters to see more findings.'}</p></div></td></tr>
                  ) : visible.map((row) => {
                    const link = linkFor(row)
                    return (
                      <tr key={row.id}>
                        <td><span className={`severity-badge ${row.severity}`}><i />{row.severity}</span></td>
                        <td><button type="button" className="finding-button" onClick={() => openInvestigation(row)}><strong>{KIND[row.kind]?.label ?? row.kind}</strong><span>{row.message}</span></button></td>
                        <td><Link href={`/clients/${row.client_id}`} className="anomaly-client">{row.clients?.name || 'Unassigned'}</Link></td>
                        <td><span className="anomaly-category">{KIND[row.kind]?.category ?? 'Inconsistent records'}</span></td>
                        <td><time>{new Date(row.created_at).toLocaleDateString()}</time></td>
                        <td><span className={`anomaly-status ${row.status}`}>{row.status}</span></td>
                        <td className="anomaly-row-actions">
                          <Link href={link.href} title={link.label}><ExternalLink size={15} /></Link>
                          <button type="button" onClick={() => openInvestigation(row)} aria-label="Investigate finding"><ChevronRight size={16} /></button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <p className="anomaly-disclaimer">Anomalies are potential issues identified through automated checks. They are prompts for investigation, not definitive accounting conclusions. Review the underlying records before taking action.</p>
        </>
      )}

      {selected && (
        <div className="anomaly-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelected(null) }}>
          <aside className="anomaly-detail" role="dialog" aria-modal="true">
            <header><div><p>Finding investigation</p><h2>{KIND[selected.kind]?.label ?? selected.kind}</h2></div><button type="button" onClick={() => setSelected(null)}><X size={17} /></button></header>
            <div className="anomaly-detail-body">
              <section className="finding-overview"><div><span>Severity</span><strong className={`finding-severity ${selected.severity}`}>{selected.severity}</strong></div><div><span>Status</span><strong className={`finding-status ${selected.status}`}>{selected.status}</strong></div><div><span>Detected</span><strong>{new Date(selected.created_at).toLocaleDateString()}</strong></div></section>
              <section><h3>Why was this flagged?</h3><p className="finding-explanation">{selected.message}</p></section>
              <section><h3>Related records</h3><div className="related-records">
                <div><span>Client</span><Link href={`/clients/${selected.client_id}`}>{selected.clients?.name || 'Open client'}</Link></div>
                {selected.extracted_items?.document_id && <div><span>Document</span><Link href={`/review/${selected.extracted_items.document_id}`}>Open extracted document</Link></div>}
                {selected.import_id && <div><span>Bank statement</span><Link href={`/bank/${selected.import_id}`}>Open bank import</Link></div>}
                {selected.txn_id && <div><span>Transaction</span><span>Transaction reference: {selected.txn_id}</span></div>}
              </div></section>
              {selected.note && <section><h3>Dismissal explanation</h3><p className="finding-note">{selected.note}</p></section>}
              <section><h3>Activity history</h3><div className="anomaly-history">
                <div className="history-event"><span /><div><strong>Detected</strong><time>{new Date(selected.created_at).toLocaleString()}</time></div></div>
                {auditRows.map((audit) => <div className="history-event" key={audit.id}><span /><div><strong>{audit.action.replace('_', ' ')}</strong>{audit.details?.note && <p>{audit.details.note}</p>}<time>{new Date(audit.created_at).toLocaleString()}</time></div></div>)}
              </div></section>
            </div>
            <footer>
              {selected.status === 'open' ? (
                <>
                  <button type="button" className="anomaly-secondary" onClick={() => { setDecision({ row: selected, action: 'dismiss' }); setDecisionNote(selected.note ?? '') }}>Dismiss</button>
                  <button type="button" className="anomaly-primary" onClick={() => { setDecision({ row: selected, action: 'resolve' }); setDecisionNote(selected.note ?? '') }}><CheckCircle2 size={15} />Resolve</button>
                </>
              ) : (
                <button type="button" className="anomaly-primary" onClick={() => changeStatus(selected, 'reopen')}>Reopen</button>
              )}
            </footer>
          </aside>
        </div>
      )}

      {decision && (
        <div className="anomaly-modal-backdrop decision-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setDecision(null) }}>
          <section className="decision-modal" role="dialog" aria-modal="true">
            <header><div><p>Update finding</p><h2>{decision.action === 'dismiss' ? 'Dismiss anomaly' : 'Resolve anomaly'}</h2></div><button type="button" onClick={() => setDecision(null)}><X size={17} /></button></header>
            <div className="decision-body">
              <p>{decision.action === 'dismiss' ? 'Explain why this finding is acceptable, if helpful.' : 'Confirm that the underlying issue has been investigated and resolved.'}</p>
              {decision.action === 'dismiss' && <label><span>Investigation note</span><textarea rows={4} value={decisionNote} onChange={(event) => setDecisionNote(event.target.value)} placeholder="Optional explanation" /></label>}
            </div>
            <footer><button type="button" className="anomaly-secondary" onClick={() => setDecision(null)}>Cancel</button><button type="button" className="anomaly-primary" onClick={() => changeStatus(decision.row, decision.action, decisionNote)}>{decision.action === 'dismiss' ? 'Dismiss finding' : 'Mark resolved'}</button></footer>
          </section>
        </div>
      )}
    </main>
  )
}

'use client'
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  ArrowDownUp,
  ArrowUpRight,
  CalendarDays,
  CheckCircle2,
  CircleAlert,
  Clipboard,
  Clock3,
  Copy,
  ExternalLink,
  FileCheck2,
  FileText,
  Link2,
  LoaderCircle,
  LockKeyhole,
  MoreHorizontal,
  Plus,
  Search,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'
import { canManage } from '@/lib/roles'
import FilterMenu from '@/components/FilterMenu'

type ClientRow = { id: string; name: string; email: string | null; active: boolean }
type ChecklistItem = { id: string; label: string; status: string }
type PeriodRow = {
  id: string
  client_id: string
  start_date: string
  end_date: string
  status: string
  checklist_items: ChecklistItem[]
}
type LinkRow = {
  id: string
  client_id: string
  period_id: string | null
  token: string
  created_at: string
  expires_at: string
  revoked: boolean
}
type DocumentRow = {
  id: string
  client_id: string
  period_id: string | null
  checklist_item_id: string | null
  original_name: string
  uploaded_at: string
  mime_type: string | null
  checklist_items: { label: string } | { label: string }[] | null
}
type LinkStatus = 'active' | 'expiring' | 'expired' | 'revoked'
type LinkView = {
  link: LinkRow
  client: ClientRow | null
  period: PeriodRow | null
  periods: PeriodRow[]
  documents: DocumentRow[]
  outstanding: number
  notApplicable: number
  received: number
  status: LinkStatus
}

const PAGE_SIZE = 8
const STATUS_OPTIONS = [
  { value: 'all', label: 'All statuses' },
  { value: 'active', label: 'Active' },
  { value: 'expiring', label: 'Expiring soon' },
  { value: 'expired', label: 'Expired' },
  { value: 'revoked', label: 'Revoked' },
]
const SORT_OPTIONS = [
  { value: 'created_desc', label: 'Newest created' },
  { value: 'created_asc', label: 'Oldest created' },
  { value: 'expires_asc', label: 'Soonest to expire' },
  { value: 'expires_desc', label: 'Latest expiration' },
]
const one = <T,>(value: T | T[] | null | undefined): T | null =>
  Array.isArray(value) ? value[0] ?? null : value ?? null
const dateLabel = (value: string | null | undefined) =>
  value
    ? new Date(`${value.slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : 'Not available'
const dateTimeLabel = (value: string) =>
  new Date(value).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
async function fetchAll<R>(
  make: (from: number, to: number) => PromiseLike<{ data: R[] | null; error: { message: string } | null }>
): Promise<R[]> {
  const rows: R[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error: queryError } = await make(from, from + 999)
    if (queryError) throw new Error(queryError.message)
    rows.push(...(data ?? []))
    if (!data || data.length < 1000) return rows
  }
}
const periodLabel = (period: Pick<PeriodRow, 'start_date' | 'end_date'>) =>
  `${dateLabel(period.start_date)} – ${dateLabel(period.end_date)}`
const linkStatus = (link: LinkRow, now: number): LinkStatus => {
  if (link.revoked) return 'revoked'
  const expires = new Date(link.expires_at).getTime()
  if (expires <= now) return 'expired'
  if (expires - now <= 7 * 24 * 60 * 60 * 1000) return 'expiring'
  return 'active'
}

function statusLabel(status: LinkStatus) {
  if (status === 'expiring') return 'Expiring soon'
  return status[0].toUpperCase() + status.slice(1)
}

export default function LinksPage() {
  const practice = usePractice()
  const [clients, setClients] = useState<ClientRow[]>([])
  const [periods, setPeriods] = useState<PeriodRow[]>([])
  const [links, setLinks] = useState<LinkRow[]>([])
  const [documents, setDocuments] = useState<DocumentRow[]>([])
  const [origin, setOrigin] = useState('')
  const [now, setNow] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [periodFilter, setPeriodFilter] = useState('all')
  const [sort, setSort] = useState('created_desc')
  const [activityFilter, setActivityFilter] = useState<'all' | 'received' | 'outstanding'>('all')
  const [page, setPage] = useState(0)
  const [createOpen, setCreateOpen] = useState(false)
  const [selectedClientId, setSelectedClientId] = useState('')
  const [selectedPeriodId, setSelectedPeriodId] = useState('')
  const [createdLink, setCreatedLink] = useState<LinkRow | null>(null)
  const [detailId, setDetailId] = useState<string | null>(null)
  const [copyFeedback, setCopyFeedback] = useState(false)

  useEffect(() => {
    const timer = window.setTimeout(() => setOrigin(window.location.origin), 0)
    return () => window.clearTimeout(timer)
  }, [])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  const load = useCallback(async () => {
    if (!practice) return
    setLoading(true)
    setLoadFailed(false)
    setError('')
    try {
      const loadedClients = await fetchAll<ClientRow>((from, to) => supabase
        .from('clients')
        .select('id, name, email, active')
        .eq('practice_id', practice.id)
        .order('name')
        .range(from, to))

      const [loadedLinks, loadedPeriods, loadedDocuments] = await Promise.all([
        fetchAll<LinkRow>((from, to) => supabase
          .from('upload_links')
          .select('id, client_id, period_id, token, created_at, expires_at, revoked')
          .eq('practice_id', practice.id)
          .order('created_at', { ascending: false })
          .range(from, to)),
        fetchAll<PeriodRow>((from, to) => supabase
          .from('periods')
          .select('id, client_id, start_date, end_date, status, checklist_items(id, label, status)')
          .eq('practice_id', practice.id)
          .order('start_date', { ascending: false })
          .range(from, to)),
        fetchAll<DocumentRow>((from, to) => supabase
          .from('documents')
          .select('id, client_id, period_id, checklist_item_id, original_name, uploaded_at, mime_type, checklist_items(label)')
          .eq('practice_id', practice.id)
          .eq('source', 'upload_link')
          .order('uploaded_at', { ascending: false })
          .range(from, to)),
      ])

      setClients(loadedClients)
      setLinks(loadedLinks)
      setPeriods(loadedPeriods as unknown as PeriodRow[])
      setNow(Date.now())
      setDocuments(
        (loadedDocuments as unknown as DocumentRow[]).map((document) => ({
          ...document,
          checklist_items: one(document.checklist_items),
        }))
      )
    } catch (loadError) {
      const detail = loadError instanceof Error ? loadError.message : 'Could not load upload links.'
      const missingPeriodField = detail.includes('period_id') && detail.includes('upload_links')
      setLoadFailed(true)
      setError(missingPeriodField
        ? 'The upload-link period migration has not been applied. Apply supabase/migrations/20261217210000_upload_link_reporting_period.sql before managing links.'
        : detail)
    } finally {
      setLoading(false)
    }
  }, [practice])

  useEffect(() => {
    if (!practice) return
    const timer = window.setTimeout(() => { void load() }, 0)
    return () => window.clearTimeout(timer)
  }, [practice, load])

  const activeClients = useMemo(() => clients.filter((client) => client.active), [clients])
  const clientById = useMemo(() => new Map(clients.map((client) => [client.id, client])), [clients])
  const periodById = useMemo(() => new Map(periods.map((period) => [period.id, period])), [periods])
  const rows = useMemo<LinkView[]>(() => links.map((link) => {
    const period = link.period_id ? periodById.get(link.period_id) ?? null : null
    const linkedPeriods = period
      ? [period]
      : periods.filter((entry) => entry.client_id === link.client_id && entry.status === 'open')
    const periodIds = new Set(linkedPeriods.map((entry) => entry.id))
    const linkDocuments = documents.filter((document) =>
      document.client_id === link.client_id &&
      document.period_id !== null &&
      periodIds.has(document.period_id) &&
      document.uploaded_at >= link.created_at
    )
    const checklistItems = linkedPeriods.flatMap((entry) => entry.checklist_items ?? [])
    return {
      link,
      client: clientById.get(link.client_id) ?? null,
      period,
      periods: linkedPeriods,
      documents: linkDocuments,
      outstanding: checklistItems.filter((item) => item.status === 'pending').length,
      notApplicable: checklistItems.filter((item) => item.status === 'not_applicable').length,
      received: linkDocuments.length,
      status: linkStatus(link, now),
    }
  }), [clientById, documents, links, now, periodById, periods])

  const totals = useMemo(() => {
    const active = rows.filter((row) => row.status === 'active' || row.status === 'expiring')
    const requested = new Set<string>()
    for (const row of active) {
      for (const period of row.periods) {
        for (const item of period.checklist_items ?? []) {
          if (item.status === 'pending') requested.add(`${row.link.client_id}:${item.id}`)
        }
      }
    }
    return {
      active: active.length,
      documents: documents.length,
      expiring: rows.filter((row) => row.status === 'expiring').length,
      outstanding: requested.size,
    }
  }, [documents.length, rows])

  const periodOptions = useMemo(() => {
    const unique = new Map<string, string>()
    for (const row of rows) {
      if (row.period) unique.set(row.period.id, `${row.client?.name ?? 'Client'} · ${periodLabel(row.period)}`)
    }
    return [
      { value: 'all', label: 'All periods' },
      ...[...unique].map(([value, label]) => ({ value, label })),
    ]
  }, [rows])

  const filteredRows = useMemo(() => {
    const query = search.trim().toLowerCase()
    return rows.filter((row) => {
      if (query && !(row.client?.name ?? '').toLowerCase().includes(query)) return false
      if (statusFilter === 'active' && row.status !== 'active' && row.status !== 'expiring') return false
      if (statusFilter !== 'all' && statusFilter !== 'active' && row.status !== statusFilter) return false
      if (periodFilter !== 'all' && row.link.period_id !== periodFilter) return false
      if (activityFilter === 'received' && row.received === 0) return false
      if (activityFilter === 'outstanding' && row.outstanding === 0) return false
      return true
    }).sort((a, b) => {
      if (sort === 'created_asc') return a.link.created_at.localeCompare(b.link.created_at)
      if (sort === 'expires_asc') return a.link.expires_at.localeCompare(b.link.expires_at)
      if (sort === 'expires_desc') return b.link.expires_at.localeCompare(a.link.expires_at)
      return b.link.created_at.localeCompare(a.link.created_at)
    })
  }, [activityFilter, periodFilter, rows, search, sort, statusFilter])

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE))
  const pageRows = filteredRows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
  const selectedRow = rows.find((row) => row.link.id === detailId) ?? null
  const selectedClient = activeClients.find((client) => client.id === selectedClientId) ?? null
  const availablePeriods = periods.filter((period) => period.client_id === selectedClientId && period.status === 'open')
  const selectedPeriod = availablePeriods.find((period) => period.id === selectedPeriodId) ?? null
  function setFilters(patch: { status?: string; period?: string; activity?: 'all' | 'received' | 'outstanding' }) {
    if (patch.status !== undefined) setStatusFilter(patch.status)
    if (patch.period !== undefined) setPeriodFilter(patch.period)
    if (patch.activity !== undefined) setActivityFilter(patch.activity)
    setPage(0)
  }

  function openCreate() {
    setError('')
    setMessage('')
    setCopyFeedback(false)
    setCreatedLink(null)
    setSelectedClientId('')
    setSelectedPeriodId('')
    setCreateOpen(true)
  }

  async function audit(action: string, link: LinkRow, details: object) {
    if (!practice) throw new Error('Practice is unavailable.')
    const { data: user } = await supabase.auth.getUser()
    const { error: auditError } = await supabase.from('audit_log').insert({
      practice_id: practice.id,
      user_id: user.user?.id ?? null,
      action,
      entity: 'upload_link',
      entity_id: link.id,
      details: { client_id: link.client_id, period_id: link.period_id, ...details },
    })
    if (auditError) throw new Error(auditError.message)
  }

  async function createLink() {
    if (!practice || !selectedClient || !selectedPeriod || saving) return
    const existing = rows.find((row) =>
      row.link.client_id === selectedClient.id && (row.status === 'active' || row.status === 'expiring')
    )
    if (existing && !window.confirm('Creating a replacement will immediately revoke the client’s current upload link. Continue?')) return

    setSaving(true)
    setError('')
    setMessage('')
    try {
      const expiresAt = new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString()
      const { data: inserted, error: insertError } = await supabase
        .from('upload_links')
        .insert({
          practice_id: practice.id,
          client_id: selectedClient.id,
          period_id: selectedPeriod.id,
          expires_at: expiresAt,
        })
        .select('id, client_id, period_id, token, created_at, expires_at, revoked')
        .single()
      if (insertError || !inserted) throw new Error(insertError?.message ?? 'Could not create the upload link.')
      const newLink = inserted as LinkRow

      const oldLinks = rows.filter((row) =>
        row.link.client_id === selectedClient.id &&
        row.link.id !== newLink.id &&
        !row.link.revoked
      )
      if (oldLinks.length) {
        const { error: revokeError } = await supabase
          .from('upload_links')
          .update({ revoked: true })
          .eq('practice_id', practice.id)
          .in('id', oldLinks.map((row) => row.link.id))
        if (revokeError) {
          const rollback = await supabase.from('upload_links').update({ revoked: true }).eq('id', newLink.id)
          if (rollback.error) {
            throw new Error(`Could not revoke the previous link (${revokeError.message}) or disable the new link (${rollback.error.message}).`)
          }
          throw new Error(`The previous link could not be revoked, so the new link was disabled: ${revokeError.message}`)
        }
      }

      setCreatedLink(newLink)
      setMessage('Upload link created. It expires in 30 days.')
      const auditFailures: string[] = []
      try {
        await audit(existing ? 'upload_link_regenerated' : 'upload_link_created', newLink, {
          replaced_link_id: existing?.link.id ?? null,
        })
      } catch (auditError) {
        auditFailures.push(auditError instanceof Error ? auditError.message : 'Unknown error.')
      }
      if (existing) {
        try {
          await audit('upload_link_revoked', existing.link, { replaced_by: newLink.id })
        } catch (auditError) {
          auditFailures.push(auditError instanceof Error ? auditError.message : 'Unknown error.')
        }
      }
      const auditWarning = auditFailures.length
        ? `The link was created, but audit logging failed: ${auditFailures.join(' ')}`
        : ''
      await load()
      if (auditWarning) setError((current) => current ? `${auditWarning} ${current}` : auditWarning)
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : 'Could not create the upload link.')
    } finally {
      setSaving(false)
    }
  }

  async function copyLink(link: LinkRow) {
    setError('')
    setCopyFeedback(false)
    try {
      await navigator.clipboard.writeText(`${origin}/u/${link.token}`)
      setCopyFeedback(true)
      setMessage('Secure upload link copied.')
    } catch {
      setError('Could not copy the link. Check your browser clipboard permissions and try again.')
    }
  }

  async function revokeLink(row: LinkView) {
    if (!practice) return
    if (!window.confirm(`Revoke the upload link for ${row.client?.name ?? 'this client'}? They will no longer be able to use it.`)) return
    setError('')
    setMessage('')
    const { error: revokeError } = await supabase
      .from('upload_links')
      .update({ revoked: true })
      .eq('id', row.link.id)
      .eq('practice_id', practice.id)
    if (revokeError) {
      setError(revokeError.message)
      return
    }
    let auditWarning = ''
    try {
      await audit('upload_link_revoked', row.link, {})
      setMessage('Upload link revoked.')
    } catch (auditError) {
      auditWarning = `The link was revoked, but its audit record could not be saved: ${auditError instanceof Error ? auditError.message : 'Unknown error.'}`
    }
    await load()
    if (auditWarning) setError((current) => current ? `${auditWarning} ${current}` : auditWarning)
  }

  if (!practice) return <main className="upload-links-page"><div className="upload-links-loading">Loading workspace…</div></main>
  if (!canManage(practice.role)) {
    return (
      <main className="upload-links-page">
        <section className="upload-links-empty">
          <LockKeyhole size={24} />
          <h1>Upload links are restricted</h1>
          <p>Ask a practice owner or manager to create and manage client upload links.</p>
        </section>
      </main>
    )
  }

  return (
    <main className="upload-links-page">
      <header className="upload-links-header">
        <div>
          <p className="upload-links-eyebrow">CLIENT DOCUMENT COLLECTION</p>
          <h1>Upload Links</h1>
          <p>Create and manage secure document upload links for your clients.</p>
          <div className="upload-links-secure-note"><ShieldCheck size={15} /> Clients can submit documents securely without accessing your bookkeeping workspace.</div>
        </div>
        <button type="button" className="upload-links-primary" onClick={openCreate}><Plus size={16} />Create upload link</button>
      </header>

      {(message || error) && (
        <div className={`upload-links-notice ${error ? 'error' : 'success'}`} role={error ? 'alert' : 'status'}>
          {error ? <CircleAlert size={16} /> : <CheckCircle2 size={16} />}
          <span>{error || message}</span>
          <button type="button" onClick={() => { setMessage(''); setError('') }} aria-label="Dismiss message"><X size={15} /></button>
        </div>
      )}

      <section className="upload-links-summary" aria-label="Upload link overview">
        <button type="button" className="upload-links-stat" onClick={() => setFilters({ status: 'active', activity: 'all' })}>
          <span className="upload-links-stat-icon purple"><Link2 size={17} /></span>
          <span className="upload-links-stat-label">Active links</span>
          <strong>{loading ? '—' : totals.active.toLocaleString()}</strong>
          <small>Available for clients to use</small>
        </button>
        <button type="button" className="upload-links-stat" onClick={() => setFilters({ status: 'all', activity: 'received' })}>
          <span className="upload-links-stat-icon green"><FileCheck2 size={17} /></span>
          <span className="upload-links-stat-label">Documents received</span>
          <strong>{loading ? '—' : totals.documents.toLocaleString()}</strong>
          <small>Submitted through upload links</small>
        </button>
        <button type="button" className="upload-links-stat" onClick={() => setFilters({ status: 'expiring', activity: 'all' })}>
          <span className="upload-links-stat-icon amber"><Clock3 size={17} /></span>
          <span className="upload-links-stat-label">Expiring soon</span>
          <strong>{loading ? '—' : totals.expiring.toLocaleString()}</strong>
          <small>Expires within the next 7 days</small>
        </button>
        <button type="button" className="upload-links-stat" onClick={() => setFilters({ activity: 'outstanding', status: 'active' })}>
          <span className="upload-links-stat-icon lavender"><Clipboard size={17} /></span>
          <span className="upload-links-stat-label">Outstanding requests</span>
          <strong>{loading ? '—' : totals.outstanding.toLocaleString()}</strong>
          <small>Checklist items linked to active links</small>
        </button>
      </section>

      <section className="upload-links-workspace">
        <header className="upload-links-workspace-heading">
          <div><h2>Client links</h2><p>Track document collection and keep access under control.</p></div>
          <span>{filteredRows.length.toLocaleString()} link{filteredRows.length === 1 ? '' : 's'}</span>
        </header>
        <div className="upload-links-toolbar">
          <label className="upload-links-search"><Search size={15} /><input value={search} onChange={(event) => { setSearch(event.target.value); setPage(0) }} placeholder="Search clients" aria-label="Search clients" /></label>
          <FilterMenu id="upload-links-status" label="Status" value={statusFilter} options={STATUS_OPTIONS} onChange={(value) => setFilters({ status: value })} />
          <FilterMenu id="upload-links-period" label="Reporting period" value={periodFilter} options={periodOptions} onChange={(value) => setFilters({ period: value })} />
          <FilterMenu id="upload-links-sort" label="Sort links" value={sort} options={SORT_OPTIONS} onChange={setSort} />
          <button type="button" className="upload-links-sort-button" onClick={() => setSort((current) => current === 'created_desc' ? 'created_asc' : 'created_desc')} aria-label="Toggle creation date sort"><ArrowDownUp size={15} /></button>
        </div>

        {loading ? (
          <div className="upload-links-loading"><LoaderCircle size={18} className="upload-links-spin" />Loading upload links…</div>
        ) : loadFailed ? (
          <div className="upload-links-empty compact"><CircleAlert size={20} /><h3>Upload links could not be loaded</h3><p>Resolve the error above, then try again.</p><button type="button" className="upload-links-secondary" onClick={() => void load()}>Try again</button></div>
        ) : rows.length === 0 ? (
          <div className="upload-links-empty">
            <span><Link2 size={22} /></span>
            <h3>No upload links yet</h3>
            <p>Create a secure link for a client to send their checklist documents.</p>
            <button type="button" className="upload-links-primary" onClick={openCreate}><Plus size={16} />Create upload link</button>
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="upload-links-empty compact"><Search size={20} /><h3>No links match these filters</h3><p>Try clearing the search or changing the filters.</p></div>
        ) : (
          <>
            <div className="upload-links-table-wrap">
              <table className="upload-links-table">
                <thead><tr><th>Client</th><th>Reporting period</th><th>Created</th><th>Expires</th><th>Documents</th><th>Outstanding</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {pageRows.map((row) => (
                    <tr key={row.link.id}>
                      <td data-label="Client"><span className="upload-links-client-cell"><span className="upload-links-client-avatar"><Users size={15} /></span><span><strong>{row.client?.name ?? 'Unknown client'}</strong><small>{row.client?.email || 'No email on file'}</small></span></span></td>
                      <td data-label="Reporting period">{row.period ? periodLabel(row.period) : 'All open periods'}</td>
                      <td data-label="Created">{dateTimeLabel(row.link.created_at)}</td>
                      <td data-label="Expires">{dateTimeLabel(row.link.expires_at)}</td>
                      <td data-label="Documents"><span className="upload-links-count">{row.received}</span> received</td>
                      <td data-label="Outstanding"><span className={row.outstanding ? 'upload-links-outstanding' : 'upload-links-zero'}>{row.outstanding}</span></td>
                      <td data-label="Status"><span className={`upload-links-status ${row.status}`}><i />{statusLabel(row.status)}</span></td>
                      <td data-label="Actions">
                        <details className="upload-links-actions">
                          <summary aria-label={`Actions for ${row.client?.name ?? 'client'}`}><MoreHorizontal size={17} /></summary>
                          <div className="upload-links-action-menu">
                            <button type="button" onClick={() => { setCopyFeedback(false); setDetailId(row.link.id) }}>View details</button>
                            <button type="button" disabled={row.status === 'expired' || row.status === 'revoked'} onClick={() => void copyLink(row.link)}><Copy size={14} />Copy link</button>
                            <a href={`${origin}/u/${row.link.token}`} target="_blank" rel="noreferrer" aria-disabled={row.status === 'expired' || row.status === 'revoked'} onClick={(event) => { if (row.status === 'expired' || row.status === 'revoked') event.preventDefault() }}>Open link<ExternalLink size={14} /></a>
                            <button type="button" onClick={() => { setError(''); setMessage(''); setCopyFeedback(false); setSelectedClientId(row.link.client_id); setSelectedPeriodId(row.link.period_id ?? ''); setCreatedLink(null); setCreateOpen(true) }}>Regenerate</button>
                            <button type="button" className="danger" disabled={row.status === 'revoked'} onClick={() => void revokeLink(row)}>Revoke link</button>
                          </div>
                        </details>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <footer className="upload-links-pagination">
              <span>Showing {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, filteredRows.length)} of {filteredRows.length}</span>
              <div><button type="button" disabled={page === 0} onClick={() => setPage((value) => Math.max(0, value - 1))}>Previous</button><span>Page {page + 1} of {totalPages}</span><button type="button" disabled={page >= totalPages - 1} onClick={() => setPage((value) => Math.min(totalPages - 1, value + 1))}>Next</button></div>
            </footer>
          </>
        )}
      </section>

      {createOpen && (
        <div className="upload-links-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setCreateOpen(false) }}>
          <section className="upload-links-modal" role="dialog" aria-modal="true" aria-labelledby="upload-links-create-title">
            <header><div><span className="upload-links-modal-icon"><Link2 size={17} /></span><div><h2 id="upload-links-create-title">{createdLink ? 'Your upload link is ready' : 'Create upload link'}</h2><p>Choose the client and reporting period for this request.</p></div></div><button type="button" onClick={() => setCreateOpen(false)} aria-label="Close dialog"><X size={17} /></button></header>
            {error && <p className="upload-links-dialog-error" role="alert"><CircleAlert size={14} />{error}</p>}
            {copyFeedback && <p className="upload-links-dialog-success" role="status"><CheckCircle2 size={14} />Secure link copied to clipboard.</p>}
            {createdLink ? (
              <div className="upload-links-created">
                <div className="upload-links-created-success"><CheckCircle2 size={19} /><span><strong>Link created successfully</strong><small>Expires {dateTimeLabel(createdLink.expires_at)}</small></span></div>
                <label>Secure client link<div className="upload-links-url"><span>{origin}/u/{createdLink.token}</span><button type="button" onClick={() => void copyLink(createdLink)}><Copy size={14} />Copy</button></div></label>
                <a className="upload-links-primary" href={`${origin}/u/${createdLink.token}`} target="_blank" rel="noreferrer">Open client upload page<ArrowUpRight size={15} /></a>
                <p>Share this link with your client. It gives access only to the selected client’s reporting period.</p>
              </div>
            ) : (
              <>
                <div className="upload-links-modal-body">
                  <label className="upload-links-field">Client
                    <select value={selectedClientId} onChange={(event) => { setSelectedClientId(event.target.value); setSelectedPeriodId('') }}>
                      <option value="">Select a client</option>
                      {activeClients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}
                    </select>
                  </label>
                  <label className="upload-links-field">Reporting period
                    <select value={selectedPeriodId} onChange={(event) => setSelectedPeriodId(event.target.value)} disabled={!selectedClientId}>
                      <option value="">Select an open period</option>
                      {availablePeriods.map((period) => <option key={period.id} value={period.id}>{periodLabel(period)}</option>)}
                    </select>
                  </label>
                  {selectedClientId && availablePeriods.length === 0 && <p className="upload-links-inline-note">This client has no open reporting periods. Create a checklist period first.</p>}
                  {selectedPeriod && (
                    <div className="upload-links-requirements">
                      <div><span><CalendarDays size={15} /></span><strong>{periodLabel(selectedPeriod)}</strong></div>
                      {selectedPeriod.checklist_items.length ? (
                        <ul>
                          {selectedPeriod.checklist_items.map((item) => <li key={item.id}><span>{item.label}</span><small className={item.status}>{item.status === 'not_applicable' ? 'Not applicable' : item.status === 'received' ? 'Received' : 'Outstanding'}</small></li>)}
                        </ul>
                      ) : <p>No checklist items are associated with this period. The client can still send an additional document.</p>}
                    </div>
                  )}
                  <div className="upload-links-expiry-note"><ShieldCheck size={16} /><p>This link lets your client securely upload requested bookkeeping documents without signing into your workspace. Links expire after 30 days.</p></div>
                </div>
                <footer><button type="button" className="upload-links-cancel" onClick={() => setCreateOpen(false)}>Cancel</button><button type="button" className="upload-links-primary" onClick={() => void createLink()} disabled={!selectedClient || !selectedPeriod || saving}>{saving ? <LoaderCircle size={15} className="upload-links-spin" /> : <Plus size={15} />}{saving ? 'Creating link…' : 'Generate secure link'}</button></footer>
              </>
            )}
          </section>
        </div>
      )}

      {selectedRow && (
        <div className="upload-links-drawer-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setDetailId(null) }}>
          <aside className="upload-links-drawer" role="dialog" aria-modal="true" aria-labelledby="upload-links-detail-title">
            <header><div><p>UPLOAD LINK DETAILS</p><h2 id="upload-links-detail-title">{selectedRow.client?.name ?? 'Client'}</h2></div><button type="button" onClick={() => setDetailId(null)} aria-label="Close details"><X size={18} /></button></header>
            {error && <p className="upload-links-dialog-error" role="alert"><CircleAlert size={14} />{error}</p>}
            {copyFeedback && <p className="upload-links-dialog-success" role="status"><CheckCircle2 size={14} />Secure link copied to clipboard.</p>}
            <div className="upload-links-drawer-body">
              <section className="upload-links-detail-card"><h3>Client and period</h3><dl><div><dt>Client</dt><dd>{selectedRow.client?.name ?? 'Unknown client'}</dd></div><div><dt>Email</dt><dd>{selectedRow.client?.email || 'Not provided'}</dd></div><div><dt>Reporting period</dt><dd>{selectedRow.period ? periodLabel(selectedRow.period) : 'All open periods'}</dd></div></dl></section>
              <section className="upload-links-detail-card"><h3>Link information</h3><dl><div><dt>Created</dt><dd>{dateTimeLabel(selectedRow.link.created_at)}</dd></div><div><dt>Expires</dt><dd>{dateTimeLabel(selectedRow.link.expires_at)}</dd></div><div><dt>Status</dt><dd><span className={`upload-links-status ${selectedRow.status}`}><i />{statusLabel(selectedRow.status)}</span></dd></div></dl><label className="upload-links-detail-url">Secure URL<div><span>{origin}/u/{selectedRow.link.token}</span><button type="button" onClick={() => void copyLink(selectedRow.link)} aria-label="Copy secure link"><Copy size={14} /></button></div></label></section>
              <section className="upload-links-detail-card"><h3>Collection progress</h3><div className="upload-links-progress-stats"><div><strong>{selectedRow.periods.flatMap((period) => period.checklist_items).filter((item) => item.status !== 'not_applicable').length}</strong><span>Requested</span></div><div><strong>{selectedRow.received}</strong><span>Received</span></div><div><strong>{selectedRow.outstanding}</strong><span>Outstanding</span></div><div><strong>{selectedRow.notApplicable}</strong><span>Not applicable</span></div></div></section>
              <section className="upload-links-detail-card"><h3>Recent uploads</h3>{selectedRow.documents.length ? <div className="upload-links-activity">{selectedRow.documents.slice(0, 8).map((document) => (<Link key={document.id} href="/documents" className="upload-links-activity-row"><span><FileText size={15} /></span><div><strong>{document.original_name}</strong><small>{one(document.checklist_items)?.label ?? 'Additional document'} · {dateTimeLabel(document.uploaded_at)} · {(document.mime_type ?? 'File').replace('image/', '').replace('application/', '').toUpperCase()}</small></div><ArrowUpRight size={14} /></Link>))}</div> : <p className="upload-links-no-activity">No documents have been received through this period link yet.</p>}</section>
            </div>
            <footer><button type="button" className="upload-links-secondary" disabled={selectedRow.status === 'expired' || selectedRow.status === 'revoked'} onClick={() => void copyLink(selectedRow.link)}><Copy size={15} />Copy link</button><a className="upload-links-primary" aria-disabled={selectedRow.status === 'expired' || selectedRow.status === 'revoked'} href={`${origin}/u/${selectedRow.link.token}`} target="_blank" rel="noreferrer" onClick={(event) => { if (selectedRow.status === 'expired' || selectedRow.status === 'revoked') event.preventDefault() }}>Open link<ExternalLink size={15} /></a></footer>
          </aside>
        </div>
      )}
    </main>
  )
}

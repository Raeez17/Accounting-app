'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  CheckCircle2,
  CircleAlert,
  FileText,
  Image,
  Search,
  Sparkles,
  X,
  XCircle,
  Clock3,
} from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'
import FilterMenu from '@/components/FilterMenu'

type Row = {
  id: string
  client_id: string
  original_name: string
  mime_type: string | null
  uploaded_at: string
  clients: { name: string } | null
  checklist_items: { label: string; doc_type: string } | null
  extracted_items: {
    status: string
    supplier: string | null
    total: number | null
    currency: string | null
    document_date: string | null
  } | null
}

const TABS = [
  { key: 'todo', label: 'To review' },
  { key: 'approved', label: 'Approved' },
  { key: 'rejected', label: 'Rejected' },
] as const
const STATUS_FILTERS = [
  { value: 'all', label: 'All statuses' },
  { value: 'new', label: 'Not processed' },
  { value: 'ready', label: 'AI ready' },
  { value: 'needs_review', label: 'Human review' },
  { value: 'failed', label: 'Failed extraction' },
]

const one = <T,>(value: T | T[] | null): T | null =>
  Array.isArray(value) ? value[0] ?? null : value ?? null

function statusOf(row: Row) {
  return row.extracted_items?.status ?? 'new'
}

function statusLabel(status: string) {
  if (status === 'ready') return 'AI ready'
  if (status === 'needs_review') return 'Human review'
  if (status === 'failed') return 'Failed extraction'
  if (status === 'approved') return 'Approved'
  if (status === 'rejected') return 'Rejected'
  return 'Not processed'
}

function statusTone(status: string) {
  if (status === 'ready') return 'ready'
  if (status === 'needs_review') return 'review'
  if (status === 'failed') return 'failed'
  if (status === 'approved') return 'approved'
  if (status === 'rejected') return 'rejected'
  return 'new'
}

export default function ReviewListPage() {
  const practice = usePractice()
  const [rows, setRows] = useState<Row[]>([])
  const [tab, setTab] = useState<(typeof TABS)[number]['key']>('todo')
  const [search, setSearch] = useState('')
  const [clientFilter, setClientFilter] = useState('all')
  const [typeFilter, setTypeFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    const { data, error } = await supabase
      .from('documents')
      .select(
        'id, client_id, original_name, mime_type, uploaded_at, clients(name), checklist_items(label, doc_type), extracted_items(status, supplier, total, currency, document_date)'
      )
      .order('uploaded_at', { ascending: true })
      .limit(300)
    if (error) setError(error.message)
    else {
      setRows(
        ((data as unknown as Array<Omit<Row, 'clients' | 'checklist_items' | 'extracted_items'> & {
          clients: Row['clients'] | Row['clients'][]
          checklist_items: Row['checklist_items'] | Row['checklist_items'][]
          extracted_items: Row['extracted_items'] | Row['extracted_items'][]
        }>) ?? []).map((row) => ({
          ...row,
          clients: one(row.clients),
          checklist_items: one(row.checklist_items),
          extracted_items: one(row.extracted_items),
        }))
      )
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    if (practice) load()
  }, [practice, load])

  const inTab = (row: Row, key: string) => {
    const status = statusOf(row)
    if (key === 'todo') return status === 'new' || status === 'needs_review' || status === 'ready' || status === 'failed'
    return status === key
  }

  const counts = useMemo(() => ({
    todo: rows.filter((row) => inTab(row, 'todo')).length,
    approved: rows.filter((row) => inTab(row, 'approved')).length,
    rejected: rows.filter((row) => inTab(row, 'rejected')).length,
  }), [rows])

  const readyCount = rows.filter((row) => statusOf(row) === 'ready').length
  const humanReviewCount = rows.filter((row) => statusOf(row) === 'needs_review').length
  const failedCount = rows.filter((row) => statusOf(row) === 'failed').length
  const clients = useMemo(
    () => Array.from(new Set(rows.map((row) => row.clients?.name).filter((value): value is string => Boolean(value)))).sort(),
    [rows]
  )
  const types = useMemo(
    () => Array.from(new Set(rows.map((row) => row.checklist_items?.doc_type).filter((value): value is string => Boolean(value)))).sort(),
    [rows]
  )

  const visible = useMemo(() => rows.filter((row) => {
    if (!inTab(row, tab)) return false
    if (clientFilter !== 'all' && row.clients?.name !== clientFilter) return false
    if (typeFilter !== 'all' && row.checklist_items?.doc_type !== typeFilter) return false
    if (statusFilter !== 'all' && statusOf(row) !== statusFilter) return false
    if (search.trim()) {
      const query = search.trim().toLowerCase()
      const haystack = [
        row.original_name,
        row.clients?.name ?? '',
        row.checklist_items?.label ?? '',
        row.extracted_items?.supplier ?? '',
      ].join(' ').toLowerCase()
      if (!haystack.includes(query)) return false
    }
    return true
  }), [rows, tab, clientFilter, typeFilter, statusFilter, search])

  if (!practice) return <p className="p-10">Loading...</p>

  return (
    <main className="review-page">
      <section className="review-header">
        <div>
          <p className="review-eyebrow">Workspace</p>
          <h1>Document Review</h1>
          <p>Review AI-extracted information, verify financial documents and approve bookkeeping records.</p>
        </div>
      </section>

      {error && (
        <div className="review-alert error" role="alert">
          <CircleAlert size={16} /><span>{error}</span>
          <button type="button" onClick={() => setError('')} aria-label="Dismiss"><X size={14} /></button>
        </div>
      )}

      {loading ? (
        <div className="review-loading"><span className="loading-dot" />Loading review queue...</div>
      ) : (
        <>
          <section className="review-kpis" aria-label="Review summary">
            <div className="review-kpi">
              <span className="review-kpi-icon"><Clock3 size={18} /></span>
              <div><p>Awaiting review</p><strong>{counts.todo}</strong></div>
            </div>
            <div className="review-kpi">
              <span className="review-kpi-icon ready"><Sparkles size={18} /></span>
              <div><p>AI ready</p><strong>{readyCount}</strong></div>
            </div>
            <div className="review-kpi">
              <span className="review-kpi-icon review"><CircleAlert size={18} /></span>
              <div><p>Human verification</p><strong>{humanReviewCount}</strong></div>
            </div>
            <div className="review-kpi">
              <span className="review-kpi-icon failed"><XCircle size={18} /></span>
              <div><p>Failed extraction</p><strong>{failedCount}</strong></div>
            </div>
          </section>

          <section className="review-tabs" role="tablist" aria-label="Review documents">
            {TABS.map((tabItem) => (
              <button
                type="button"
                role="tab"
                aria-selected={tab === tabItem.key}
                key={tabItem.key}
                className={tab === tabItem.key ? 'active' : ''}
                onClick={() => setTab(tabItem.key)}
              >
                {tabItem.label}
                <span>{counts[tabItem.key]}</span>
              </button>
            ))}
          </section>

          <section className="review-table-panel">
            <div className="review-toolbar">
              <label className="review-search">
                <Search size={16} />
                <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search filename, client or supplier" aria-label="Search review documents" />
                {search && <button type="button" onClick={() => setSearch('')} aria-label="Clear search"><X size={14} /></button>}
              </label>
              <FilterMenu
                id="review-client-filter"
                label="Filter by client"
                value={clientFilter}
                options={[{ value: 'all', label: 'All clients' }, ...clients.map((client) => ({ value: client, label: client }))]}
                onChange={setClientFilter}
              />
              <FilterMenu
                id="review-type-filter"
                label="Filter by document type"
                value={typeFilter}
                options={[{ value: 'all', label: 'All document types' }, ...types.map((type) => ({ value: type, label: type.replaceAll('_', ' ') }))]}
                onChange={setTypeFilter}
              />
              {tab === 'todo' && (
                <FilterMenu
                  id="review-status-filter"
                  label="Filter by processing status"
                  value={statusFilter}
                  options={STATUS_FILTERS}
                  onChange={setStatusFilter}
                />
              )}
              <span className="review-count">{visible.length} document{visible.length === 1 ? '' : 's'}</span>
            </div>

            <div className="review-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Client</th>
                    <th>Filename</th>
                    <th>Document type</th>
                    <th>Supplier</th>
                    <th>Document date</th>
                    <th>Extracted total</th>
                    <th>Processing status</th>
                    <th><span className="sr-only">Action</span></th>
                  </tr>
                </thead>
                <tbody>
                  {visible.length === 0 ? (
                    <tr>
                      <td colSpan={8}>
                        <div className="review-empty">
                          <span><CheckCircle2 size={20} /></span>
                          <strong>{tab === 'todo' ? 'No documents awaiting review' : tab === 'approved' ? 'No approved documents' : 'No rejected documents'}</strong>
                          <p>{tab === 'todo' ? 'New documents will appear here for verification.' : 'Decisions will appear here after documents are reviewed.'}</p>
                        </div>
                      </td>
                    </tr>
                  ) : visible.map((row) => {
                    const status = statusOf(row)
                    const item = row.extracted_items
                    const FileIcon = row.mime_type?.startsWith('image/') ? Image : FileText
                    return (
                      <tr key={row.id}>
                        <td><Link className="review-client" href={`/clients/${row.client_id}`}>{row.clients?.name || 'Unassigned'}</Link></td>
                        <td>
                          <div className="review-document-name">
                            <span><FileIcon size={16} /></span>
                            <div><strong>{row.original_name}</strong><small>{row.checklist_items?.label || 'General'}</small></div>
                          </div>
                        </td>
                        <td><span className="review-type">{row.checklist_items?.doc_type?.replaceAll('_', ' ') || 'General'}</span></td>
                        <td>{item?.supplier || <span className="muted-value">—</span>}</td>
                        <td>{item?.document_date ? new Date(item.document_date + 'T12:00:00').toLocaleDateString() : <span className="muted-value">—</span>}</td>
                        <td>{item?.total != null ? `${item.currency || 'ZAR'} ${Number(item.total).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : <span className="muted-value">—</span>}</td>
                        <td><span className={`review-status ${statusTone(status)}`}><i />{statusLabel(status)}</span></td>
                        <td className="review-row-action">
                          <Link href={`/review/${row.id}`}>{tab === 'todo' ? 'Review' : 'View'}</Link>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </main>
  )
}

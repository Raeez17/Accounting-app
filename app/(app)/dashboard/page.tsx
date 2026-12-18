'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  ArrowRight,
  CheckCircle2,
  CircleAlert,
  FileCheck2,
  FileClock,
  FileText,
  Landmark,
  RefreshCcw,
  Sparkles,
  Upload,
  XCircle,
  Zap,
  type LucideIcon,
} from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'

type DocumentRow = {
  id: string
  original_name: string
  uploaded_at: string
  mime_type: string | null
  clients: { name: string } | null
  checklist_items: { label: string; doc_type: string } | null
  extracted_items: { status: string; confidence: number | null } | null
}

type ActivityRow = {
  id: string
  action: string
  entity: string
  entity_id: string
  created_at: string
}

type KPIProps = {
  label: string
  value: string
  description: string
  icon: LucideIcon
  tone?: 'purple' | 'green' | 'amber'
  href?: string
}

const one = <T,>(value: T | T[] | null): T | null =>
  Array.isArray(value) ? value[0] ?? null : value ?? null

async function fetchAll<T>(make: (from: number, to: number) => any): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await make(from, from + 999)
    if (error) throw new Error(error.message)
    out.push(...((data as T[]) ?? []))
    if (!data || data.length < 1000) break
  }
  return out
}

function KpiCard({ label, value, description, icon: Icon, tone = 'purple', href }: KPIProps) {
  const content = (
    <>
      <div className="kpi-top">
        <span className={`kpi-icon ${tone}`}><Icon size={18} strokeWidth={1.8} /></span>
        {href && <ArrowRight className="kpi-arrow" size={16} />}
      </div>
      <p className="kpi-label">{label}</p>
      <p className="kpi-value">{value}</p>
      <p className="kpi-description">{description}</p>
    </>
  )
  return href ? <Link href={href} className="kpi-card">{content}</Link> : <div className="kpi-card">{content}</div>
}

function StatusBadge({ status }: { status: string }) {
  const normal = status.toLowerCase()
  const label =
    normal === 'approved' ? 'Processed' :
    normal === 'needs_review' || normal === 'ready' ? 'Needs review' :
    normal === 'failed' ? 'Failed' :
    normal === 'new' ? 'Processing' : 'Not processed'
  const tone =
    normal === 'approved' ? 'success' :
    normal === 'failed' ? 'error' :
    normal === 'needs_review' || normal === 'ready' ? 'warning' : 'processing'
  return <span className={`status-badge ${tone}`}><span />{label}</span>
}

export default function DashboardPage() {
  const practice = usePractice()
  const [today, setToday] = useState('')
  const [currentHour, setCurrentHour] = useState<number | null>(null)
  const [documents, setDocuments] = useState<DocumentRow[]>([])
  const [transactions, setTransactions] = useState(0)
  const [activity, setActivity] = useState<ActivityRow[]>([])
  const [anomaliesOpen, setAnomaliesOpen] = useState(0)
  const [anomaliesHigh, setAnomaliesHigh] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [documentType, setDocumentType] = useState('all')
  const [clientFilter, setClientFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')

  useEffect(() => {
    setToday(new Date().toISOString().slice(0, 10))
    const updateHour = () => setCurrentHour(new Date().getHours())
    const timeout = window.setTimeout(updateHour, 0)
    const interval = window.setInterval(updateHour, 60_000)
    return () => {
      window.clearTimeout(timeout)
      window.clearInterval(interval)
    }
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const docs = await fetchAll<any>((from, to) =>
        supabase
          .from('documents')
          .select('id, original_name, uploaded_at, mime_type, clients(name), checklist_items(label, doc_type), extracted_items(status, confidence)')
          .order('uploaded_at', { ascending: false })
          .range(from, to)
      )
      setDocuments(docs.map((d) => ({
        ...d,
        clients: one(d.clients),
        checklist_items: one(d.checklist_items),
        extracted_items: one(d.extracted_items),
      })))

      const [tx, anomalies, high, audit] = await Promise.all([
        supabase.from('bank_transactions').select('id', { count: 'exact', head: true }),
        supabase.from('anomalies').select('id', { count: 'exact', head: true }).eq('status', 'open'),
        supabase.from('anomalies').select('id', { count: 'exact', head: true }).eq('status', 'open').eq('severity', 'high'),
        supabase
          .from('audit_log')
          .select('id, action, entity, entity_id, created_at')
          .order('created_at', { ascending: false })
          .limit(8),
      ])
      if (tx.error) throw new Error(tx.error.message)
      setTransactions(tx.count ?? 0)
      setAnomaliesOpen(anomalies.count ?? 0)
      setAnomaliesHigh(high.count ?? 0)
      setActivity((audit.data as ActivityRow[]) ?? [])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load dashboard data.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (practice) load()
  }, [practice, load])

  const statusOf = (doc: DocumentRow) => doc.extracted_items?.status ?? 'not_processed'
  const processed = documents.filter((d) => statusOf(d) === 'approved').length
  const awaiting = documents.filter((d) => ['needs_review', 'ready', 'new', 'not_processed'].includes(statusOf(d))).length
  const failed = documents.filter((d) => statusOf(d) === 'failed').length
  const confidences = documents
    .map((d) => d.extracted_items?.confidence)
    .filter((value): value is number => typeof value === 'number')
  const accuracy = confidences.length
    ? Math.round((confidences.reduce((sum, value) => sum + value, 0) / confidences.length) * 100)
    : null

  const clients = useMemo(
    () => Array.from(new Set(documents.map((d) => d.clients?.name).filter((name): name is string => Boolean(name)))).sort(),
    [documents]
  )
  const documentTypes = useMemo(
    () => Array.from(new Set(documents.map((d) => d.checklist_items?.doc_type).filter((value): value is string => Boolean(value)))).sort(),
    [documents]
  )

  const filteredDocuments = useMemo(() => documents.filter((doc) => {
    if (documentType !== 'all' && doc.checklist_items?.doc_type !== documentType) return false
    if (clientFilter !== 'all' && doc.clients?.name !== clientFilter) return false
    if (statusFilter !== 'all') {
      const status = statusOf(doc)
      if (statusFilter === 'processed' && status !== 'approved') return false
      if (statusFilter === 'review' && !['needs_review', 'ready', 'new', 'not_processed'].includes(status)) return false
      if (statusFilter === 'failed' && status !== 'failed') return false
    }
    return true
  }).slice(0, 8), [documents, documentType, clientFilter, statusFilter])

  const monthly = useMemo(() => {
    const months: { key: string; label: string; total: number; processed: number }[] = []
    if (!today) return months
    for (let i = 5; i >= 0; i--) {
      const date = new Date(today + 'T12:00:00')
      date.setMonth(date.getMonth() - i)
      const key = date.toISOString().slice(0, 7)
      const source = documents.filter((doc) => doc.uploaded_at?.slice(0, 7) === key)
      months.push({
        key,
        label: date.toLocaleDateString(undefined, { month: 'short' }),
        total: source.length,
        processed: source.filter((doc) => statusOf(doc) === 'approved').length,
      })
    }
    return months
  }, [documents, today])

  const maxVolume = Math.max(1, ...monthly.map((month) => month.total))
  const greeting = currentHour !== null
    ? `${currentHour < 12 ? 'Good morning' : currentHour < 18 ? 'Good afternoon' : 'Good evening'}, Raeez.`
    : 'Welcome, Raeez.'

  if (!practice) return <p className="p-10">Loading...</p>

  return (
    <main className="dashboard-page">
      {error && <div className="dashboard-error" role="alert"><CircleAlert size={16} />{error}</div>}

      <section className="welcome-row">
        <div>
          <p className="eyebrow">Workspace overview</p>
          <h1>{greeting}</h1>
          <p className="welcome-copy">Here is what is happening across your bookkeeping workspace.</p>
        </div>
        <Link href="/documents" className="primary-action"><Upload size={16} /> Upload documents</Link>
      </section>

      {loading ? (
        <div className="dashboard-loading">Loading workspace data...</div>
      ) : (
        <>
          <section className="kpi-grid" aria-label="Key performance indicators">
            <KpiCard label="Total documents processed" value={String(processed)} description={`${documents.length} documents in workspace`} icon={FileCheck2} tone="green" href="/documents" />
            <KpiCard label="Awaiting review" value={String(awaiting)} description={awaiting ? 'Documents need attention' : 'Nothing awaiting review'} icon={FileClock} tone="amber" href="/review" />
            <KpiCard label="Transactions extracted" value={transactions.toLocaleString()} description="Bank transactions in workspace" icon={Landmark} href="/bank" />
            <KpiCard label="Processing accuracy" value={accuracy === null ? 'N/A' : `${accuracy}%`} description="Average AI confidence" icon={Zap} tone="purple" href="/accuracy" />
          </section>

          <section className="dashboard-grid ai-grid">
            <div className="panel ai-overview">
              <div className="panel-heading">
                <div>
                  <div className="ai-title"><Sparkles size={17} /> AI processing</div>
                  <p>Current document-processing status</p>
                </div>
                <Link href="/accuracy">View AI accuracy <ArrowRight size={14} /></Link>
              </div>
              <div className="processing-summary">
                {[
                  { label: 'Processing', value: documents.filter((d) => statusOf(d) === 'new').length, icon: RefreshCcw, tone: 'processing' },
                  { label: 'Successfully processed', value: processed, icon: CheckCircle2, tone: 'success' },
                  { label: 'Needs verification', value: awaiting, icon: CircleAlert, tone: 'warning' },
                  { label: 'Failed', value: failed, icon: XCircle, tone: 'error' },
                ].map((item) => (
                  <div className="processing-stat" key={item.label}>
                    <span className={`processing-icon ${item.tone}`}><item.icon size={16} /></span>
                    <div><strong>{item.value}</strong><span>{item.label}</span></div>
                  </div>
                ))}
              </div>
              <div className="progress-track" aria-label={`${processed} successfully processed out of ${documents.length}`}>
                <span className="progress-success" style={{ width: `${documents.length ? (processed / documents.length) * 100 : 0}%` }} />
                <span className="progress-warning" style={{ width: `${documents.length ? (awaiting / documents.length) * 100 : 0}%` }} />
                <span className="progress-error" style={{ width: `${documents.length ? (failed / documents.length) * 100 : 0}%` }} />
              </div>
              {awaiting > 0 && <Link href="/review" className="review-action">Review documents requiring attention <ArrowRight size={14} /></Link>}
            </div>

            <div className="panel insight-panel">
              <div className="panel-heading">
                <div><div className="ai-title"><Sparkles size={17} /> AI insights</div><p>Data-backed recommendations</p></div>
              </div>
              <div className="insight-list">
                {awaiting > 0 && <Link href="/review" className="insight-item"><CircleAlert size={16} /><div><strong>{awaiting} document{awaiting === 1 ? '' : 's'} awaiting verification</strong><span>Open the review queue</span></div></Link>}
                {anomaliesOpen > 0 && <Link href="/anomalies" className="insight-item"><ActivityIcon /><div><strong>{anomaliesOpen} open anomal{anomaliesOpen === 1 ? 'y' : 'ies'}{anomaliesHigh ? `, ${anomaliesHigh} high priority` : ''}</strong><span>Review detected exceptions</span></div></Link>}
                {transactions === 0 && <Link href="/bank" className="insight-item"><Landmark size={16} /><div><strong>No bank transactions extracted</strong><span>Import or read a bank statement</span></div></Link>}
                {awaiting === 0 && anomaliesOpen === 0 && transactions > 0 && <div className="insight-empty"><CheckCircle2 size={16} /><span>No outstanding insights from current workspace data.</span></div>}
              </div>
            </div>
          </section>

          <section className="panel documents-panel">
            <div className="panel-heading documents-heading">
              <div><h2>Recent documents</h2><p>Latest activity across the workspace</p></div>
              <Link href="/documents" className="text-action">View all <ArrowRight size={14} /></Link>
            </div>
            <div className="table-toolbar">
              <label><span>Document type</span><select value={documentType} onChange={(e) => setDocumentType(e.target.value)}><option value="all">All types</option>{documentTypes.map((type) => <option key={type} value={type}>{type.replaceAll('_', ' ')}</option>)}</select></label>
              <label><span>Client</span><select value={clientFilter} onChange={(e) => setClientFilter(e.target.value)}><option value="all">All clients</option>{clients.map((client) => <option key={client} value={client}>{client}</option>)}</select></label>
              <label><span>Status</span><select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}><option value="all">All statuses</option><option value="processed">Processed</option><option value="review">Needs review</option><option value="failed">Failed</option></select></label>
            </div>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Document</th><th>Client</th><th>Document type</th><th>Upload date</th><th>Status</th><th /></tr></thead>
                <tbody>
                  {filteredDocuments.length === 0 ? (
                    <tr><td colSpan={6} className="empty-table"><FileText size={18} />No documents match these filters.</td></tr>
                  ) : filteredDocuments.map((doc) => (
                    <tr key={doc.id}>
                      <td><div className="document-name"><span className="file-icon"><FileText size={16} /></span><div><strong>{doc.original_name}</strong></div></div></td>
                      <td>{doc.clients?.name || 'Unassigned'}</td>
                      <td className="capitalize">{doc.checklist_items?.doc_type?.replaceAll('_', ' ') || 'General'}</td>
                      <td>{new Date(doc.uploaded_at).toLocaleDateString()}</td>
                      <td><StatusBadge status={statusOf(doc)} /></td>
                      <td className="row-action">{statusOf(doc) === 'approved' ? <Link href={`/review/${doc.id}`}>View</Link> : <Link href={`/review/${doc.id}`}>Review</Link>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="dashboard-grid lower-grid">
            <div className="panel analytics-panel">
              <div className="panel-heading"><div><h2>Processing activity</h2><p>Document volume over the last six months</p></div></div>
              <div className="chart" aria-label="Monthly document processing chart">
                <div className="chart-axis"><span>{maxVolume}</span><span>{Math.round(maxVolume / 2)}</span><span>0</span></div>
                <div className="chart-bars">
                  {monthly.map((month) => (
                    <div className="chart-month" key={month.key}>
                      <div className="bar-group">
                        <span className="bar bar-total" style={{ height: `${(month.total / maxVolume) * 100}%` }} title={`${month.total} documents`} />
                        <span className="bar bar-success" style={{ height: `${(month.processed / maxVolume) * 100}%` }} title={`${month.processed} processed`} />
                      </div>
                      <span>{month.label}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div className="chart-legend"><span><i className="legend-total" /> Volume</span><span><i className="legend-success" /> Successfully processed</span></div>
            </div>

            <div className="panel activity-panel">
              <div className="panel-heading"><div><h2>Recent activity</h2><p>Latest workspace events</p></div></div>
              <div className="activity-list">
                {activity.length === 0 ? (
                  <div className="empty-table">No recent activity.</div>
                ) : activity.map((item) => (
                  <div className="activity-item" key={item.id}>
                    <span className="activity-icon"><ActivityIcon /></span>
                    <div><strong>{formatActivity(item.action, item.entity)}</strong><time>{new Date(item.created_at).toLocaleString()}</time></div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </>
      )}
    </main>
  )
}

function ActivityIcon() {
  return <RefreshCcw size={15} strokeWidth={1.8} />
}

function formatActivity(action: string, entity: string) {
  const verb = action.replaceAll('_', ' ')
  const name = entity.replaceAll('_', ' ')
  return `${verb.charAt(0).toUpperCase()}${verb.slice(1)} · ${name}`
}

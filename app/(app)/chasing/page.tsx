'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Clock3,
  Copy,
  Mail,
  MailCheck,
  PauseCircle,
  Play,
  Search,
  Send,
  Settings,
  Users,
  X,
  FileText,
  RefreshCcw,
  LoaderCircle,
} from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'
import { canManage } from '@/lib/roles'

type Row = {
  id: string
  name: string
  email: string | null
  chasing_paused: boolean
  outstanding: number
  last: string | null
  lastKind: string | null
}

type Msg = {
  id: string
  client_id: string
  kind: string
  to_address: string | null
  subject: string | null
  body: string | null
  status: string
  error: string | null
  created_at: string
  clients: { name: string } | null
}

type Settings = {
  enabled: boolean
  reply_to: string
  first_after_days: number
  second_after_days: number
  escalate_after_days: number
  include_payments: boolean
  min_payment: number
  payment_lookback_days: number
}

type Preview = {
  clientId: string
  name: string
  to: string | null
  subject: string
  body: string
  missingCount: number
}

type AlertRow = {
  id: string
  kind: string
  message: string
  created_at: string
  client_id: string
  resolved: boolean
  clients: { name: string } | null
}

const defaults: Settings = {
  enabled: false,
  reply_to: '',
  first_after_days: 3,
  second_after_days: 6,
  escalate_after_days: 9,
  include_payments: true,
  min_payment: 50,
  payment_lookback_days: 90,
}

const one = <T,>(value: T | T[] | null): T | null =>
  Array.isArray(value) ? value[0] ?? null : value ?? null

export default function ChasingPage() {
  const practice = usePractice()
  const [rows, setRows] = useState<Row[]>([])
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [alerts, setAlerts] = useState<AlertRow[]>([])
  const [settings, setSettings] = useState<Settings>(defaults)
  const [draftSettings, setDraftSettings] = useState<Settings>(defaults)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [detail, setDetail] = useState<Row | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [runOpen, setRunOpen] = useState(false)
  const [runBusy, setRunBusy] = useState(false)
  const [runActions, setRunActions] = useState<{ client: string; kind: string; detail: string }[] | null>(null)
  const [runWasDry, setRunWasDry] = useState(true)
  const [monthKey, setMonthKey] = useState('')
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('all')
  const [historyFilter, setHistoryFilter] = useState('all')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    const [clientsResult, messagesResult, settingsResult, alertsResult] = await Promise.all([
      supabase
        .from('clients')
        .select('id, name, email, chasing_paused, periods(status, checklist_items(status))')
        .eq('active', true)
        .order('name'),
      supabase
        .from('messages')
        .select('id, client_id, kind, to_address, subject, body, status, error, created_at, clients(name)')
        .order('created_at', { ascending: false })
        .limit(150),
      supabase.from('reminder_settings').select('*').maybeSingle(),
      supabase
        .from('alerts')
        .select('id, kind, message, created_at, client_id, resolved, clients(name)')
        .eq('resolved', false)
        .order('created_at', { ascending: false }),
    ])

    if (clientsResult.error) setError(clientsResult.error.message)
    if (messagesResult.error) setError(messagesResult.error.message)

    const messages = (((messagesResult.data as unknown) as Array<Omit<Msg, 'clients'> & { clients: Msg['clients'] | Msg['clients'][] }>) ?? []).map((row) => ({
      ...row,
      clients: one(row.clients),
    }))
    setMsgs(messages)

    const lastBy: Record<string, Msg> = {}
    for (const msg of messages) if (!lastBy[msg.client_id]) lastBy[msg.client_id] = msg

    setRows(
      (((clientsResult.data as unknown) as Array<{
        id: string
        name: string
        email: string | null
        chasing_paused: boolean
        periods: { status: string; checklist_items: { status: string }[] }[]
      }>) ?? []).map((client) => ({
        id: client.id,
        name: client.name,
        email: client.email,
        chasing_paused: client.chasing_paused,
        outstanding: (client.periods ?? [])
          .filter((period) => period.status === 'open')
          .flatMap((period) => period.checklist_items ?? [])
          .filter((item) => item.status === 'pending').length,
        last: lastBy[client.id]?.created_at ?? null,
        lastKind: lastBy[client.id]?.kind ?? null,
      }))
    )

    if (settingsResult.data) {
      const data = settingsResult.data
      const loaded: Settings = {
        enabled: data.enabled ?? false,
        reply_to: data.reply_to ?? '',
        first_after_days: data.first_after_days ?? 3,
        second_after_days: data.second_after_days ?? 6,
        escalate_after_days: data.escalate_after_days ?? 9,
        include_payments: data.include_payments ?? true,
        min_payment: data.min_payment ?? 50,
        payment_lookback_days: data.payment_lookback_days ?? 90,
      }
      setSettings(loaded)
      setDraftSettings(loaded)
    }

    setAlerts(
      (((alertsResult.data as unknown) as Array<Omit<AlertRow, 'clients'> & { clients: AlertRow['clients'] | AlertRow['clients'][] }>) ?? []).map((row) => ({
        ...row,
        clients: one(row.clients),
      }))
    )
    setLoading(false)
  }, [])

  useEffect(() => {
    if (practice) load()
  }, [practice, load])

  useEffect(() => {
    setMonthKey(new Date().toISOString().slice(0, 7))
  }, [])

  async function callApi(clientId: string, dryRun: boolean) {
    const session = await supabase.auth.getSession()
    const response = await fetch('/api/chase', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.data.session?.access_token ?? ''}`,
      },
      body: JSON.stringify({ clientId, dryRun }),
    })
    return response.json().catch(() => ({ ok: false, error: 'Unexpected response.' }))
  }

  async function showPreview(row: Row) {
    setError('')
    setMessage('')
    setBusy(row.id)
    const result = await callApi(row.id, true)
    setBusy(null)
    if (!result.ok) {
      setError(`${row.name}: ${result.error}`)
      return
    }
    setPreview({ clientId: row.id, name: row.name, ...result.message })
  }

  async function sendReminder(clientId: string, clientName: string) {
    if (!confirm(`Send a reminder to ${clientName}?`)) return
    setError('')
    setMessage('')
    setBusy(clientId)
    const result = await callApi(clientId, false)
    setBusy(null)
    if (!result.ok) setError(`${clientName}: ${result.error ?? 'Could not send.'}`)
    else setMessage(result.status === 'preview'
      ? `${clientName}: saved as a preview, no email was sent.`
      : `Reminder sent to ${clientName}.`)
    setPreview(null)
    await load()
  }

  async function togglePaused(row: Row) {
    setBusy(row.id)
    setError('')
    const { error } = await supabase
      .from('clients')
      .update({ chasing_paused: !row.chasing_paused })
      .eq('id', row.id)
    setBusy(null)
    if (error) setError(error.message)
    else await load()
  }

  async function saveSettings() {
    if (!practice) return
    if (!Number.isFinite(draftSettings.first_after_days) || !Number.isFinite(draftSettings.second_after_days) ||
      !Number.isFinite(draftSettings.escalate_after_days) || draftSettings.first_after_days < 0 ||
      draftSettings.second_after_days < 0 || draftSettings.escalate_after_days < 0) {
      setError('Reminder day settings must be zero or greater.')
      return
    }
    if (!Number.isFinite(draftSettings.min_payment) || draftSettings.min_payment < 0 ||
      draftSettings.payment_lookback_days < 1 || draftSettings.payment_lookback_days > 730) {
      setError('Payment settings are invalid.')
      return
    }
    setError('')
    setMessage('')
    const { error } = await supabase.from('reminder_settings').upsert({
      practice_id: practice.id,
      enabled: draftSettings.enabled,
      reply_to: draftSettings.reply_to.trim() || null,
      first_after_days: draftSettings.first_after_days,
      second_after_days: draftSettings.second_after_days,
      escalate_after_days: draftSettings.escalate_after_days,
      include_payments: draftSettings.include_payments,
      min_payment: draftSettings.min_payment,
      payment_lookback_days: draftSettings.payment_lookback_days,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'practice_id' })
    if (error) setError(error.message)
    else {
      setSettings(draftSettings)
      setSettingsOpen(false)
      setMessage('Chasing settings saved.')
    }
  }

  async function copyPreview(text: string) {
    await navigator.clipboard.writeText(text)
    setMessage('Reminder copied.')
  }

  async function runScheduler(dryRun: boolean) {
    if (!dryRun && !confirm("Run today's chasing now? Eligible reminders will be sent.")) return
    setRunBusy(true)
    setError('')
    const session = await supabase.auth.getSession()
    const response = await fetch('/api/chase/run', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.data.session?.access_token ?? ''}`,
      },
      body: JSON.stringify({ dryRun }),
    })
    const result = await response.json().catch(() => ({ ok: false, error: 'Unexpected response.' }))
    setRunBusy(false)
    if (!result.ok) setError(result.error ?? 'Could not run chasing.')
    else {
      setRunActions(result.actions ?? [])
      setRunWasDry(dryRun)
      setRunOpen(true)
      await load()
    }
  }

  async function resolveAlert(alertId: string) {
    const { error } = await supabase.from('alerts').update({ resolved: true }).eq('id', alertId)
    if (error) setError(error.message)
    else await load()
  }

  const sentThisMonth = msgs.filter((msg) => msg.status === 'sent' && msg.created_at.slice(0, 7) === monthKey).length
  const outstandingDocs = rows.reduce((sum, row) => sum + row.outstanding, 0)
  const communicationIssues = rows.filter((row) => !row.email).length +
    msgs.filter((msg) => msg.status === 'failed').length +
    alerts.length
  const attentionRows = rows.filter((row) => row.outstanding > 0 || !row.email)

  const visibleRows = useMemo(() => rows.filter((row) => {
    if (search.trim() && !row.name.toLowerCase().includes(search.trim().toLowerCase())) return false
    if (filter === 'needs_chasing' && !(row.outstanding > 0 || !row.email)) return false
    if (filter === 'awaiting_documents' && row.outstanding === 0) return false
    if (filter === 'paused' && !row.chasing_paused) return false
    if (filter === 'issues' && row.email) return false
    return true
  }), [rows, search, filter])

  const visibleHistory = useMemo(() => msgs.filter((msg) => {
    if (historyFilter === 'all') return true
    if (historyFilter === 'sent') return msg.status === 'sent'
    if (historyFilter === 'failed') return msg.status === 'failed'
    if (historyFilter === 'preview') return msg.status === 'preview'
    return true
  }), [msgs, historyFilter])

  if (!practice) return <p className="p-10">Loading...</p>

  return (
    <main className="chasing-page">
      <section className="chasing-header">
        <div>
          <p className="chasing-eyebrow">Communication automation</p>
          <h1>Chasing</h1>
          <p>Automatically follow up on missing bookkeeping documents and outstanding payments.</p>
        </div>
        <div className="chasing-actions">
          <button type="button" className="chasing-secondary" onClick={() => setSettingsOpen(true)}>
            <Settings size={16} />Chasing settings
          </button>
          {canManage(practice.role) && (
            <button type="button" className="chasing-primary" onClick={() => runScheduler(false)} disabled={runBusy}>
              {runBusy ? <LoaderCircle className="spin" size={16} /> : <Play size={16} />}Run chasing
            </button>
          )}
        </div>
      </section>

      {(message || error) && (
        <div className={error ? 'chasing-alert error' : 'chasing-alert success'} role="alert">
          {error ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}
          <span>{error || message}</span>
          <button type="button" onClick={() => { setError(''); setMessage('') }} aria-label="Dismiss"><X size={14} /></button>
        </div>
      )}

      {loading ? (
        <div className="chasing-loading"><span className="loading-dot" />Loading chasing data...</div>
      ) : (
        <>
          <section className="chasing-kpis">
            <button type="button" className="chasing-kpi" onClick={() => setFilter('needs_chasing')}>
              <span className="chasing-kpi-icon"><Users size={18} /></span>
              <div><p>Clients requiring attention</p><strong>{attentionRows.length}</strong><small>Outstanding or missing email</small></div>
            </button>
            <button type="button" className="chasing-kpi" onClick={() => setHistoryFilter('sent')}>
              <span className="chasing-kpi-icon success"><MailCheck size={18} /></span>
              <div><p>Reminders sent</p><strong>{sentThisMonth}</strong><small>This month</small></div>
            </button>
            <button type="button" className="chasing-kpi" onClick={() => setFilter('awaiting_documents')}>
              <span className="chasing-kpi-icon warning"><FileText size={18} /></span>
              <div><p>Documents outstanding</p><strong>{outstandingDocs}</strong><small>Across open periods</small></div>
            </button>
            <button type="button" className="chasing-kpi" onClick={() => setFilter('issues')}>
              <span className="chasing-kpi-icon error"><AlertTriangle size={18} /></span>
              <div><p>Communication issues</p><strong>{communicationIssues}</strong><small>Email or delivery problems</small></div>
            </button>
          </section>

          <section className="chasing-table-panel">
            <div className="chasing-table-heading">
              <div><h2>Clients</h2><p>{visibleRows.length} of {rows.length} clients</p></div>
              <div className="chasing-tools">
                <label className="chasing-search"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search clients" />{search && <button type="button" onClick={() => setSearch('')}><X size={14} /></button>}</label>
                <select value={filter} onChange={(event) => setFilter(event.target.value)}>
                  <option value="all">All clients</option>
                  <option value="needs_chasing">Needs chasing</option>
                  <option value="awaiting_documents">Awaiting documents</option>
                  <option value="paused">Paused</option>
                  <option value="issues">Communication issues</option>
                </select>
              </div>
            </div>
            <div className="chasing-table-wrap">
              <table>
                <thead><tr><th>Client</th><th>Outstanding documents</th><th>Last reminder</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {visibleRows.length === 0 ? (
                    <tr><td colSpan={5} className="chasing-empty">No clients match these filters.</td></tr>
                  ) : visibleRows.map((row) => (
                    <tr key={row.id}>
                      <td><button type="button" className="chasing-client" onClick={() => setDetail(row)}><span className="chasing-avatar">{row.name.slice(0, 1).toUpperCase()}</span><span><strong>{row.name}</strong><small>{row.email || 'No email address'}</small></span></button></td>
                      <td><span className={row.outstanding > 0 ? 'outstanding-count warning' : 'outstanding-count complete'}>{row.outstanding > 0 ? `${row.outstanding} missing` : 'Complete'}</span></td>
                      <td><div className="last-reminder"><strong>{row.last ? new Date(row.last).toLocaleDateString() : 'No reminder'}</strong>{row.lastKind && <span>{row.lastKind.replace('_', ' ')}</span>}</div></td>
                      <td><span className={`chasing-status ${row.chasing_paused ? 'paused' : row.outstanding > 0 ? 'attention' : 'complete'}`}><i />{row.chasing_paused ? 'Paused' : row.outstanding > 0 ? 'Needs chasing' : 'Completed'}</span></td>
                      <td className="chasing-row-actions">
                        <button type="button" onClick={() => showPreview(row)} disabled={busy !== null || row.outstanding === 0} title="Preview reminder"><Mail size={15} /></button>
                        <button type="button" onClick={() => sendReminder(row.id, row.name)} disabled={busy !== null || row.outstanding === 0 || !row.email} title="Send reminder"><Send size={15} /></button>
                        <button type="button" onClick={() => togglePaused(row)} disabled={busy !== null} title={row.chasing_paused ? 'Resume chasing' : 'Pause chasing'}>{row.chasing_paused ? <Play size={15} /> : <PauseCircle size={15} />}</button>
                        <button type="button" onClick={() => setDetail(row)} title="View details"><ChevronRight size={16} /></button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="chasing-history">
            <div className="chasing-history-heading">
              <div><h2>Communication history</h2><p>Recent reminders and delivery results</p></div>
              <select value={historyFilter} onChange={(event) => setHistoryFilter(event.target.value)}><option value="all">All statuses</option><option value="sent">Sent</option><option value="failed">Failed</option><option value="preview">Previewed</option></select>
            </div>
            {visibleHistory.length === 0 ? (
              <div className="chasing-history-empty">No communication history matches this filter.</div>
            ) : visibleHistory.slice(0, 20).map((msg) => (
              <div className="history-row" key={msg.id}>
                <span className={`history-icon ${msg.status}`}><Mail size={15} /></span>
                <div className="history-main"><strong>{msg.clients?.name || 'Client'}</strong><p>{msg.subject || `${msg.kind.replace('_', ' ')} reminder`}</p></div>
                <time>{new Date(msg.created_at).toLocaleString()}</time>
                <span className={`history-status ${msg.status}`}>{msg.status}</span>
              </div>
            ))}
          </section>
        </>
      )}

      {preview && (
        <div className="chasing-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setPreview(null) }}>
          <section className="chasing-modal" role="dialog" aria-modal="true">
            <header><div><p>Message preview</p><h2>{preview.name}</h2></div><button type="button" onClick={() => setPreview(null)}><X size={17} /></button></header>
            <div className="preview-meta"><span>To: {preview.to || 'No email address'}</span><strong>{preview.subject}</strong></div>
            <pre>{preview.body}</pre>
            <footer><button type="button" className="chasing-secondary" onClick={() => copyPreview(preview.body)}><Copy size={15} />Copy text</button><button type="button" className="chasing-primary" onClick={() => sendReminder(preview.clientId, preview.name)} disabled={!preview.to}><Send size={15} />Send now</button></footer>
          </section>
        </div>
      )}

      {settingsOpen && (
        <div className="chasing-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setSettingsOpen(false) }}>
          <section className="chasing-modal settings-modal" role="dialog" aria-modal="true">
            <header><div><p>Automation</p><h2>Chasing settings</h2></div><button type="button" onClick={() => setSettingsOpen(false)}><X size={17} /></button></header>
            <div className="settings-body">
              <section><h3>Reminder schedule</h3><div className="settings-grid">
                <label><span>First reminder</span><div><input type="number" min={0} value={draftSettings.first_after_days} onChange={(event) => setDraftSettings({ ...draftSettings, first_after_days: Number(event.target.value) || 0 })} /><small>days after period end</small></div></label>
                <label><span>Second reminder</span><div><input type="number" min={0} value={draftSettings.second_after_days} onChange={(event) => setDraftSettings({ ...draftSettings, second_after_days: Number(event.target.value) || 0 })} /><small>days after period end</small></div></label>
                <label><span>Staff escalation</span><div><input type="number" min={0} value={draftSettings.escalate_after_days} onChange={(event) => setDraftSettings({ ...draftSettings, escalate_after_days: Number(event.target.value) || 0 })} /><small>days after period end</small></div></label>
              </div></section>
              <section><h3>Communication</h3><label className="settings-field"><span>Reply-to email</span><input type="email" value={draftSettings.reply_to} onChange={(event) => setDraftSettings({ ...draftSettings, reply_to: event.target.value })} placeholder="you@yourpractice.co.za" /></label><label className="settings-toggle"><input type="checkbox" checked={draftSettings.enabled} onChange={(event) => setDraftSettings({ ...draftSettings, enabled: event.target.checked })} /><span><strong>Automatic morning chasing</strong><small>Run the existing scheduler automatically each morning</small></span></label></section>
              <section><h3>Payment requirements</h3><label className="settings-toggle"><input type="checkbox" checked={draftSettings.include_payments} onChange={(event) => setDraftSettings({ ...draftSettings, include_payments: event.target.checked })} /><span><strong>Include unmatched payments</strong><small>Use transactions from the latest reconciliation</small></span></label><div className="settings-grid">
                <label><span>Minimum payment</span><div><small>R</small><input type="number" min={0} value={draftSettings.min_payment} onChange={(event) => setDraftSettings({ ...draftSettings, min_payment: Number(event.target.value) || 0 })} /></div></label>
                <label><span>Look-back period</span><div><input type="number" min={1} max={730} value={draftSettings.payment_lookback_days} onChange={(event) => setDraftSettings({ ...draftSettings, payment_lookback_days: Number(event.target.value) || 90 })} /><small>days</small></div></label>
              </div></section>
            </div>
            <footer><button type="button" className="chasing-secondary" onClick={() => setSettingsOpen(false)}>Cancel</button><button type="button" className="chasing-primary" onClick={saveSettings}>Save settings</button></footer>
          </section>
        </div>
      )}

      {runOpen && (
        <div className="chasing-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setRunOpen(false) }}>
          <section className="chasing-modal run-modal" role="dialog" aria-modal="true">
            <header><div><p>Scheduler {runWasDry ? 'preview' : 'summary'}</p><h2>{runWasDry ? "Today's proposed run" : 'Chasing run complete'}</h2></div><button type="button" onClick={() => setRunOpen(false)}><X size={17} /></button></header>
            <div className="run-summary">
              {(runActions ?? []).length === 0 ? <div className="run-empty">Nothing to do today.</div> : (runActions ?? []).map((action, index) => (
                <div className={`run-result ${action.kind}`} key={index}><span>{action.kind === 'error' || action.kind === 'alert' ? <AlertTriangle size={15} /> : action.kind === 'reminder' || action.kind === 'thanks' ? <CheckCircle2 size={15} /> : <Clock3 size={15} />}</span><div><strong>{action.client}</strong><p>{action.detail}</p></div></div>
              ))}
            </div>
            <footer><button type="button" className="chasing-primary" onClick={() => setRunOpen(false)}>Done</button></footer>
          </section>
        </div>
      )}

      {detail && (
        <div className="chasing-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setDetail(null) }}>
          <aside className="chasing-detail" role="dialog" aria-modal="true">
            <header><div><p>Client chasing</p><h2>{detail.name}</h2></div><button type="button" onClick={() => setDetail(null)}><X size={17} /></button></header>
            <div className="detail-body">
              <section className="detail-overview"><div><span>Email</span><strong>{detail.email || 'No email address'}</strong></div><div><span>Status</span><strong>{detail.chasing_paused ? 'Paused' : detail.outstanding > 0 ? 'Needs chasing' : 'Completed'}</strong></div><div><span>Outstanding</span><strong>{detail.outstanding} documents</strong></div></section>
              <section><h3>Outstanding requirements</h3><div className="detail-requirement"><span><FileText size={15} /></span><div><strong>{detail.outstanding} unfinished checklist item{detail.outstanding === 1 ? '' : 's'}</strong><p>Open periods are included in this count.</p></div></div></section>
              <section><h3>Communication timeline</h3><div className="detail-timeline">{msgs.filter((msg) => msg.client_id === detail.id).length === 0 ? <p className="detail-empty">No communication history for this client.</p> : msgs.filter((msg) => msg.client_id === detail.id).slice(0, 12).map((msg) => <div className="timeline-row" key={msg.id}><span className={`timeline-dot ${msg.status}`} /><div><strong>{msg.kind.replace('_', ' ')}</strong><p>{msg.subject || 'Reminder'}</p><time>{new Date(msg.created_at).toLocaleString()} · {msg.status}</time></div></div>)}</div></section>
            </div>
            <footer><button type="button" className="chasing-secondary" onClick={() => togglePaused(detail)}>{detail.chasing_paused ? 'Resume chasing' : 'Pause chasing'}</button><button type="button" className="chasing-primary" onClick={() => showPreview(detail)} disabled={detail.outstanding === 0}><Mail size={15} />Preview reminder</button></footer>
          </aside>
        </div>
      )}
    </main>
  )
}

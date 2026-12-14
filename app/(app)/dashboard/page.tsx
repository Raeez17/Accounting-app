'use client'
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'

type Status = 'overdue' | 'not_started' | 'in_progress' | 'complete' | 'no_checklist'

type ClientRow = {
  id: string
  name: string
  paused: boolean
  total: number
  received: number
  status: Status
  daysOver: number
  due: string | null
}

type Stats = {
  backlog: number
  oldestWaiting: number
  anomaliesOpen: number
  anomaliesHigh: number
  alertsOpen: number
  toCheck: number
  docsThisMonth: number
  remindersSent: number
  remindersPreview: number
  aiApproved: number
}

const LABEL: Record<Status, string> = {
  overdue: 'Overdue',
  not_started: 'Not started',
  in_progress: 'In progress',
  complete: 'Complete',
  no_checklist: 'No checklist',
}
const BADGE: Record<Status, string> = {
  overdue: 'bg-red-100 text-red-800',
  not_started: 'bg-gray-100 text-gray-700',
  in_progress: 'bg-amber-100 text-amber-800',
  complete: 'bg-green-100 text-green-800',
  no_checklist: 'bg-gray-100 text-gray-500',
}
const RANK: Record<Status, number> = { overdue: 0, not_started: 1, in_progress: 2, complete: 3, no_checklist: 4 }

const dayDiff = (a: string, b: string) =>
  Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000)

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

async function count(q: any): Promise<number> {
  const { count, error } = await q
  if (error) throw new Error(error.message)
  return count ?? 0
}

export default function DashboardPage() {
  const practice = usePractice()
  const [today, setToday] = useState('')
  const [rows, setRows] = useState<ClientRow[]>([])
  const [stats, setStats] = useState<Stats | null>(null)
  const [minRem, setMinRem] = useState('5')
  const [minDoc, setMinDoc] = useState('3')
  const [filter, setFilter] = useState<'all' | Status>('all')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  useEffect(() => {
    setToday(new Date().toISOString().slice(0, 10))
  }, [])

  const load = useCallback(async (day: string) => {
    setError('')
    setLoading(true)
    try {
      const monthStart = day.slice(0, 7) + '-01'

      const clients = await fetchAll<any>((f, t) =>
        supabase
          .from('clients')
          .select('id, name, chasing_paused, periods(status, end_date, due_date, checklist_items(status))')
          .eq('active', true)
          .order('name')
          .order('id')
          .range(f, t)
      )

      const list: ClientRow[] = clients.map((c) => {
        const periods = (c.periods ?? []).filter((p: any) => p.status === 'open')
        let total = 0
        let received = 0
        let daysOver = 0
        let due: string | null = null
        for (const p of periods) {
          const items = (p.checklist_items ?? []).filter((i: any) => i.status !== 'not_applicable')
          const pending = items.filter((i: any) => i.status === 'pending').length
          total += items.length
          received += items.length - pending
          if (pending > 0) {
            const d: string | null = p.due_date ?? p.end_date ?? null
            if (d && (!due || d < due)) due = d
            const over = d ? dayDiff(d, day) : 0
            if (over > daysOver) daysOver = over
          }
        }
        let status: Status
        if (total === 0) status = 'no_checklist'
        else if (received === total) status = 'complete'
        else if (daysOver > 0) status = 'overdue'
        else if (received === 0) status = 'not_started'
        else status = 'in_progress'
        return { id: c.id, name: c.name, paused: c.chasing_paused, total, received, status, daysOver, due }
      })
      setRows(list)

      const docs = await fetchAll<any>((f, t) =>
        supabase
          .from('documents')
          .select('id, uploaded_at, extracted_items(status)')
          .order('id')
          .range(f, t)
      )
      const waiting = docs.filter((d) => {
        const x = Array.isArray(d.extracted_items) ? d.extracted_items[0] : d.extracted_items
        return !x || ['needs_review', 'ready', 'failed'].includes(x.status)
      })
      const oldest = waiting.reduce<string | null>(
        (m, d) => (!m || d.uploaded_at < m ? d.uploaded_at : m),
        null
      )

      const head = { count: 'exact' as const, head: true }
      const [anomaliesOpen, anomaliesHigh, alertsOpen, toCheck, docsThisMonth, remindersSent, remindersPreview, aiApproved] =
        await Promise.all([
          count(supabase.from('anomalies').select('id', head).eq('status', 'open')),
          count(supabase.from('anomalies').select('id', head).eq('status', 'open').eq('severity', 'high')),
          count(supabase.from('alerts').select('id', head).eq('resolved', false)),
          count(supabase.from('txn_matches').select('transaction_id', head).eq('state', 'probable')),
          count(supabase.from('documents').select('id', head).gte('uploaded_at', monthStart)),
          count(
            supabase
              .from('messages')
              .select('id', head)
              .eq('status', 'sent')
              .in('kind', ['manual', 'first', 'second'])
              .gte('created_at', monthStart)
          ),
          count(
            supabase
              .from('messages')
              .select('id', head)
              .eq('status', 'preview')
              .in('kind', ['manual', 'first', 'second'])
              .gte('created_at', monthStart)
          ),
          count(
            supabase
              .from('extracted_items')
              .select('id', head)
              .eq('source', 'ai')
              .eq('status', 'approved')
              .gte('reviewed_at', monthStart)
          ),
        ])

      setStats({
        backlog: waiting.length,
        oldestWaiting: oldest ? Math.max(0, dayDiff(oldest.slice(0, 10), day)) : 0,
        anomaliesOpen,
        anomaliesHigh,
        alertsOpen,
        toCheck,
        docsThisMonth,
        remindersSent,
        remindersPreview,
        aiApproved,
      })

      const s = await supabase
        .from('reminder_settings')
        .select('minutes_per_reminder, minutes_per_document')
        .maybeSingle()
      if (s.data) {
        setMinRem(String(s.data.minutes_per_reminder))
        setMinDoc(String(s.data.minutes_per_document))
      }
    } catch (e: any) {
      setError(e.message ?? 'Could not load the dashboard.')
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    if (practice && today) load(today)
  }, [practice, today, load])

  async function saveAssumptions() {
    if (!practice) return
    setError('')
    setMessage('')
    const r = Math.round(Number(minRem))
    const d = Math.round(Number(minDoc))
    if (![r, d].every((n) => Number.isFinite(n) && n >= 0 && n <= 240)) {
      setError('Minutes must be between 0 and 240.')
      return
    }
    const { error } = await supabase.from('reminder_settings').upsert(
      {
        practice_id: practice.id,
        minutes_per_reminder: r,
        minutes_per_document: d,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'practice_id' }
    )
    if (error) setError(error.message)
    else setMessage('Saved.')
  }

  const summary = useMemo(() => {
    const c: Record<Status, number> = { overdue: 0, not_started: 0, in_progress: 0, complete: 0, no_checklist: 0 }
    let items = 0
    let got = 0
    for (const r of rows) {
      c[r.status]++
      items += r.total
      got += r.received
    }
    const withList = rows.length - c.no_checklist
    return {
      c,
      withList,
      completePct: withList ? Math.round((c.complete / withList) * 100) : null,
      itemsPct: items ? Math.round((got / items) * 100) : null,
      items,
      got,
    }
  }, [rows])

  const shown = useMemo(
    () =>
      rows
        .filter((r) => filter === 'all' || r.status === filter)
        .sort((a, b) => RANK[a.status] - RANK[b.status] || b.daysOver - a.daysOver || a.name.localeCompare(b.name)),
    [rows, filter]
  )

  if (!practice) return <p className="p-10">Loading...</p>

  const remN = Number(minRem)
  const docN = Number(minDoc)
  const hours = stats && Number.isFinite(remN) && Number.isFinite(docN)
    ? (stats.remindersSent * remN + stats.aiApproved * docN) / 60
    : 0

  const card = 'dashboard-card'
  const input = 'border rounded-lg p-2 bg-white w-20 text-sm'

  return (
    <main className="dashboard-page max-w-[1320px] mx-auto px-8 py-7 space-y-6">
      <div className="flex items-end justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#6f6680] mb-2">Practice overview</p>
          <h1 className="text-[28px] leading-tight font-semibold text-[#111111]">{practice.name}</h1>
          <p className="text-sm text-[#777080] mt-1">
            {practice.email}
          </p>
        </div>
        <div className="hidden sm:block rounded-full border border-[#e8e4ef] bg-white px-3 py-1.5 text-xs text-[#777080]">
          {today ? new Date(today + 'T12:00:00').toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' }) : 'Today'}
        </div>
      </div>

      {error && <p className="text-red-600 text-sm">{error}</p>}
      {loading && <p className="text-sm text-gray-500">Loading the numbers...</p>}

      {!loading && stats && (
        <>
          <div className="grid sm:grid-cols-4 gap-4">
            <div className={card}>
              <p className="text-sm text-gray-500">Clients complete</p>
              <p className="text-3xl font-semibold mt-1">
                {summary.completePct === null ? '-' : summary.completePct + '%'}
              </p>
              <p className="text-xs text-gray-400">
                {summary.c.complete} of {summary.withList} clients with a checklist
              </p>
            </div>
            <div className={card}>
              <p className="text-sm text-gray-500">Documents received</p>
              <p className="text-3xl font-semibold mt-1">
                {summary.itemsPct === null ? '-' : summary.itemsPct + '%'}
              </p>
              <p className="text-xs text-gray-400">
                {summary.got} of {summary.items} checklist items
              </p>
            </div>
            <div className={card}>
              <p className="text-sm text-gray-500">Overdue clients</p>
              <p className={'text-3xl font-semibold mt-1 ' + (summary.c.overdue > 0 ? 'text-red-700' : '')}>
                {summary.c.overdue}
              </p>
              <p className="text-xs text-gray-400">Past the due date with items missing</p>
            </div>
            <Link href="/review" className={card + ' hover:shadow-md transition'}>
              <p className="text-sm text-gray-500">Waiting for review</p>
              <p className="text-3xl font-semibold mt-1">{stats.backlog}</p>
              <p className="text-xs text-gray-400">
                {stats.backlog > 0 ? `Oldest has waited ${stats.oldestWaiting} day${stats.oldestWaiting === 1 ? '' : 's'}` : 'Nothing waiting'}
              </p>
            </Link>
          </div>

          <p className="text-xs text-gray-500">
            "Complete" means every checklist item has been <em>received</em>. It does not mean the documents have been reviewed.
            Figures cover all open periods.
          </p>

          <div className="grid sm:grid-cols-4 gap-4">
            <Link href="/anomalies" className={card + ' hover:shadow-md transition'}>
              <p className="text-sm text-gray-500">Open anomalies</p>
              <p className="text-2xl font-semibold mt-1">{stats.anomaliesOpen}</p>
              <p className="text-xs text-gray-400">{stats.anomaliesHigh} high priority</p>
            </Link>
            <Link href="/chasing" className={card + ' hover:shadow-md transition'}>
              <p className="text-sm text-gray-500">Needs your attention</p>
              <p className="text-2xl font-semibold mt-1">{stats.alertsOpen}</p>
              <p className="text-xs text-gray-400">Silent clients and missing email addresses</p>
            </Link>
            <Link href="/reconcile" className={card + ' hover:shadow-md transition'}>
              <p className="text-sm text-gray-500">Payments to check</p>
              <p className="text-2xl font-semibold mt-1">{stats.toCheck}</p>
              <p className="text-xs text-gray-400">Probable matches awaiting a decision</p>
            </Link>
            <div className={card}>
              <p className="text-sm text-gray-500">Received this month</p>
              <p className="text-2xl font-semibold mt-1">{stats.docsThisMonth}</p>
              <p className="text-xs text-gray-400">Files uploaded</p>
            </div>
          </div>

          <div className="bg-white rounded-xl shadow overflow-x-auto">
            <div className="p-5 flex flex-wrap items-center gap-2">
              <h2 className="font-semibold mr-4">Clients</h2>
              {(['all', 'overdue', 'not_started', 'in_progress', 'complete', 'no_checklist'] as const).map((k) => (
                <button
                  key={k}
                  onClick={() => setFilter(k)}
                  className={
                    'px-3 py-1.5 rounded-lg text-sm ' +
                    (filter === k ? 'bg-blue-600 text-white' : 'bg-white border text-gray-700')
                  }
                >
                  {k === 'all' ? `All (${rows.length})` : `${LABEL[k]} (${summary.c[k]})`}
                </button>
              ))}
            </div>
            <table className="w-full text-sm">
              <thead className="text-left text-gray-500 border-y">
                <tr>
                  <th className="p-3">Client</th>
                  <th className="p-3">Received</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Due</th>
                  <th className="p-3"></th>
                </tr>
              </thead>
              <tbody>
                {shown.length === 0 && (
                  <tr><td colSpan={5} className="p-6 text-center text-gray-500">
                    {rows.length === 0 ? 'No active clients yet.' : 'No clients in this group.'}
                  </td></tr>
                )}
                {shown.map((r) => (
                  <tr key={r.id} className="border-b last:border-0">
                    <td className="p-3 font-medium">
                      {r.name}
                      {r.paused && <span className="ml-2 text-xs text-amber-700">reminders paused</span>}
                    </td>
                    <td className="p-3 w-64">
                      {r.total === 0 ? (
                        <span className="text-gray-400">No template</span>
                      ) : (
                        <div className="flex items-center gap-3">
                          <div className="flex-1 h-2 bg-gray-100 rounded-full overflow-hidden">
                            <div
                              className={'h-2 ' + (r.received === r.total ? 'bg-green-500' : 'bg-blue-500')}
                              style={{ width: `${Math.round((r.received / r.total) * 100)}%` }}
                            />
                          </div>
                          <span className="text-xs text-gray-600 whitespace-nowrap">{r.received} of {r.total}</span>
                        </div>
                      )}
                    </td>
                    <td className="p-3">
                      <span className={'px-2 py-1 rounded-full text-xs ' + BADGE[r.status]}>{LABEL[r.status]}</span>
                      {r.status === 'overdue' && (
                        <span className="ml-2 text-xs text-red-700">{r.daysOver} day{r.daysOver === 1 ? '' : 's'}</span>
                      )}
                    </td>
                    <td className="p-3">{r.status === 'complete' || r.status === 'no_checklist' ? '' : r.due ?? ''}</td>
                    <td className="p-3 text-right">
                      <Link href={`/clients/${r.id}`} className="text-blue-600">Open</Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="bg-white rounded-xl shadow p-6 space-y-3">
            <h2 className="font-semibold">Time saved this month (estimate)</h2>
            <p className="text-3xl font-semibold">{hours.toFixed(1)} hours</p>
            <p className="text-sm text-gray-600">
              = {stats.remindersSent} reminder{stats.remindersSent === 1 ? '' : 's'} actually sent × {minRem || 0} min
              {' '}+ {stats.aiApproved} AI-filled document{stats.aiApproved === 1 ? '' : 's'} approved × {minDoc || 0} min.
            </p>
            {stats.remindersPreview > 0 && (
              <p className="text-xs text-gray-500">
                {stats.remindersPreview} reminder{stats.remindersPreview === 1 ? ' was' : 's were'} only written in preview mode and
                are not counted.
              </p>
            )}
            <div className="flex flex-wrap items-center gap-4 text-sm border-t pt-3">
              <span className="text-gray-500">Assumptions (replace with what you measure at the pilot):</span>
              <label className="flex items-center gap-2">
                Minutes to write and send a reminder by hand
                <input className={input} inputMode="numeric" value={minRem} onChange={(e) => setMinRem(e.target.value)} />
              </label>
              <label className="flex items-center gap-2">
                Minutes saved per AI-filled document
                <input className={input} inputMode="numeric" value={minDoc} onChange={(e) => setMinDoc(e.target.value)} />
              </label>
              <button onClick={saveAssumptions} className="bg-blue-600 text-white rounded-lg px-4 py-2">Save</button>
              {message && <span className="text-green-700">{message}</span>}
            </div>
            <p className="text-xs text-gray-400">
              Only these two things are counted. Time saved from automatic chasing, fewer follow-up calls, or fewer errors is not.
              Treat the number as a rough guide, not proof.
            </p>
          </div>
        </>
      )}
    </main>
  )
}
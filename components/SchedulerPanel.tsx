'use client'
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'

type Action = { client: string; kind: string; detail: string }
type Alert = {
  id: string
  kind: string
  message: string
  created_at: string
  clients: { name: string } | null
}

const COLOR: Record<string, string> = {
  reminder: 'text-blue-700',
  thanks: 'text-green-700',
  alert: 'text-red-700',
  skipped: 'text-gray-500',
  error: 'text-red-700',
}

export default function SchedulerPanel() {
  const practice = usePractice()
  const [actions, setActions] = useState<Action[] | null>(null)
  const [wasDry, setWasDry] = useState(true)
  const [alerts, setAlerts] = useState<Alert[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const loadAlerts = useCallback(async () => {
    const { data } = await supabase
      .from('alerts')
      .select('id, kind, message, created_at, clients(name)')
      .eq('resolved', false)
      .order('created_at', { ascending: false })
    setAlerts(
      ((data as any[]) ?? []).map((a) => ({
        ...a,
        clients: Array.isArray(a.clients) ? a.clients[0] ?? null : a.clients ?? null,
      }))
    )
  }, [])

  useEffect(() => {
    if (practice) loadAlerts()
  }, [practice, loadAlerts])

  async function run(dryRun: boolean) {
    if (!dryRun && !confirm("Run today's chasing now? Reminders will be sent (or logged, in preview mode).")) return
    setError('')
    setBusy(true)
    const { data: s } = await supabase.auth.getSession()
    const res = await fetch('/api/chase/run', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${s.session?.access_token ?? ''}`,
      },
      body: JSON.stringify({ dryRun }),
    })
    const j = await res.json().catch(() => ({ ok: false, error: 'Unexpected response.' }))
    setBusy(false)
    if (!j.ok) {
      setError(j.error ?? 'Something went wrong.')
      return
    }
    setActions(j.actions)
    setWasDry(dryRun)
    loadAlerts()
  }

  async function resolve(id: string) {
    const { error } = await supabase.from('alerts').update({ resolved: true }).eq('id', id)
    if (error) setError(error.message)
    else loadAlerts()
  }

  if (!practice) return null

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-xl shadow p-6 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold">Automatic chasing</h2>
            <p className="text-sm text-gray-500">
              Once deployed this runs by itself every morning. Here you can see what it would do, or run it yourself.
            </p>
          </div>
          <div className="flex gap-3">
            <button
              onClick={() => run(true)}
              disabled={busy}
              className="border rounded-lg px-4 py-2 text-sm bg-white disabled:opacity-50"
            >
              Preview today's run
            </button>
            <button
              onClick={() => run(false)}
              disabled={busy}
              className="bg-blue-600 text-white rounded-lg px-4 py-2 text-sm disabled:opacity-50"
            >
              Run now
            </button>
          </div>
        </div>

        {error && <p className="text-red-600 text-sm">{error}</p>}

        {actions && (
          <div className="border-t pt-3 text-sm space-y-1">
            <p className="text-gray-500">
              {wasDry ? 'Preview only, nothing was sent:' : 'Run complete:'}
            </p>
            {actions.length === 0 && <p className="text-gray-500">Nothing to do today.</p>}
            {actions.map((a, i) => (
              <p key={i}>
                <span className="font-medium">{a.client}</span>{' '}
                <span className={COLOR[a.kind] ?? ''}>{a.detail}</span>
              </p>
            ))}
          </div>
        )}
      </div>

      <div className="bg-white rounded-xl shadow p-6 space-y-3">
        <h2 className="font-semibold">Needs your attention ({alerts.length})</h2>
        {alerts.length === 0 && <p className="text-sm text-gray-500">No open alerts.</p>}
        {alerts.map((a) => (
          <div key={a.id} className="flex items-start justify-between gap-4 border-b last:border-0 pb-3 text-sm">
            <div>
              <p className="font-medium">
                {a.clients?.name}{' '}
                <span className="text-xs text-gray-400">
                  {a.kind === 'silent' ? 'silent client' : 'no email address'} ·{' '}
                  {new Date(a.created_at).toLocaleDateString()}
                </span>
              </p>
              <p className="text-gray-700">{a.message}</p>
            </div>
            <button onClick={() => resolve(a.id)} className="text-blue-600 whitespace-nowrap">
              Mark done
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}
'use client'
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'
import SchedulerPanel from '@/components/SchedulerPanel'
import PaymentSettings from '@/components/PaymentSettings'



type Row = {
  id: string
  name: string
  email: string | null
  chasing_paused: boolean
  outstanding: number
  last: string | null
}
type Msg = {
  id: string
  kind: string
  to_address: string | null
  subject: string | null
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
}
type Preview = {
  clientId: string
  name: string
  to: string | null
  subject: string
  body: string
  missingCount: number
}

const defaultSettings: Settings = {
  enabled: false,
  reply_to: '',
  first_after_days: 3,
  second_after_days: 6,
  escalate_after_days: 9,
}

const one = (v: any) => (Array.isArray(v) ? v[0] ?? null : v ?? null)

export default function ChasingPage() {
  const practice = usePractice()
  const [rows, setRows] = useState<Row[]>([])
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [settings, setSettings] = useState<Settings>(defaultSettings)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const load = useCallback(async () => {
    const c = await supabase
      .from('clients')
      .select('id, name, email, chasing_paused, periods(status, checklist_items(status))')
      .eq('active', true)
      .order('name')
    if (c.error) {
      setError(c.error.message)
      return
    }

    const m = await supabase
      .from('messages')
      .select('id, client_id, kind, to_address, subject, status, error, created_at, clients(name)')
      .order('created_at', { ascending: false })
      .limit(100)
    const list = ((m.data as any[]) ?? []).map((x) => ({ ...x, clients: one(x.clients) }))
    setMsgs(list)

    const lastBy: Record<string, string> = {}
    for (const x of list) if (!lastBy[x.client_id]) lastBy[x.client_id] = x.created_at

    setRows(
      ((c.data as any[]) ?? []).map((cl) => ({
        id: cl.id,
        name: cl.name,
        email: cl.email,
        chasing_paused: cl.chasing_paused,
        outstanding: (cl.periods ?? [])
          .filter((p: any) => p.status === 'open')
          .flatMap((p: any) => p.checklist_items ?? [])
          .filter((i: any) => i.status === 'pending').length,
        last: lastBy[cl.id] ?? null,
      }))
    )

    const s = await supabase.from('reminder_settings').select('*').maybeSingle()
    if (s.data) {
      setSettings({
        enabled: s.data.enabled,
        reply_to: s.data.reply_to ?? '',
        first_after_days: s.data.first_after_days,
        second_after_days: s.data.second_after_days,
        escalate_after_days: s.data.escalate_after_days,
      })
    }
  }, [])

  useEffect(() => {
    if (practice) load()
  }, [practice, load])

  async function callApi(clientId: string, dryRun: boolean) {
    const { data: s } = await supabase.auth.getSession()
    const res = await fetch('/api/chase', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${s.session?.access_token ?? ''}`,
      },
      body: JSON.stringify({ clientId, dryRun }),
    })
    return res.json().catch(() => ({ ok: false, error: 'Unexpected response.' }))
  }

  async function showPreview(r: Row) {
    setError('')
    setMessage('')
    setBusy(r.id)
    const j = await callApi(r.id, true)
    setBusy(null)
    if (!j.ok) {
      setError(`${r.name}: ${j.error}`)
      return
    }
    setPreview({ clientId: r.id, name: r.name, ...j.message })
  }

  async function send(clientId: string, name: string) {
    if (!confirm(`Send a reminder to ${name}?`)) return
    setError('')
    setMessage('')
    setBusy(clientId)
    const j = await callApi(clientId, false)
    setBusy(null)
    if (!j.ok) {
      setError(`${name}: ${j.error ?? 'Could not send.'}`)
    } else if (j.status === 'preview') {
      setMessage(`${name}: preview mode. Saved to the log, nothing was emailed.`)
    } else {
      setMessage(`Reminder sent to ${name}.`)
    }
    setPreview(null)
    load()
  }

  async function saveSettings() {
    if (!practice) return
    setError('')
    setMessage('')
    const { error } = await supabase.from('reminder_settings').upsert(
      {
        practice_id: practice.id,
        enabled: settings.enabled,
        reply_to: settings.reply_to.trim() || null,
        first_after_days: settings.first_after_days,
        second_after_days: settings.second_after_days,
        escalate_after_days: settings.escalate_after_days,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'practice_id' }
    )
    if (error) setError(error.message)
    else setMessage('Settings saved.')
  }

  async function copy(text: string) {
    await navigator.clipboard.writeText(text)
    setMessage('Message copied. Paste it into WhatsApp or an email.')
  }

  if (!practice) return <p className="p-10">Loading...</p>

  const input = 'border rounded-lg p-2 bg-white'
  const num = (k: 'first_after_days' | 'second_after_days' | 'escalate_after_days') => (
    <input
      type="number"
      min={0}
      className={input + ' w-20'}
      value={settings[k]}
      onChange={(e) => setSettings({ ...settings, [k]: Number(e.target.value) || 0 })}
    />
  )

  return (
    <main className="max-w-6xl mx-auto p-8 space-y-6">
      <h1 className="text-xl font-semibold">Chasing</h1>
      {message && <p className="text-green-700 text-sm">{message}</p>}
      {error && <p className="text-red-600 text-sm">{error}</p>}

      <div className="bg-white rounded-xl shadow p-6 space-y-4">
        <h2 className="font-semibold">Reminder policy</h2>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span>First reminder</span>{num('first_after_days')}
          <span>days after period end, second</span>{num('second_after_days')}
          <span>days, alert staff at</span>{num('escalate_after_days')}
          <span>days.</span>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <label className="flex items-center gap-2">
            Replies go to
            <input
              className={input + ' w-64'}
              placeholder="you@yourpractice.co.za"
              value={settings.reply_to}
              onChange={(e) => setSettings({ ...settings, reply_to: e.target.value })}
            />
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={settings.enabled}
              onChange={(e) => setSettings({ ...settings, enabled: e.target.checked })}
            />
            Send automatically every morning
          </label>
          <button onClick={saveSettings} className="bg-blue-600 text-white rounded-lg px-4 py-2">
            Save
          </button>
        </div>
      </div>
      <SchedulerPanel />
      <PaymentSettings />
      <div className="bg-white rounded-xl shadow overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-gray-500 border-b">
            <tr>
              <th className="p-3">Client</th>
              <th className="p-3">Outstanding</th>
              <th className="p-3">Email</th>
              <th className="p-3">Last reminder</th>
              <th className="p-3"></th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={5} className="p-6 text-center text-gray-500">No active clients yet.</td></tr>
            )}
            {rows.map((r) => (
              <tr key={r.id} className="border-b last:border-0">
                <td className="p-3 font-medium">
                  {r.name}
                  {r.chasing_paused && <span className="ml-2 text-xs text-amber-700">paused</span>}
                </td>
                <td className="p-3">
                  {r.outstanding > 0 ? (
                    <span className="text-amber-700">{r.outstanding} missing</span>
                  ) : (
                    <span className="text-green-700">Checklist complete</span>
                  )}
                </td>
                <td className="p-3">{r.email ?? <span className="text-gray-400">none</span>}</td>
                <td className="p-3">{r.last ? new Date(r.last).toLocaleDateString() : ''}</td>
                <td className="p-3 text-right whitespace-nowrap">
                  <button
                    onClick={() => showPreview(r)}
                    disabled={busy !== null}
                    className="text-blue-600 mr-4 disabled:text-gray-300"
                  >
                    Preview
                  </button>
                  <button
                    onClick={() => send(r.id, r.name)}
                    disabled={busy !== null}
                    className="text-blue-600 disabled:text-gray-300"
                  >
                    Send now
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {preview && (
        <div className="bg-white rounded-xl shadow p-6 space-y-3">
          <div className="flex justify-between">
            <h2 className="font-semibold">Preview for {preview.name}</h2>
            <button onClick={() => setPreview(null)} className="text-sm text-gray-500">Close</button>
          </div>
          <p className="text-sm text-gray-500">
            To: {preview.to ?? 'no email on file'} · Subject: {preview.subject}
          </p>
          <pre className="whitespace-pre-wrap text-sm bg-gray-50 rounded-lg p-4 font-sans">{preview.body}</pre>
          <div className="flex gap-3">
            <button onClick={() => copy(preview.body)} className="border rounded-lg px-4 py-2 text-sm bg-white">
              Copy text
            </button>
            <button
              onClick={() => send(preview.clientId, preview.name)}
              className="bg-blue-600 text-white rounded-lg px-4 py-2 text-sm"
            >
              Send this
            </button>
          </div>
        </div>
      )}

      <div className="space-y-2">
        <h2 className="font-semibold">Message log</h2>
        <div className="bg-white rounded-xl shadow overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-gray-500 border-b">
              <tr>
                <th className="p-3">When</th>
                <th className="p-3">Client</th>
                <th className="p-3">To</th>
                <th className="p-3">Subject</th>
                <th className="p-3">Status</th>
              </tr>
            </thead>
            <tbody>
              {msgs.length === 0 && (
                <tr><td colSpan={5} className="p-6 text-center text-gray-500">No messages yet.</td></tr>
              )}
              {msgs.map((m) => (
                <tr key={m.id} className="border-b last:border-0">
                  <td className="p-3 whitespace-nowrap">{new Date(m.created_at).toLocaleString()}</td>
                  <td className="p-3">{m.clients?.name}</td>
                  <td className="p-3">{m.to_address ?? ''}</td>
                  <td className="p-3">{m.subject}</td>
                  <td className="p-3">
                    <span
                      className={
                        m.status === 'sent'
                          ? 'text-green-700'
                          : m.status === 'failed'
                          ? 'text-red-600'
                          : 'text-gray-500'
                      }
                    >
                      {m.status}
                    </span>
                    {m.error && <div className="text-xs text-red-600">{m.error}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </main>
  )
}
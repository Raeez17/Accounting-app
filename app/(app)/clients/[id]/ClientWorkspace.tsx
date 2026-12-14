'use client'
import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'
import ClientForm, { ClientValues } from '@/components/ClientForm'
import { canManage, canWrite } from '@/lib/roles'
type Period = {
  id: string
  start_date: string
  end_date: string
  due_date: string | null
  checklist_items: { id: string; label: string; status: string }[]
}
type DocRow = {
  id: string
  original_name: string
  uploaded_at: string
  checklist_items: { label: string } | null
  extracted_items: { status: string; supplier: string | null; total: number | null } | null
}

const STATUSES = [
  { v: 'pending', l: 'Pending' },
  { v: 'received', l: 'Received' },
  { v: 'not_applicable', l: 'Not applicable' },
]

const one = (v: any) => (Array.isArray(v) ? v[0] ?? null : v ?? null)

export default function ClientWorkspace() {
  const { id } = useParams<{ id: string }>()
  const practice = usePractice()
  const [client, setClient] = useState<any>(null)
  const [periods, setPeriods] = useState<Period[]>([])
  const [docs, setDocs] = useState<DocRow[]>([])
  const [link, setLink] = useState<{ token: string; expires_at: string } | null>(null)
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const load = useCallback(async () => {
    const c = await supabase
      .from('clients')
      .select('*, checklist_templates(name)')
      .eq('id', id)
      .maybeSingle()
    if (c.error || !c.data) {
      setError(c.error?.message ?? 'Client not found.')
      return
    }
    setClient({ ...c.data, template: one((c.data as any).checklist_templates) })

    const p = await supabase
      .from('periods')
      .select('id, start_date, end_date, due_date, checklist_items(id, label, status)')
      .eq('client_id', id)
      .order('start_date', { ascending: false })
      .limit(12)
    setPeriods((p.data as any) ?? [])

    const d = await supabase
      .from('documents')
      .select('id, original_name, uploaded_at, checklist_items(label), extracted_items(status, supplier, total)')
      .eq('client_id', id)
      .order('uploaded_at', { ascending: false })
      .limit(50)
    setDocs(
      ((d.data as any[]) ?? []).map((r) => ({
        ...r,
        checklist_items: one(r.checklist_items),
        extracted_items: one(r.extracted_items),
      }))
    )

    const l = await supabase
      .from('upload_links')
      .select('token, expires_at')
      .eq('client_id', id)
      .eq('revoked', false)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    setLink(l.data && new Date(l.data.expires_at).getTime() > Date.now() ? l.data : null)
  }, [id])

  useEffect(() => {
    if (practice) load()
  }, [practice, load])

  async function setItemStatus(itemId: string, status: string) {
    const { error } = await supabase.from('checklist_items').update({ status }).eq('id', itemId)
    if (error) setError(error.message)
    else load()
  }

  async function toggleActive() {
    const { error } = await supabase.from('clients').update({ active: !client.active }).eq('id', id)
    if (error) setError(error.message)
    else load()
  }

  async function copyLink() {
    if (!link) return
    await navigator.clipboard.writeText(`${window.location.origin}/u/${link.token}`)
    setMessage('Upload link copied.')
  }

  if (!practice) return <p className="p-10">Loading...</p>
  if (!client) return <p className="p-10 text-red-600">{error || 'Loading...'}</p>

  const initial: ClientValues = {
    name: client.name ?? '',
    contact_name: client.contact_name ?? '',
    email: client.email ?? '',
    phone: client.phone ?? '',
    preferred_channel: client.preferred_channel,
    period_type: client.period_type,
    template_id: client.template_id ?? '',
    notes: client.notes ?? '',
    chasing_paused: client.chasing_paused,
  }

  const toReview = docs.filter((d) => !d.extracted_items || ['needs_review', 'ready', 'failed'].includes(d.extracted_items.status)).length

  return (
    <main className="max-w-5xl mx-auto p-8 space-y-6">
      <div>
        <Link href="/clients" className="text-sm text-blue-600">← Clients</Link>
        <div className="flex items-center justify-between mt-1">
          <h1 className="text-2xl font-semibold">
            {client.name}
            {!client.active && <span className="ml-3 text-sm text-gray-500">(inactive)</span>}
            {client.chasing_paused && <span className="ml-3 text-sm text-amber-700">(reminders paused)</span>}
          </h1>
          {canManage(practice.role) && (
            <div className="flex gap-4 text-sm">
              <button onClick={() => setEditing(!editing)} className="text-blue-600">
                {editing ? 'Close editor' : 'Edit details'}
              </button>
              <button onClick={toggleActive} className="text-gray-600">
                {client.active ? 'Deactivate' : 'Reactivate'}
              </button>
            </div>
          )}
        </div>
      </div>

      {message && <p className="text-green-700 text-sm">{message}</p>}
      {error && <p className="text-red-600 text-sm">{error}</p>}

      {editing ? (
        <div className="bg-white rounded-xl shadow p-6">
          <ClientForm
            practiceId={practice.id}
            clientId={id}
            initial={initial}
            onSaved={() => {
              setEditing(false)
              setMessage('Client updated.')
              load()
            }}
            onCancel={() => setEditing(false)}
          />
        </div>
      ) : (
        <div className="bg-white rounded-xl shadow p-6 grid sm:grid-cols-3 gap-4 text-sm">
          <div><span className="text-gray-500">Contact</span><br />{client.contact_name || '-'}</div>
          <div><span className="text-gray-500">Phone</span><br />{client.phone || '-'}</div>
          <div><span className="text-gray-500">Email</span><br />{client.email || '-'}</div>
          <div><span className="text-gray-500">Channel</span><br /><span className="capitalize">{client.preferred_channel}</span></div>
          <div><span className="text-gray-500">Period</span><br /><span className="capitalize">{client.period_type}</span></div>
          <div><span className="text-gray-500">Template</span><br />{client.template?.name ?? 'None'}</div>
          {client.notes && (
            <div className="sm:col-span-3"><span className="text-gray-500">Notes</span><br />{client.notes}</div>
          )}
        </div>
      )}

      <div className="grid sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-xl shadow p-5">
          <p className="text-sm text-gray-500">Upload link</p>
          {link ? (
            <>
              <p className="text-sm mt-1">Active until {link.expires_at.slice(0, 10)}</p>
              <div className="flex gap-4 text-sm mt-2">
                <button onClick={copyLink} className="text-blue-600">Copy link</button>
                <a href={`/u/${link.token}`} target="_blank" className="text-blue-600">Open</a>
              </div>
            </>
          ) : (
            <Link href="/links" className="text-sm text-blue-600 mt-1 inline-block">No active link. Create one →</Link>
          )}
        </div>
        <div className="bg-white rounded-xl shadow p-5">
          <p className="text-sm text-gray-500">Documents received</p>
          <p className="text-2xl font-semibold mt-1">{docs.length}</p>
        </div>
        <div className="bg-white rounded-xl shadow p-5">
          <p className="text-sm text-gray-500">Waiting for review</p>
          <p className="text-2xl font-semibold mt-1">{toReview}</p>
        </div>
      </div>

      <div className="space-y-3">
        <h2 className="font-semibold">Checklists</h2>
        {periods.length === 0 && (
          <p className="text-sm text-gray-500">
            No periods yet. Generate them on the <Link href="/periods" className="text-blue-600">Checklists</Link> page.
          </p>
        )}
        {periods.map((p) => {
          const total = p.checklist_items.length
          const done = p.checklist_items.filter((i) => i.status !== 'pending').length
          return (
            <div key={p.id} className="bg-white rounded-xl shadow p-5">
              <div className="flex justify-between text-sm">
                <span className="font-medium">{p.start_date} to {p.end_date}</span>
                <span className={total > 0 && done === total ? 'text-green-700' : 'text-gray-500'}>
                  {total === 0 ? 'No template' : `${done} of ${total} received`}
                  {p.due_date ? ` · due ${p.due_date}` : ''}
                </span>
              </div>
              <ul className="mt-3 space-y-2 max-w-md">
                {p.checklist_items.map((i) => (
                  <li key={i.id} className="flex items-center justify-between text-sm">
                    <span>{i.label}</span>
                    <select
                      className="border rounded-lg p-1 text-sm bg-white"
                      value={i.status}
                      disabled={!canWrite(practice.role)}
                      onChange={(e) => setItemStatus(i.id, e.target.value)}
                    >
                      {STATUSES.map((s) => <option key={s.v} value={s.v}>{s.l}</option>)}
                    </select>
                  </li>
                ))}
              </ul>
            </div>
          )
        })}
      </div>

      <div className="space-y-3">
        <h2 className="font-semibold">Documents</h2>
        <div className="bg-white rounded-xl shadow overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-gray-500 border-b">
              <tr>
                <th className="p-3">File</th>
                <th className="p-3">For</th>
                <th className="p-3">Supplier</th>
                <th className="p-3">Total</th>
                <th className="p-3">Status</th>
                <th className="p-3">Received</th>
                <th className="p-3"></th>
              </tr>
            </thead>
            <tbody>
              {docs.length === 0 && (
                <tr><td colSpan={7} className="p-6 text-center text-gray-500">No documents yet.</td></tr>
              )}
              {docs.map((d) => (
                <tr key={d.id} className="border-b last:border-0">
                  <td className="p-3">{d.original_name}</td>
                  <td className="p-3">{d.checklist_items?.label ?? 'General'}</td>
                  <td className="p-3">{d.extracted_items?.supplier ?? ''}</td>
                  <td className="p-3">{d.extracted_items?.total != null ? Number(d.extracted_items.total).toFixed(2) : ''}</td>
                  <td className="p-3 capitalize">{d.extracted_items ? d.extracted_items.status.replace('_', ' ') : 'Not entered'}</td>
                  <td className="p-3">{d.uploaded_at.slice(0, 10)}</td>
                  <td className="p-3 text-right">
                    <Link href={`/review/${d.id}`} className="text-blue-600">Review</Link>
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
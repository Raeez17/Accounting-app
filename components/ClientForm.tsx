'use client'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'

export type ClientValues = {
  name: string
  contact_name: string
  email: string
  phone: string
  preferred_channel: 'whatsapp' | 'email' | 'sms'
  period_type: 'monthly' | 'quarterly'
  template_id: string
  notes: string
  chasing_paused: boolean
}

export const emptyClient: ClientValues = {
  name: '',
  contact_name: '',
  email: '',
  phone: '',
  preferred_channel: 'whatsapp',
  period_type: 'monthly',
  template_id: '',
  notes: '',
  chasing_paused: false,
}

type Props = {
  practiceId: string
  clientId?: string
  initial?: ClientValues
  onSaved?: () => void
  onCancel?: () => void
}

export default function ClientForm({ practiceId, clientId, initial, onSaved, onCancel }: Props) {
  const router = useRouter()
  const [v, setV] = useState<ClientValues>(initial ?? emptyClient)
  const [templates, setTemplates] = useState<{ id: string; name: string }[]>([])
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    supabase
      .from('checklist_templates')
      .select('id, name')
      .order('name')
      .then(({ data }) => setTemplates(data ?? []))
  }, [])

  const set =
    (k: keyof ClientValues) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
      setV({ ...v, [k]: e.target.value })

  async function save() {
    if (!v.name.trim()) {
      setError('Client name is required.')
      return
    }
    setError('')
    setSaving(true)

    const payload = {
      name: v.name.trim(),
      contact_name: v.contact_name.trim() || null,
      email: v.email.trim() || null,
      phone: v.phone.trim() || null,
      preferred_channel: v.preferred_channel,
      period_type: v.period_type,
      template_id: v.template_id || null,
      notes: v.notes.trim() || null,
    }

    if (clientId) {
      const { error } = await supabase
        .from('clients')
        .update({ ...payload, chasing_paused: v.chasing_paused })
        .eq('id', clientId)
      setSaving(false)
      if (error) {
        setError(error.message)
        return
      }
      onSaved?.()
    } else {
      const { data, error } = await supabase
        .from('clients')
        .insert({ ...payload, practice_id: practiceId })
        .select('id')
        .single()
      setSaving(false)
      if (error || !data) {
        setError(error?.message ?? 'Could not save the client.')
        return
      }
      router.push(`/clients/${data.id}`)
    }
  }

  const input = 'w-full border rounded-lg p-2 bg-white'
  const label = 'text-xs text-gray-500 block mb-1'

  return (
    <div className="space-y-4">
      <div>
        <label className={label}>Client / business name *</label>
        <input className={input} value={v.name} onChange={set('name')} />
      </div>
      <div className="grid sm:grid-cols-2 gap-4">
        <div>
          <label className={label}>Contact person</label>
          <input className={input} value={v.contact_name} onChange={set('contact_name')} />
        </div>
        <div>
          <label className={label}>Phone (e.g. +27821234567)</label>
          <input className={input} value={v.phone} onChange={set('phone')} />
        </div>
      </div>
      <div>
        <label className={label}>Email</label>
        <input className={input} value={v.email} onChange={set('email')} />
      </div>
      <div className="grid sm:grid-cols-3 gap-4">
        <div>
          <label className={label}>Preferred channel</label>
          <select className={input} value={v.preferred_channel} onChange={set('preferred_channel')}>
            <option value="whatsapp">WhatsApp</option>
            <option value="email">Email</option>
            <option value="sms">SMS</option>
          </select>
        </div>
        <div>
          <label className={label}>Period</label>
          <select className={input} value={v.period_type} onChange={set('period_type')}>
            <option value="monthly">Monthly</option>
            <option value="quarterly">Quarterly</option>
          </select>
        </div>
        <div>
          <label className={label}>Checklist template</label>
          <select className={input} value={v.template_id} onChange={set('template_id')}>
            <option value="">None</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
        </div>
      </div>
      <div>
        <label className={label}>Notes</label>
        <textarea className={input} rows={3} value={v.notes} onChange={set('notes')} />
      </div>
      {clientId && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={v.chasing_paused}
            onChange={(e) => setV({ ...v, chasing_paused: e.target.checked })}
          />
          Pause reminders for this client (holiday, dispute)
        </label>
      )}
      {error && <p className="text-red-600 text-sm">{error}</p>}
      <div className="flex gap-3">
        <button
          onClick={save}
          disabled={saving}
          className="bg-blue-600 text-white rounded-lg px-4 py-2 text-sm disabled:opacity-50"
        >
          {saving ? 'Saving...' : 'Save'}
        </button>
        {onCancel && (
          <button onClick={onCancel} className="px-4 py-2 text-sm text-gray-600">Cancel</button>
        )}
      </div>
    </div>
  )
}
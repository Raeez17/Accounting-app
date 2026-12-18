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

  const inputClass = 'client-form-input'
  const label = 'client-form-label'

  return (
    <div className="client-form">
      <div className="client-form-section">
        <p className="client-form-section-title">Client details</p>
        <div>
          <label className={label}>Client / business name *</label>
          <input className={inputClass} value={v.name} onChange={set('name')} placeholder="Enter business name" />
        </div>
        <div className="client-form-grid">
          <div>
            <label className={label}>Contact person</label>
            <input className={inputClass} value={v.contact_name} onChange={set('contact_name')} placeholder="Full name" />
          </div>
          <div>
            <label className={label}>Phone</label>
            <input className={inputClass} value={v.phone} onChange={set('phone')} placeholder="+27..." />
          </div>
        </div>
        <div>
          <label className={label}>Email</label>
          <input className={inputClass} type="email" value={v.email} onChange={set('email')} placeholder="name@business.com" />
        </div>
      </div>
      <div className="client-form-section">
        <p className="client-form-section-title">Bookkeeping preferences</p>
        <div className="client-form-grid three">
        <div>
          <label className={label}>Preferred channel</label>
          <select className={inputClass} value={v.preferred_channel} onChange={set('preferred_channel')}>
            <option value="whatsapp">WhatsApp</option>
            <option value="email">Email</option>
            <option value="sms">SMS</option>
          </select>
        </div>
        <div>
          <label className={label}>Period</label>
          <select className={inputClass} value={v.period_type} onChange={set('period_type')}>
            <option value="monthly">Monthly</option>
            <option value="quarterly">Quarterly</option>
          </select>
        </div>
        <div>
          <label className={label}>Checklist template</label>
          <select className={inputClass} value={v.template_id} onChange={set('template_id')}>
            <option value="">None</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
        </div>
      </div>
      <div>
        <label className={label}>Notes</label>
        <textarea className={inputClass} rows={3} value={v.notes} onChange={set('notes')} placeholder="Internal bookkeeping notes" />
      </div>
      {clientId && (
        <label className="client-form-checkbox">
          <input
            type="checkbox"
            checked={v.chasing_paused}
            onChange={(e) => setV({ ...v, chasing_paused: e.target.checked })}
          />
          Pause reminders for this client (holiday, dispute)
        </label>
      )}
      {error && <p className="client-form-error">{error}</p>}
      <div className="client-form-actions">
        <button
          onClick={save}
          disabled={saving}
          className="primary-button"
        >
          {saving ? 'Saving...' : 'Save client'}
        </button>
        {onCancel && (
          <button onClick={onCancel} className="secondary-button">Cancel</button>
        )}
      </div>
    </div>
    </div>
  )
}
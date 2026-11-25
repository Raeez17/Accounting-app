'use client'
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import Papa from 'papaparse'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'

type Client = {
  id: string
  name: string
  contact_name: string | null
  email: string | null
  phone: string | null
  preferred_channel: 'whatsapp' | 'email' | 'sms'
  period_type: 'monthly' | 'quarterly'
  active: boolean
}

type FormState = {
  id: string | null
  name: string
  contact_name: string
  email: string
  phone: string
  preferred_channel: 'whatsapp' | 'email' | 'sms'
  period_type: 'monthly' | 'quarterly'
}

const emptyForm: FormState = {
  id: null,
  name: '',
  contact_name: '',
  email: '',
  phone: '',
  preferred_channel: 'whatsapp',
  period_type: 'monthly',
}

export default function ClientsPage() {
  const practice = usePractice()
  const [clients, setClients] = useState<Client[]>([])
  const [search, setSearch] = useState('')
  const [showInactive, setShowInactive] = useState(false)
  const [form, setForm] = useState<FormState | null>(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [saving, setSaving] = useState(false)

  const loadClients = useCallback(async () => {
    const { data, error } = await supabase
      .from('clients')
      .select('id, name, contact_name, email, phone, preferred_channel, period_type, active')
      .order('name')
    if (error) setError(error.message)
    else setClients((data as Client[]) ?? [])
  }, [])

  useEffect(() => {
    if (practice) loadClients()
  }, [practice, loadClients])

  async function saveClient() {
    if (!form || !practice) return
    if (!form.name.trim()) {
      setError('Client name is required.')
      return
    }
    setError('')
    setSaving(true)
    const payload = {
      name: form.name.trim(),
      contact_name: form.contact_name.trim() || null,
      email: form.email.trim() || null,
      phone: form.phone.trim() || null,
      preferred_channel: form.preferred_channel,
      period_type: form.period_type,
    }
    const { error } = form.id
      ? await supabase.from('clients').update(payload).eq('id', form.id)
      : await supabase.from('clients').insert({ ...payload, practice_id: practice.id })
    setSaving(false)
    if (error) {
      setError(error.message)
      return
    }
    setForm(null)
    setMessage(form.id ? 'Client updated.' : 'Client added.')
    loadClients()
  }

  async function toggleActive(c: Client) {
    const { error } = await supabase
      .from('clients')
      .update({ active: !c.active })
      .eq('id', c.id)
    if (error) setError(error.message)
    else loadClients()
  }

  function handleCsv(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file || !practice) return
    setError('')
    setMessage('')

    Papa.parse<Record<string, string>>(file, {
      header: true,
      skipEmptyLines: true,
      transformHeader: (h) => h.trim().toLowerCase(),
      complete: async (result) => {
        const channels = ['whatsapp', 'email', 'sms']
        const periods = ['monthly', 'quarterly']
        let skipped = 0

        const rows = result.data
          .map((r) => {
            const name = (r['name'] ?? '').trim()
            if (!name) {
              skipped++
              return null
            }
            const ch = (r['preferred_channel'] ?? '').trim().toLowerCase()
            const pt = (r['period_type'] ?? '').trim().toLowerCase()
            return {
              practice_id: practice.id,
              name,
              contact_name: (r['contact_name'] ?? '').trim() || null,
              email: (r['email'] ?? '').trim() || null,
              phone: (r['phone'] ?? '').trim() || null,
              preferred_channel: channels.includes(ch) ? ch : 'whatsapp',
              period_type: periods.includes(pt) ? pt : 'monthly',
            }
          })
          .filter(Boolean)

        if (rows.length === 0) {
          setError('No valid rows found. Make sure the file has a "name" column.')
          return
        }

        const { error } = await supabase.from('clients').insert(rows as any[])
        if (error) {
          setError('Import failed: ' + error.message)
          return
        }
        setMessage(
          `Imported ${rows.length} clients.` + (skipped ? ` Skipped ${skipped} rows with no name.` : '')
        )
        loadClients()
      },
      error: (err) => setError('Could not read the file: ' + err.message),
    })
    e.target.value = ''
  }

  const visible = clients.filter((c) => {
    if (!showInactive && !c.active) return false
    const q = search.toLowerCase()
    return (
      !q ||
      c.name.toLowerCase().includes(q) ||
      (c.contact_name ?? '').toLowerCase().includes(q) ||
      (c.email ?? '').toLowerCase().includes(q) ||
      (c.phone ?? '').includes(q)
    )
  })

  if (!practice) return <p className="p-10">Loading...</p>

  return (
    <main className="min-h-screen bg-gray-50">
      <header className="bg-white border-b px-8 py-4 flex items-center justify-between">
        <div>
          <Link href="/dashboard" className="text-sm text-blue-600">
            ← Dashboard
          </Link>
          <h1 className="text-xl font-semibold">Clients</h1>
        </div>
        <div className="flex gap-3">
          <label className="cursor-pointer border rounded-lg px-3 py-2 text-sm bg-white hover:bg-gray-50">
            Import CSV
            <input type="file" accept=".csv" onChange={handleCsv} className="hidden" />
          </label>
          <button
            onClick={() => {
              setError('')
              setMessage('')
              setForm({ ...emptyForm })
            }}
            className="bg-blue-600 text-white rounded-lg px-4 py-2 text-sm"
          >
            + Add client
          </button>
        </div>
      </header>

      <section className="p-8 space-y-4">
        {message && <p className="text-green-700 text-sm">{message}</p>}
        {error && <p className="text-red-600 text-sm">{error}</p>}

        <div className="flex items-center gap-4">
          <input
            className="border rounded-lg p-2 w-full max-w-sm bg-white"
            placeholder="Search name, contact, email or phone"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <label className="text-sm text-gray-600 flex items-center gap-2">
            <input
              type="checkbox"
              checked={showInactive}
              onChange={(e) => setShowInactive(e.target.checked)}
            />
            Show inactive
          </label>
          <span className="text-sm text-gray-500">{visible.length} shown</span>
        </div>

        <div className="bg-white rounded-xl shadow overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-gray-500 border-b">
              <tr>
                <th className="p-3">Client</th>
                <th className="p-3">Contact</th>
                <th className="p-3">Email</th>
                <th className="p-3">Phone</th>
                <th className="p-3">Channel</th>
                <th className="p-3">Period</th>
                <th className="p-3"></th>
              </tr>
            </thead>
            <tbody>
              {visible.length === 0 && (
                <tr>
                  <td colSpan={7} className="p-6 text-center text-gray-500">
                    No clients yet. Add one or import a CSV.
                  </td>
                </tr>
              )}
              {visible.map((c) => (
                <tr key={c.id} className={'border-b last:border-0 ' + (c.active ? '' : 'opacity-50')}>
                  <td className="p-3 font-medium">{c.name}</td>
                  <td className="p-3">{c.contact_name}</td>
                  <td className="p-3">{c.email}</td>
                  <td className="p-3">{c.phone}</td>
                  <td className="p-3 capitalize">{c.preferred_channel}</td>
                  <td className="p-3 capitalize">{c.period_type}</td>
                  <td className="p-3 text-right whitespace-nowrap">
                    <button
                      onClick={() => {
                        setError('')
                        setMessage('')
                        setForm({
                          id: c.id,
                          name: c.name,
                          contact_name: c.contact_name ?? '',
                          email: c.email ?? '',
                          phone: c.phone ?? '',
                          preferred_channel: c.preferred_channel,
                          period_type: c.period_type,
                        })
                      }}
                      className="text-blue-600 mr-4"
                    >
                      Edit
                    </button>
                    <button onClick={() => toggleActive(c)} className="text-gray-500">
                      {c.active ? 'Deactivate' : 'Reactivate'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {form && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-6">
          <div className="bg-white rounded-xl shadow w-full max-w-md p-6 space-y-3">
            <h2 className="text-lg font-semibold">{form.id ? 'Edit client' : 'Add client'}</h2>
            <input
              className="w-full border rounded-lg p-2"
              placeholder="Client / business name *"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
            <input
              className="w-full border rounded-lg p-2"
              placeholder="Contact person"
              value={form.contact_name}
              onChange={(e) => setForm({ ...form, contact_name: e.target.value })}
            />
            <input
              className="w-full border rounded-lg p-2"
              placeholder="Email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
            <input
              className="w-full border rounded-lg p-2"
              placeholder="Phone (e.g. +27821234567)"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
            />
            <div className="grid grid-cols-2 gap-3">
              <select
                className="border rounded-lg p-2"
                value={form.preferred_channel}
                onChange={(e) =>
                  setForm({ ...form, preferred_channel: e.target.value as FormState['preferred_channel'] })
                }
              >
                <option value="whatsapp">WhatsApp</option>
                <option value="email">Email</option>
                <option value="sms">SMS</option>
              </select>
              <select
                className="border rounded-lg p-2"
                value={form.period_type}
                onChange={(e) =>
                  setForm({ ...form, period_type: e.target.value as FormState['period_type'] })
                }
              >
                <option value="monthly">Monthly</option>
                <option value="quarterly">Quarterly</option>
              </select>
            </div>
            {error && <p className="text-red-600 text-sm">{error}</p>}
            <div className="flex justify-end gap-3 pt-2">
              <button onClick={() => setForm(null)} className="px-4 py-2 text-sm text-gray-600">
                Cancel
              </button>
              <button
                onClick={saveClient}
                disabled={saving}
                className="bg-blue-600 text-white rounded-lg px-4 py-2 text-sm disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  )
}
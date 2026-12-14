'use client'
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import Papa from 'papaparse'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'
import { canManage } from '@/lib/roles'

type Client = {
  id: string
  name: string
  contact_name: string | null
  email: string | null
  phone: string | null
  preferred_channel: string
  period_type: string
  active: boolean
  chasing_paused: boolean
}

export default function ClientsPage() {
  const practice = usePractice()
  const [clients, setClients] = useState<Client[]>([])
  const [search, setSearch] = useState('')
  const [showInactive, setShowInactive] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from('clients')
      .select('id, name, contact_name, email, phone, preferred_channel, period_type, active, chasing_paused')
      .order('name')
    if (error) setError(error.message)
    else setClients((data as Client[]) ?? [])
  }, [])

  useEffect(() => {
    if (practice) load()
  }, [practice, load])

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
        setMessage(`Imported ${rows.length} clients.` + (skipped ? ` Skipped ${skipped} rows with no name.` : ''))
        load()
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
    <main className="p-8 space-y-4 max-w-6xl mx-auto">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Clients</h1>
        {canManage(practice.role) && (
          <div className="flex gap-3">
            <label className="cursor-pointer border rounded-lg px-3 py-2 text-sm bg-white hover:bg-gray-50">
              Import CSV
              <input type="file" accept=".csv" onChange={handleCsv} className="hidden" />
            </label>
            <Link href="/clients/new" className="bg-blue-600 text-white rounded-lg px-4 py-2 text-sm">
              + Add client
            </Link>
          </div>
        )}
      </div>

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
          <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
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
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 && (
              <tr><td colSpan={6} className="p-6 text-center text-gray-500">No clients yet. Add one or import a CSV.</td></tr>
            )}
            {visible.map((c) => (
              <tr key={c.id} className={'border-b last:border-0 ' + (c.active ? '' : 'opacity-50')}>
                <td className="p-3 font-medium">
                  <Link href={`/clients/${c.id}`} className="text-blue-600 hover:underline">{c.name}</Link>
                  {c.chasing_paused && <span className="ml-2 text-xs text-amber-700">paused</span>}
                </td>
                <td className="p-3">{c.contact_name}</td>
                <td className="p-3">{c.email}</td>
                <td className="p-3">{c.phone}</td>
                <td className="p-3 capitalize">{c.preferred_channel}</td>
                <td className="p-3 capitalize">{c.period_type}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  )
}
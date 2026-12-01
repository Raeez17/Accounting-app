'use client'
import { Fragment, useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'

type CItem = { id: string; label: string; status: string }
type PeriodRow = {
  id: string
  start_date: string
  end_date: string
  due_date: string | null
  clients: { name: string } | null
  checklist_items: CItem[]
}

const STATUSES = [
  { v: 'pending', l: 'Pending' },
  { v: 'received', l: 'Received' },
  { v: 'not_applicable', l: 'Not applicable' },
]

export default function PeriodsPage() {
  const practice = usePractice()
  const [month, setMonth] = useState('')
  const [periods, setPeriods] = useState<PeriodRow[]>([])
  const [open, setOpen] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  // Set the current month after the page loads in the browser
  useEffect(() => {
    setMonth(new Date().toISOString().slice(0, 7))
  }, [])

  const load = useCallback(async () => {
    if (!month) return
    const { data, error } = await supabase
      .from('periods')
      .select('id, start_date, end_date, due_date, clients(name), checklist_items(id, label, status)')
      .eq('start_date', `${month}-01`)
    if (error) setError(error.message)
    else {
      const rows = ((data as any[]) ?? []).map((r) => ({
        ...r,
        clients: Array.isArray(r.clients) ? r.clients[0] : r.clients,
      }))
      rows.sort((a, b) => (a.clients?.name ?? '').localeCompare(b.clients?.name ?? ''))
      setPeriods(rows)
    }
  }, [month])

  useEffect(() => {
    if (practice && month) load()
  }, [practice, month, load])

  async function generate() {
    if (!month) return
    setError('')
    setMessage('')
    const { data, error } = await supabase.rpc('generate_periods', { p_month: `${month}-01` })
    if (error) {
      setError(error.message)
      return
    }
    setMessage(
      data === 0
        ? 'Nothing new to create. Periods already exist for this month (or no clients are due).'
        : `Created ${data} new period${data === 1 ? '' : 's'}.`
    )
    load()
  }

  async function setStatus(itemId: string, status: string) {
    const { error } = await supabase.from('checklist_items').update({ status }).eq('id', itemId)
    if (error) setError(error.message)
    else load()
  }

  if (!practice) return <p className="p-10">Loading...</p>

  return (
    <main className="min-h-screen bg-gray-50">
      <header className="bg-white border-b px-8 py-4 flex items-center justify-between">
        <div>
          <Link href="/dashboard" className="text-sm text-blue-600">← Dashboard</Link>
          <h1 className="text-xl font-semibold">Monthly checklists</h1>
        </div>
        <div className="flex gap-3 items-center">
          <input
            type="month"
            className="border rounded-lg p-2 bg-white"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
          />
          <button
            onClick={generate}
            disabled={!month}
            className="bg-blue-600 text-white rounded-lg px-4 py-2 text-sm disabled:opacity-50"
          >
            Generate for this month
          </button>
        </div>
      </header>

      <section className="p-8 space-y-4">
        {message && <p className="text-green-700 text-sm">{message}</p>}
        {error && <p className="text-red-600 text-sm">{error}</p>}

        <div className="bg-white rounded-xl shadow overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-gray-500 border-b">
              <tr>
                <th className="p-3">Client</th>
                <th className="p-3">Period</th>
                <th className="p-3">Due</th>
                <th className="p-3">Progress</th>
                <th className="p-3"></th>
              </tr>
            </thead>
            <tbody>
              {periods.length === 0 && (
                <tr>
                  <td colSpan={5} className="p-6 text-center text-gray-500">
                    No periods for this month yet. Click "Generate for this month".
                  </td>
                </tr>
              )}
              {periods.map((p) => {
                const total = p.checklist_items.length
                const done = p.checklist_items.filter((i) => i.status !== 'pending').length
                return (
                  <Fragment key={p.id}>
                    <tr className="border-b">
                      <td className="p-3 font-medium">{p.clients?.name}</td>
                      <td className="p-3">{p.start_date} → {p.end_date}</td>
                      <td className="p-3">{p.due_date}</td>
                      <td className="p-3">
                        {total === 0 ? (
                          <span className="text-gray-400">No template</span>
                        ) : (
                          <span className={done === total ? 'text-green-700' : ''}>
                            {done} of {total} received
                          </span>
                        )}
                      </td>
                      <td className="p-3 text-right">
                        <button
                          onClick={() => setOpen(open === p.id ? null : p.id)}
                          className="text-blue-600"
                        >
                          {open === p.id ? 'Hide' : 'View'}
                        </button>
                      </td>
                    </tr>
                    {open === p.id && (
                      <tr className="border-b bg-gray-50">
                        <td colSpan={5} className="p-4">
                          {p.checklist_items.length === 0 && (
                            <p className="text-gray-500">
                              This client has no template, so there is nothing to track. Assign one on the Templates page.
                            </p>
                          )}
                          <ul className="space-y-2">
                            {p.checklist_items.map((i) => (
                              <li key={i.id} className="flex items-center justify-between max-w-md">
                                <span>{i.label}</span>
                                <select
                                  className="border rounded-lg p-1 text-sm bg-white"
                                  value={i.status}
                                  onChange={(e) => setStatus(i.id, e.target.value)}
                                >
                                  {STATUSES.map((s) => (
                                    <option key={s.v} value={s.v}>{s.l}</option>
                                  ))}
                                </select>
                              </li>
                            ))}
                          </ul>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  )
}
'use client'
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'

type Row = {
  id: string
  original_name: string
  uploaded_at: string
  clients: { name: string } | null
  checklist_items: { label: string } | null
  extracted_items: {
    status: string
    supplier: string | null
    total: number | null
    document_date: string | null
  } | null
}

const TABS = [
  { key: 'todo', label: 'To review' },
  { key: 'approved', label: 'Approved' },
  { key: 'rejected', label: 'Rejected' },
]

export default function ReviewListPage() {
  const practice = usePractice()
  const [rows, setRows] = useState<Row[]>([])
  const [tab, setTab] = useState('todo')
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from('documents')
      .select(
        'id, original_name, uploaded_at, clients(name), checklist_items(label), extracted_items(status, supplier, total, document_date)'
      )
      .order('uploaded_at', { ascending: true })
      .limit(300)
    if (error) {
      setError(error.message)
      return
    }
    const one = (v: any) => (Array.isArray(v) ? v[0] ?? null : v ?? null)
    setRows(
      ((data as any[]) ?? []).map((d) => ({
        ...d,
        clients: one(d.clients),
        checklist_items: one(d.checklist_items),
        extracted_items: one(d.extracted_items),
      }))
    )
  }, [])

  useEffect(() => {
    if (practice) load()
  }, [practice, load])

  const statusOf = (r: Row) => r.extracted_items?.status ?? 'new'
  const inTab = (r: Row, key: string) => {
    const s = statusOf(r)
    if (key === 'todo') return s === 'new' || s === 'needs_review' || s === 'ready' || s === 'failed'
    return s === key
  }
  const count = (key: string) => rows.filter((r) => inTab(r, key)).length
  const visible = rows.filter((r) => inTab(r, tab))

  if (!practice) return <p className="p-10">Loading...</p>

  return (
    <main className="min-h-screen bg-gray-50">
      <header className="bg-white border-b px-8 py-4">
        <Link href="/dashboard" className="text-sm text-blue-600">← Dashboard</Link>
        <h1 className="text-xl font-semibold">Review queue</h1>
      </header>

      <section className="p-8 space-y-4">
        {error && <p className="text-red-600 text-sm">{error}</p>}

        <div className="flex gap-2">
          {TABS.map((t) => (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={
                'px-4 py-2 rounded-lg text-sm ' +
                (tab === t.key ? 'bg-blue-600 text-white' : 'bg-white border text-gray-700')
              }
            >
              {t.label} ({count(t.key)})
            </button>
          ))}
        </div>

        <div className="bg-white rounded-xl shadow overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-gray-500 border-b">
              <tr>
                <th className="p-3">Client</th>
                <th className="p-3">File</th>
                <th className="p-3">Supplier</th>
                <th className="p-3">Date</th>
                <th className="p-3">Total</th>
                <th className="p-3">Status</th>
                <th className="p-3"></th>
              </tr>
            </thead>
            <tbody>
              {visible.length === 0 && (
                <tr><td colSpan={7} className="p-6 text-center text-gray-500">Nothing here.</td></tr>
              )}
              {visible.map((r) => {
                const x = r.extracted_items
                return (
                  <tr key={r.id} className="border-b last:border-0">
                    <td className="p-3 font-medium">{r.clients?.name}</td>
                    <td className="p-3">
                      <div>{r.original_name}</div>
                      <div className="text-xs text-gray-400">{r.checklist_items?.label ?? 'General'}</div>
                    </td>
                    <td className="p-3">{x?.supplier ?? ''}</td>
                    <td className="p-3">{x?.document_date ?? ''}</td>
                    <td className="p-3">{x?.total != null ? Number(x.total).toFixed(2) : ''}</td>
                    <td className="p-3">
                      {statusOf(r) === 'new' ? (
                        <span className="text-gray-400">Not entered</span>
                      ) : (
                        <span className="capitalize">{statusOf(r).replace('_', ' ')}</span>
                      )}
                    </td>
                    <td className="p-3 text-right">
                      <Link href={`/review/${r.id}`} className="text-blue-600">
                        {tab === 'todo' ? 'Review' : 'View'}
                      </Link>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  )
}
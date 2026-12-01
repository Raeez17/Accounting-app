'use client'
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'

type Doc = {
  id: string
  original_name: string
  storage_path: string
  size_bytes: number | null
  uploaded_at: string
  clients: { name: string } | null
  checklist_items: { label: string } | null
}

export default function DocumentsPage() {
  const practice = usePractice()
  const [docs, setDocs] = useState<Doc[]>([])
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from('documents')
      .select('id, original_name, storage_path, size_bytes, uploaded_at, clients(name), checklist_items(label)')
      .order('uploaded_at', { ascending: false })
      .limit(100)
    if (error) {
      setError(error.message)
      return
    }
    const one = (v: any) => (Array.isArray(v) ? v[0] ?? null : v ?? null)
    setDocs(
      ((data as any[]) ?? []).map((d) => ({
        ...d,
        clients: one(d.clients),
        checklist_items: one(d.checklist_items),
      }))
    )
  }, [])

  useEffect(() => {
    if (practice) load()
  }, [practice, load])

  async function openDoc(d: Doc) {
    if (!practice) return
    setError('')
    const tab = window.open('', '_blank')
    const { data, error } = await supabase.storage
      .from('documents')
      .createSignedUrl(d.storage_path, 60)
    if (error || !data) {
      tab?.close()
      setError(error?.message ?? 'Could not open the file.')
      return
    }
    if (tab) tab.location.href = data.signedUrl

    // Record the view in the audit log
    const { data: u } = await supabase.auth.getUser()
    await supabase.from('audit_log').insert({
      practice_id: practice.id,
      user_id: u.user?.id ?? null,
      action: 'view',
      entity: 'document',
      entity_id: d.id,
    })
  }

  if (!practice) return <p className="p-10">Loading...</p>

  return (
    <main className="min-h-screen bg-gray-50">
      <header className="bg-white border-b px-8 py-4">
        <Link href="/dashboard" className="text-sm text-blue-600">← Dashboard</Link>
        <h1 className="text-xl font-semibold">Documents</h1>
      </header>

      <section className="p-8 space-y-4">
        {error && <p className="text-red-600 text-sm">{error}</p>}
        <div className="bg-white rounded-xl shadow overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-gray-500 border-b">
              <tr>
                <th className="p-3">Client</th>
                <th className="p-3">For</th>
                <th className="p-3">File</th>
                <th className="p-3">Size</th>
                <th className="p-3">Received</th>
                <th className="p-3"></th>
              </tr>
            </thead>
            <tbody>
              {docs.length === 0 && (
                <tr><td colSpan={6} className="p-6 text-center text-gray-500">No documents yet.</td></tr>
              )}
              {docs.map((d) => (
                <tr key={d.id} className="border-b last:border-0">
                  <td className="p-3 font-medium">{d.clients?.name}</td>
                  <td className="p-3">{d.checklist_items?.label ?? 'General'}</td>
                  <td className="p-3">{d.original_name}</td>
                  <td className="p-3">{d.size_bytes ? Math.round(d.size_bytes / 1024) + ' KB' : ''}</td>
                  <td className="p-3">{new Date(d.uploaded_at).toLocaleString()}</td>
                  <td className="p-3 text-right">
                    <button onClick={() => openDoc(d)} className="text-blue-600">Open</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  )
}
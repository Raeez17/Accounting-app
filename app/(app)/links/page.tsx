'use client'
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'

type ClientRow = { id: string; name: string }
type LinkRow = { id: string; client_id: string; token: string; expires_at: string }

export default function LinksPage() {
  const practice = usePractice()
  const [clients, setClients] = useState<ClientRow[]>([])
  const [links, setLinks] = useState<Record<string, LinkRow>>({})
  const [origin, setOrigin] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  useEffect(() => {
    setOrigin(window.location.origin)
  }, [])

  const load = useCallback(async () => {
    const c = await supabase.from('clients').select('id, name').eq('active', true).order('name')
    if (c.error) setError(c.error.message)
    else setClients((c.data as ClientRow[]) ?? [])

    const l = await supabase
      .from('upload_links')
      .select('id, client_id, token, expires_at')
      .eq('revoked', false)
    if (l.error) {
      setError(l.error.message)
      return
    }
    const now = Date.now()
    const map: Record<string, LinkRow> = {}
    for (const r of (l.data as LinkRow[]) ?? []) {
      if (new Date(r.expires_at).getTime() > now) map[r.client_id] = r
    }
    setLinks(map)
  }, [])

  useEffect(() => {
    if (practice) load()
  }, [practice, load])

  async function createLink(clientId: string) {
    if (!practice) return
    setError('')
    setMessage('')
    // Revoke any older link so only one link works at a time
    await supabase
      .from('upload_links')
      .update({ revoked: true })
      .eq('client_id', clientId)
      .eq('revoked', false)

    const expires = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
    const { error } = await supabase
      .from('upload_links')
      .insert({ practice_id: practice.id, client_id: clientId, expires_at: expires })
    if (error) setError(error.message)
    else {
      setMessage('New link created. It expires in 30 days.')
      load()
    }
  }

  async function revoke(id: string) {
    const { error } = await supabase.from('upload_links').update({ revoked: true }).eq('id', id)
    if (error) setError(error.message)
    else load()
  }

  async function copy(token: string) {
    await navigator.clipboard.writeText(`${origin}/u/${token}`)
    setMessage('Link copied to clipboard.')
  }

  if (!practice) return <p className="p-10">Loading...</p>

  return (
    <main className="min-h-screen bg-gray-50">
      <header className="bg-white border-b px-8 py-4">
        <Link href="/dashboard" className="text-sm text-blue-600">← Dashboard</Link>
        <h1 className="text-xl font-semibold">Client upload links</h1>
      </header>

      <section className="p-8 space-y-4">
        {message && <p className="text-green-700 text-sm">{message}</p>}
        {error && <p className="text-red-600 text-sm">{error}</p>}

        <div className="bg-white rounded-xl shadow overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-gray-500 border-b">
              <tr>
                <th className="p-3">Client</th>
                <th className="p-3">Link</th>
                <th className="p-3"></th>
              </tr>
            </thead>
            <tbody>
              {clients.length === 0 && (
                <tr><td colSpan={3} className="p-6 text-center text-gray-500">No active clients yet.</td></tr>
              )}
              {clients.map((c) => {
                const l = links[c.id]
                return (
                  <tr key={c.id} className="border-b last:border-0">
                    <td className="p-3 font-medium">{c.name}</td>
                    <td className="p-3 text-gray-600">
                      {l ? (
                        <span>
                          Active until {l.expires_at.slice(0, 10)}
                        </span>
                      ) : (
                        <span className="text-gray-400">No active link</span>
                      )}
                    </td>
                    <td className="p-3 text-right whitespace-nowrap">
                      {l && (
                        <>
                          <button onClick={() => copy(l.token)} className="text-blue-600 mr-4">Copy link</button>
                          <a href={`/u/${l.token}`} target="_blank" className="text-blue-600 mr-4">Open</a>
                          <button onClick={() => revoke(l.id)} className="text-red-600 mr-4">Revoke</button>
                        </>
                      )}
                      <button onClick={() => createLink(c.id)} className="text-gray-600">
                        {l ? 'Regenerate' : 'Create link'}
                      </button>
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
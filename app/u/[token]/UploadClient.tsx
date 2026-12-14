'use client'
import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { prepareFile } from '@/lib/prepareUpload'

type Item = { id: string; label: string; status: string }
type PeriodData = { id: string; start_date: string; end_date: string; items: Item[] }
type Data = {
  practice: { name: string; brand_color: string | null }
  client: { name: string }
  periods: PeriodData[]
}

export default function UploadClient() {
  const { token } = useParams<{ token: string }>()
  const [data, setData] = useState<Data | null>(null)
  const [invalid, setInvalid] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [stage, setStage] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    const res = await fetch(`/api/upload/${token}`)
    if (res.status === 429 || res.status === 503) {
      setUnavailable(true)
      return
    }
    if (!res.ok) {
      setInvalid(true)
      return
    }
    setUnavailable(false)
    setData(await res.json())
  }, [token])

  useEffect(() => {
    load()
  }, [load])

  async function upload(file: File, itemId: string | null, key: string) {
    setError('')
    setMessage('')
    setBusy(key)
    try {
      setStage('Preparing...')
      const ready = await prepareFile(file)

      setStage('Uploading...')
      const s = await fetch(`/api/upload/${token}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: ready.name, size: ready.size, type: ready.type, checklist_item_id: itemId }),
      })
      const sj = await s.json().catch(() => ({}))
      if (!s.ok || !sj.ok) throw new Error(sj.error ?? 'Something went wrong. Please try again.')

      const up = await supabase.storage
        .from('documents')
        .uploadToSignedUrl(sj.path, sj.upload_token, ready, { contentType: ready.type })
      if (up.error) throw new Error('The upload did not complete. Please check your connection and try again.')

      setStage('Checking...')
      const f = await fetch(`/api/upload/${token}/finish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: sj.session_id }),
      })
      const fj = await f.json().catch(() => ({}))
      if (!f.ok || !fj.ok) throw new Error(fj.error ?? 'Something went wrong. Please try again.')

      setMessage('Thank you, we have received it.')
      await load()
    } catch (e: any) {
      setError(e?.message ?? 'Something went wrong. Please try again.')
    }
    setStage('')
    setBusy(null)
  }

  if (invalid) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-gray-50 p-6">
        <p className="text-center text-gray-600 max-w-sm">
          This link is invalid or has expired. Please contact your accountant for a new one.
        </p>
      </main>
    )
  }
  if (unavailable && !data) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-gray-50 p-6">
        <p className="text-center text-gray-600 max-w-sm">
          Too many requests just now. Please wait a few minutes and reload this page.
        </p>
      </main>
    )
  }
  if (!data) return <p className="p-10">Loading...</p>

  const color = data.practice.brand_color || '#1F6FEB'
  const allItems = data.periods.flatMap((p) => p.items).filter((i) => i.status !== 'not_applicable')
  const doneCount = allItems.filter((i) => i.status !== 'pending').length
  const stillNeeded = allItems.filter((i) => i.status === 'pending')
  const pct = allItems.length ? Math.round((doneCount / allItems.length) * 100) : 0

  return (
    <main className="min-h-screen bg-gray-50">
      <header className="px-6 py-5 text-white" style={{ backgroundColor: color }}>
        <h1 className="text-xl font-semibold">{data.practice.name}</h1>
        <p className="text-sm opacity-90">Document upload for {data.client.name}</p>
      </header>

      <section className="max-w-xl mx-auto p-6 space-y-6">
        <p className="text-gray-700 text-sm">
          Please upload the documents below. A clear photo from your phone or a PDF is fine.
        </p>

        {allItems.length > 0 && (
          <div className="bg-white rounded-xl shadow p-5 space-y-3">
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium">
                {stillNeeded.length === 0
                  ? 'Everything has been received. Thank you!'
                  : `You have sent ${doneCount} of ${allItems.length}`}
              </span>
              <span className="text-gray-500">{pct}%</span>
            </div>
            <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
              <div className="h-2 rounded-full" style={{ width: `${pct}%`, backgroundColor: color }} />
            </div>
            {stillNeeded.length > 0 && (
              <p className="text-sm text-gray-600">
                Still needed: {Array.from(new Set(stillNeeded.map((i) => i.label))).join(', ')}.
              </p>
            )}
          </div>
        )}

        {message && <p className="text-green-700 text-sm">{message}</p>}
        {error && <p className="text-red-600 text-sm">{error}</p>}
        {busy && <p className="text-gray-500 text-sm">Please keep this page open until it finishes.</p>}

        {data.periods.length === 0 && (
          <p className="text-gray-500 text-sm">Nothing is outstanding right now. Thank you!</p>
        )}

        {data.periods.map((p) => (
          <div key={p.id} className="bg-white rounded-xl shadow p-5 space-y-3">
            <h2 className="font-semibold">
              Period: {p.start_date} to {p.end_date}
            </h2>
            {p.items.length === 0 && (
              <p className="text-sm text-gray-500">No documents are listed for this period.</p>
            )}
            {p.items.map((i) => {
              const received = i.status !== 'pending'
              return (
                <div key={i.id} className="flex items-center justify-between border-b last:border-0 py-2">
                  <div>
                    <p className="text-sm font-medium">{i.label}</p>
                    <p className={'text-xs ' + (received ? 'text-green-700' : 'text-gray-500')}>
                      {received ? '✓ Received' : 'Still needed'}
                    </p>
                  </div>
                  <label
                    className="cursor-pointer text-white text-sm rounded-lg px-3 py-2"
                    style={{ backgroundColor: color, opacity: busy === i.id ? 0.5 : 1 }}
                  >
                    {busy === i.id ? stage || 'Uploading...' : received ? 'Add another' : 'Upload'}
                    <input
                      type="file"
                      accept="application/pdf,image/*"
                      className="hidden"
                      disabled={busy !== null}
                      onChange={(e) => {
                        const f = e.target.files?.[0]
                        if (f) upload(f, i.id, i.id)
                        e.target.value = ''
                      }}
                    />
                  </label>
                </div>
              )
            })}
          </div>
        ))}

        <div className="bg-white rounded-xl shadow p-5 flex items-center justify-between">
          <p className="text-sm">Something else to send?</p>
          <label
            className="cursor-pointer text-sm border rounded-lg px-3 py-2"
            style={{ opacity: busy === 'other' ? 0.5 : 1 }}
          >
            {busy === 'other' ? stage || 'Uploading...' : 'Upload a file'}
            <input
              type="file"
              accept="application/pdf,image/*"
              className="hidden"
              disabled={busy !== null}
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) upload(f, null, 'other')
                e.target.value = ''
              }}
            />
          </label>
        </div>

        <p className="text-xs text-gray-400 text-center">
          Files are stored securely and only visible to {data.practice.name}.
        </p>
      </section>
    </main>
  )
}
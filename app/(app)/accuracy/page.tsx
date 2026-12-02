'use client'
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'

type Kind = 'text' | 'num' | 'date'
const FIELDS: { key: string; label: string; kind: Kind }[] = [
  { key: 'doc_type', label: 'Document type', kind: 'text' },
  { key: 'supplier', label: 'Supplier', kind: 'text' },
  { key: 'document_number', label: 'Document number', kind: 'text' },
  { key: 'document_date', label: 'Date', kind: 'date' },
  { key: 'subtotal', label: 'Subtotal', kind: 'num' },
  { key: 'tax', label: 'Tax', kind: 'num' },
  { key: 'total', label: 'Total', kind: 'num' },
  { key: 'opening_balance', label: 'Opening balance', kind: 'num' },
  { key: 'closing_balance', label: 'Closing balance', kind: 'num' },
]

const empty = (v: any) => v === null || v === undefined || v === ''
const norm = (v: any) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
const same = (kind: Kind, a: any, b: any) =>
  kind === 'num' ? Math.abs(Number(a) - Number(b)) <= 0.01 : norm(a) === norm(b)

const one = (v: any) => (Array.isArray(v) ? v[0] ?? null : v ?? null)
const READABLE = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp']

export default function AccuracyPage() {
  const practice = usePractice()
  const [rows, setRows] = useState<any[]>([])
  const [unread, setUnread] = useState<{ id: string; name: string }[]>([])
  const [progress, setProgress] = useState('')
  const [failures, setFailures] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    const a = await supabase
      .from('extracted_items')
      .select(
        'doc_type, supplier, document_number, document_date, subtotal, tax, total, opening_balance, closing_balance, confidence, ai_raw, ai_usage'
      )
      .eq('source', 'ai')
      .eq('status', 'approved')
      .not('ai_raw', 'is', null)
    if (a.error) setError(a.error.message)
    else setRows(a.data ?? [])

    const d = await supabase
      .from('documents')
      .select('id, original_name, mime_type, extracted_items(id)')
      .limit(500)
    setUnread(
      ((d.data as any[]) ?? [])
        .filter((x) => !one(x.extracted_items) && READABLE.includes(x.mime_type ?? ''))
        .map((x) => ({ id: x.id, name: x.original_name }))
    )
  }, [])

  useEffect(() => {
    if (practice) load()
  }, [practice, load])

  async function readAll() {
    if (unread.length === 0) return
    if (!confirm(`Read ${unread.length} document${unread.length === 1 ? '' : 's'} with the AI? This uses your Anthropic credit.`)) return
    setError('')
    setFailures([])
    setBusy(true)
    const { data: s } = await supabase.auth.getSession()
    const token = s.session?.access_token ?? ''
    const failed: string[] = []

    for (let i = 0; i < unread.length; i++) {
      setProgress(`Reading ${i + 1} of ${unread.length}...`)
      const res = await fetch('/api/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ documentId: unread[i].id }),
      })
      const j = await res.json().catch(() => ({ ok: false, error: 'Unexpected response.' }))
      if (!j.ok) {
        failed.push(`${unread[i].name}: ${j.error}`)
        if (res.status === 429) break
      }
    }
    setBusy(false)
    setProgress('')
    setFailures(failed)
    load()
  }

  // ---- Work out the numbers ----
  const perField: Record<string, { compared: number; correct: number }> = {}
  for (const f of FIELDS) perField[f.key] = { compared: 0, correct: 0 }

  let perfectDocs = 0
  let confPerfect: number[] = []
  let confImperfect: number[] = []
  let inTok = 0
  let outTok = 0
  let usageCount = 0

  for (const r of rows) {
    let docOk = true
    for (const f of FIELDS) {
      const ai = r.ai_raw?.[f.key]
      const fin = r[f.key]
      if (empty(ai) && empty(fin)) continue
      perField[f.key].compared++
      const ok = !empty(ai) && !empty(fin) && same(f.kind, ai, fin)
      if (ok) perField[f.key].correct++
      else docOk = false
    }
    if (docOk) {
      perfectDocs++
      if (r.confidence != null) confPerfect.push(Number(r.confidence))
    } else if (r.confidence != null) confImperfect.push(Number(r.confidence))
    if (r.ai_usage?.input_tokens) {
      inTok += r.ai_usage.input_tokens
      outTok += r.ai_usage.output_tokens ?? 0
      usageCount++
    }
  }

  const avg = (a: number[]) => (a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 100) + '%' : 'n/a')
  const pct = (c: number, t: number) => (t ? Math.round((c / t) * 100) + '%' : 'n/a')

  if (!practice) return <p className="p-10">Loading...</p>

  return (
    <main className="max-w-4xl mx-auto p-8 space-y-6">
      <h1 className="text-xl font-semibold">AI accuracy</h1>
      {error && <p className="text-red-600 text-sm">{error}</p>}

      <div className="bg-white rounded-xl shadow p-6 space-y-3">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="font-semibold">Read documents with the AI</h2>
            <p className="text-sm text-gray-500">
              {unread.length} readable document{unread.length === 1 ? '' : 's'} not yet read.
            </p>
          </div>
          <button
            onClick={readAll}
            disabled={busy || unread.length === 0}
            className="bg-blue-600 text-white rounded-lg px-4 py-2 text-sm disabled:opacity-50"
          >
            {busy ? progress : 'Read all'}
          </button>
        </div>
        {failures.length > 0 && (
          <ul className="list-disc ml-5 text-sm text-red-600">
            {failures.map((f, i) => <li key={i}>{f}</li>)}
          </ul>
        )}
      </div>

      <div className="bg-white rounded-xl shadow p-6 space-y-4">
        <h2 className="font-semibold">Results from {rows.length} approved document{rows.length === 1 ? '' : 's'}</h2>
        <p className="text-sm text-gray-500">
          Compares what the AI said with what your reviewer finally approved. These numbers are only
          as honest as your reviewing: if you approve without checking the original, accuracy looks
          better than it really is.
        </p>

        {rows.length === 0 ? (
          <p className="text-sm text-gray-500">Nothing to measure yet. Read some documents, review and approve them, then come back.</p>
        ) : (
          <>
            <div className="grid sm:grid-cols-3 gap-4 text-sm">
              <div className="bg-gray-50 rounded-lg p-4">
                <p className="text-gray-500">Documents with every field right</p>
                <p className="text-2xl font-semibold">{pct(perfectDocs, rows.length)}</p>
                <p className="text-xs text-gray-400">{perfectDocs} of {rows.length}</p>
              </div>
              <div className="bg-gray-50 rounded-lg p-4">
                <p className="text-gray-500">AI confidence, perfect docs</p>
                <p className="text-2xl font-semibold">{avg(confPerfect)}</p>
              </div>
              <div className="bg-gray-50 rounded-lg p-4">
                <p className="text-gray-500">AI confidence, docs with errors</p>
                <p className="text-2xl font-semibold">{avg(confImperfect)}</p>
                <p className="text-xs text-gray-400">If similar to the left, confidence tells you little.</p>
              </div>
            </div>

            <table className="w-full text-sm">
              <thead className="text-left text-gray-500 border-b">
                <tr>
                  <th className="p-2">Field</th>
                  <th className="p-2">Correct</th>
                  <th className="p-2">Checked</th>
                  <th className="p-2">Accuracy</th>
                </tr>
              </thead>
              <tbody>
                {FIELDS.map((f) => (
                  <tr key={f.key} className="border-b last:border-0">
                    <td className="p-2">{f.label}</td>
                    <td className="p-2">{perField[f.key].correct}</td>
                    <td className="p-2">{perField[f.key].compared}</td>
                    <td className="p-2 font-medium">{pct(perField[f.key].correct, perField[f.key].compared)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            {usageCount > 0 && (
              <p className="text-sm text-gray-500">
                Average per document: {Math.round(inTok / usageCount)} input tokens and{' '}
                {Math.round(outTok / usageCount)} output tokens. Check your Anthropic usage page for
                the real cost, and divide it by the number of documents read.
              </p>
            )}
          </>
        )}
      </div>
    </main>
  )
}
'use client'
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'
import CsvImport from '@/components/CsvImport'

type ClientRow = { id: string; name: string }
type ImportRow = {
  id: string
  source: string
  file_name: string | null
  bank_name: string | null
  statement_start: string | null
  statement_end: string | null
  opening_balance: number | null
  closing_balance: number | null
  row_count: number
  reconciles: boolean | null
  created_at: string
}
type DocRow = {
  id: string
  original_name: string
  mime_type: string | null
  uploaded_at: string
  checklist_items: { doc_type: string } | null
  bank_imports: { id: string }[]
}

const READABLE = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
const one = (v: any) => (Array.isArray(v) ? v[0] ?? null : v ?? null)
const money = (n: number | null) => (n === null || n === undefined ? '' : Number(n).toFixed(2))

export default function BankPage() {
  const practice = usePractice()
  const [clients, setClients] = useState<ClientRow[]>([])
  const [clientId, setClientId] = useState('')
  const [imports, setImports] = useState<ImportRow[]>([])
  const [docs, setDocs] = useState<DocRow[]>([])
  const [showAll, setShowAll] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  useEffect(() => {
    if (!practice) return
    supabase
      .from('clients')
      .select('id, name')
      .eq('active', true)
      .order('name')
      .then(({ data }) => setClients((data as ClientRow[]) ?? []))
  }, [practice])

  const load = useCallback(async () => {
    if (!clientId) {
      setImports([])
      setDocs([])
      return
    }
    const i = await supabase
      .from('bank_imports')
      .select('id, source, file_name, bank_name, statement_start, statement_end, opening_balance, closing_balance, row_count, reconciles, created_at')
      .eq('client_id', clientId)
      .order('created_at', { ascending: false })
    if (i.error) setError(i.error.message)
    else setImports((i.data as ImportRow[]) ?? [])

    const d = await supabase
      .from('documents')
      .select('id, original_name, mime_type, uploaded_at, checklist_items(doc_type), bank_imports(id)')
      .eq('client_id', clientId)
      .order('uploaded_at', { ascending: false })
      .limit(100)
    setDocs(
      ((d.data as any[]) ?? []).map((x) => ({
        ...x,
        checklist_items: one(x.checklist_items),
        bank_imports: Array.isArray(x.bank_imports) ? x.bank_imports : [],
      }))
    )
  }, [clientId])

  useEffect(() => {
    load()
  }, [load])

  async function readStatement(d: DocRow) {
    setError('')
    setMessage('')
    setBusy(d.id)
    const { data: s } = await supabase.auth.getSession()
    const res = await fetch('/api/bank/read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.session?.access_token ?? ''}` },
      body: JSON.stringify({ documentId: d.id }),
    })
    const j = await res.json().catch(() => ({ ok: false, error: 'Unexpected response.' }))
    setBusy(null)
    if (!j.ok) {
      setError(`${d.original_name}: ${j.error}`)
      return
    }
    setMessage(`Read ${j.rows} transactions.` + (j.note ? ' ' + j.note : ' The statement adds up.'))
    load()
  }

  if (!practice) return <p className="p-10">Loading...</p>

  const readable = docs.filter(
    (d) =>
      READABLE.includes(d.mime_type ?? '') &&
      d.bank_imports.length === 0 &&
      (showAll || d.checklist_items?.doc_type === 'bank_statement')
  )

  return (
    <main className="max-w-5xl mx-auto p-8 space-y-6">
      <h1 className="text-xl font-semibold">Bank statements</h1>
      {message && <p className="text-green-700 text-sm">{message}</p>}
      {error && <p className="text-red-600 text-sm">{error}</p>}

      <div className="bg-white rounded-xl shadow p-6">
        <label className="text-xs text-gray-500 block mb-1">Client</label>
        <select
          className="border rounded-lg p-2 bg-white w-full max-w-sm"
          value={clientId}
          onChange={(e) => {
            setClientId(e.target.value)
            setMessage('')
            setError('')
          }}
        >
          <option value="">Choose a client...</option>
          {clients.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
      </div>

      {clientId && (
        <>
          <div className="bg-white rounded-xl shadow p-6 space-y-3">
            <h2 className="font-semibold">Import a CSV or Excel file</h2>
            <p className="text-sm text-gray-500">
              Export the statement from internet banking as CSV or Excel (.xlsx). Choose the sheet and columns, check the preview, and import.
            </p>
            <CsvImport
              practiceId={practice.id}
              clientId={clientId}
              onDone={(m) => {
                setMessage(m)
                load()
              }}
            />
          </div>

          <div className="bg-white rounded-xl shadow p-6 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold">Read an uploaded statement with AI</h2>
              <label className="text-sm text-gray-600 flex items-center gap-2">
                <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
                Show all files
              </label>
            </div>
            {readable.length === 0 && (
              <p className="text-sm text-gray-500">
                No unread statements. Statements the client uploads against a "Bank statement" checklist item appear here.
              </p>
            )}
            {readable.map((d) => (
              <div key={d.id} className="flex items-center justify-between border-b last:border-0 py-2 text-sm">
                <div>
                  <p className="font-medium">{d.original_name}</p>
                  <p className="text-xs text-gray-400">Uploaded {d.uploaded_at.slice(0, 10)}</p>
                </div>
                <button
                  onClick={() => readStatement(d)}
                  disabled={busy !== null}
                  className="bg-blue-600 text-white rounded-lg px-3 py-2 disabled:opacity-50"
                >
                  {busy === d.id ? 'Reading...' : 'Read with AI'}
                </button>
              </div>
            ))}
          </div>

          <div className="bg-white rounded-xl shadow overflow-x-auto">
            <h2 className="font-semibold p-6 pb-2">Imports for this client</h2>
            <table className="w-full text-sm">
              <thead className="text-left text-gray-500 border-b">
                <tr>
                  <th className="p-3">Source</th>
                  <th className="p-3">File</th>
                  <th className="p-3">Period</th>
                  <th className="p-3">Rows</th>
                  <th className="p-3">Opening</th>
                  <th className="p-3">Closing</th>
                  <th className="p-3">Check</th>
                  <th className="p-3"></th>
                </tr>
              </thead>
              <tbody>
                {imports.length === 0 && (
                  <tr><td colSpan={8} className="p-6 text-center text-gray-500">No imports yet.</td></tr>
                )}
                {imports.map((x) => (
                  <tr key={x.id} className="border-b last:border-0">
                    <td className="p-3 uppercase">{x.source}</td>
                    <td className="p-3">{x.file_name}{x.bank_name ? ` (${x.bank_name})` : ''}</td>
                    <td className="p-3">{x.statement_start} to {x.statement_end}</td>
                    <td className="p-3">{x.row_count}</td>
                    <td className="p-3">{money(x.opening_balance)}</td>
                    <td className="p-3">{money(x.closing_balance)}</td>
                    <td className="p-3">
                      {x.reconciles === true && <span className="text-green-700">Adds up</span>}
                      {x.reconciles === false && <span className="text-red-700">Does not add up</span>}
                      {x.reconciles === null && <span className="text-gray-500">Not checked</span>}
                    </td>
                    <td className="p-3 text-right">
                      <Link href={`/bank/${x.id}`} className="text-blue-600">View</Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </main>
  )
}
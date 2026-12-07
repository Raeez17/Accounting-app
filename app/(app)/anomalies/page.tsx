'use client'
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'
import { detectAnomalies } from '@/lib/anomaly'

type Row = {
  id: string
  client_id: string
  kind: string
  severity: string
  message: string
  status: string
  note: string | null
  created_at: string
  import_id: string | null
  clients: { name: string } | null
  extracted_items: { document_id: string } | null
}

const KIND: Record<string, string> = {
  unusual_amount: 'Unusual amount',
  duplicate_payment: 'Possible double payment',
  missing_recurring: 'Expected item missing',
  balance_mismatch: 'Balance mismatch',
  statement_gap: 'Statement gap',
}
const SEV: Record<string, string> = {
  high: 'bg-red-100 text-red-800',
  medium: 'bg-amber-100 text-amber-800',
  info: 'bg-gray-100 text-gray-700',
}
const RANK: Record<string, number> = { high: 0, medium: 1, info: 2 }

const one = (v: any) => (Array.isArray(v) ? v[0] ?? null : v ?? null)

async function fetchAll<R>(make: (from: number, to: number) => any): Promise<R[]> {
  const out: R[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await make(from, from + 999)
    if (error) throw new Error(error.message)
    out.push(...((data as R[]) ?? []))
    if (!data || data.length < 1000) break
  }
  return out
}

const chunk = <T,>(a: T[], n: number) => {
  const out: T[][] = []
  for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n))
  return out
}

export default function AnomaliesPage() {
  const practice = usePractice()
  const [clients, setClients] = useState<{ id: string; name: string }[]>([])
  const [clientId, setClientId] = useState('')
  const [rows, setRows] = useState<Row[]>([])
  const [tab, setTab] = useState<'open' | 'dismissed' | 'resolved'>('open')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  useEffect(() => {
    if (!practice) return
    supabase
      .from('clients')
      .select('id, name')
      .eq('active', true)
      .order('name')
      .then(({ data }) => setClients(data ?? []))
  }, [practice])

  const load = useCallback(async () => {
    let q: any = supabase
      .from('anomalies')
      .select('id, client_id, kind, severity, message, status, note, created_at, import_id, clients(name), extracted_items(document_id)')
      .order('created_at', { ascending: false })
      .limit(500)
    if (clientId) q = q.eq('client_id', clientId)
    const { data, error } = await q
    if (error) {
      setError(error.message)
      return
    }
    setRows(((data as any[]) ?? []).map((r) => ({ ...r, clients: one(r.clients), extracted_items: one(r.extracted_items) })))
  }, [clientId])

  useEffect(() => {
    if (practice) load()
  }, [practice, load])

  async function runFor(cid: string) {
    if (!practice) throw new Error('Not ready yet.')
    const today = new Date().toISOString().slice(0, 10)

    const raw = await fetchAll<any>((f, t) =>
      supabase
        .from('bank_transactions')
        .select('id, txn_date, description, amount, import_id')
        .eq('client_id', cid)
        .order('txn_date')
        .order('id')
        .range(f, t)
    )
    const imps = await fetchAll<any>((f, t) =>
      supabase
        .from('bank_imports')
        .select('id, statement_start, statement_end, opening_balance, closing_balance, reconciles, account_label')
        .eq('client_id', cid)
        .order('id')
        .range(f, t)
    )
    const docs = await fetchAll<any>((f, t) =>
      supabase
        .from('extracted_items')
        .select('id, supplier, document_date, total')
        .eq('client_id', cid)
        .eq('status', 'approved')
        .neq('doc_type', 'bank_statement')
        .not('total', 'is', null)
        .order('id')
        .range(f, t)
    )

    // Transactions from a statement that does not add up are not trusted
    const bad = new Set(imps.filter((i) => i.reconciles === false).map((i) => i.id))
    const num = (v: any) => (v === null || v === undefined ? null : Number(v))

    const findings = detectAnomalies({
      txns: raw
        .filter((t) => !bad.has(t.import_id))
        .map((t) => ({
          id: t.id,
          import_id: t.import_id,
          txn_date: t.txn_date,
          description: t.description ?? '',
          amount: Number(t.amount),
        })),
      items: docs.map((d) => ({ id: d.id, supplier: d.supplier, document_date: d.document_date, total: Number(d.total) })),
      imports: imps.map((i) => ({
        id: i.id,
        statement_start: i.statement_start,
        statement_end: i.statement_end,
        opening_balance: num(i.opening_balance),
        closing_balance: num(i.closing_balance),
        reconciles: i.reconciles,
        account_label: i.account_label,
      })),
      today,
    })

    const existing = await fetchAll<any>((f, t) =>
      supabase.from('anomalies').select('id, fingerprint, status').eq('client_id', cid).order('id').range(f, t)
    )
    const known = new Set(existing.map((e) => e.fingerprint))
    const found = new Set(findings.map((f) => f.fingerprint))

    const fresh = findings
      .filter((f) => !known.has(f.fingerprint))
      .map((f) => ({
        practice_id: practice.id,
        client_id: cid,
        kind: f.kind,
        severity: f.severity,
        message: f.message,
        fingerprint: f.fingerprint,
        txn_id: f.txn_id ?? null,
        item_id: f.item_id ?? null,
        import_id: f.import_id ?? null,
      }))
    for (const batch of chunk(fresh, 200)) {
      const r = await supabase.from('anomalies').upsert(batch, { onConflict: 'client_id,fingerprint', ignoreDuplicates: true })
      if (r.error) throw new Error(r.error.message)
    }

    const now = new Date().toISOString()
    const reopen = existing.filter((e) => e.status === 'resolved' && found.has(e.fingerprint)).map((e) => e.id)
    const resolve = existing.filter((e) => e.status === 'open' && !found.has(e.fingerprint)).map((e) => e.id)
    for (const ids of chunk(reopen, 100)) {
      const r = await supabase.from('anomalies').update({ status: 'open', updated_at: now }).in('id', ids)
      if (r.error) throw new Error(r.error.message)
    }
    for (const ids of chunk(resolve, 100)) {
      const r = await supabase.from('anomalies').update({ status: 'resolved', updated_at: now }).in('id', ids)
      if (r.error) throw new Error(r.error.message)
    }

    return { added: fresh.length, resolved: resolve.length, reopened: reopen.length }
  }

  async function run(all: boolean) {
    setError('')
    setMessage('')
    setBusy(true)
    try {
      const targets = all ? clients : clients.filter((c) => c.id === clientId)
      let added = 0
      let resolved = 0
      for (let i = 0; i < targets.length; i++) {
        setProgress(`Checking ${i + 1} of ${targets.length}...`)
        const r = await runFor(targets[i].id)
        added += r.added + r.reopened
        resolved += r.resolved
      }
      setMessage(`Checks complete: ${added} new or reopened, ${resolved} resolved.`)
      await load()
    } catch (e: any) {
      setError('Checks failed: ' + e.message)
    }
    setProgress('')
    setBusy(false)
  }

  async function audit(action: string, id: string) {
    if (!practice) return
    const { data: u } = await supabase.auth.getUser()
    await supabase.from('audit_log').insert({
      practice_id: practice.id,
      user_id: u.user?.id ?? null,
      action,
      entity: 'anomaly',
      entity_id: id,
    })
  }

  async function dismiss(r: Row) {
    const note = window.prompt('Why is this fine? (optional)')
    if (note === null) return
    const { data: u } = await supabase.auth.getUser()
    const { error } = await supabase
      .from('anomalies')
      .update({ status: 'dismissed', note: note.trim() || null, decided_by: u.user?.id ?? null, updated_at: new Date().toISOString() })
      .eq('id', r.id)
    if (error) {
      setError(error.message)
      return
    }
    await audit('dismiss', r.id)
    load()
  }

  async function reopen(r: Row) {
    const { error } = await supabase
      .from('anomalies')
      .update({ status: 'open', note: null, updated_at: new Date().toISOString() })
      .eq('id', r.id)
    if (error) {
      setError(error.message)
      return
    }
    await audit('reopen', r.id)
    load()
  }

  if (!practice) return <p className="p-10">Loading...</p>

  const count = (s: string) => rows.filter((r) => r.status === s).length
  const visible = rows
    .filter((r) => r.status === tab)
    .sort((a, b) => (RANK[a.severity] ?? 9) - (RANK[b.severity] ?? 9))
  const high = rows.filter((r) => r.status === 'open' && r.severity === 'high').length

  const linkFor = (r: Row) =>
    r.extracted_items?.document_id
      ? { href: `/review/${r.extracted_items.document_id}`, label: 'Open document' }
      : r.import_id
      ? { href: `/bank/${r.import_id}`, label: 'Open statement' }
      : { href: `/clients/${r.client_id}`, label: 'Open client' }

  return (
    <main className="max-w-6xl mx-auto p-8 space-y-6">
      <h1 className="text-xl font-semibold">Anomalies</h1>
      {message && <p className="text-green-700 text-sm">{message}</p>}
      {error && <p className="text-red-600 text-sm">{error}</p>}

      <div className="bg-white rounded-xl shadow p-6 flex flex-wrap items-end gap-4">
        <div>
          <label className="text-xs text-gray-500 block mb-1">Client</label>
          <select
            className="border rounded-lg p-2 bg-white w-64"
            value={clientId}
            onChange={(e) => {
              setClientId(e.target.value)
              setMessage('')
              setError('')
            }}
          >
            <option value="">All clients</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </div>
        <button
          onClick={() => run(false)}
          disabled={busy || !clientId}
          className="bg-blue-600 text-white rounded-lg px-4 py-2 text-sm disabled:opacity-50"
        >
          Run checks for this client
        </button>
        <button
          onClick={() => run(true)}
          disabled={busy || clients.length === 0}
          className="border rounded-lg px-4 py-2 text-sm bg-white disabled:opacity-50"
        >
          Run for all clients
        </button>
        {progress && <span className="text-sm text-gray-500">{progress}</span>}
      </div>

      <div className="grid sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-xl shadow p-5">
          <p className="text-sm text-gray-500">Open</p>
          <p className="text-2xl font-semibold">{count('open')}</p>
        </div>
        <div className="bg-white rounded-xl shadow p-5">
          <p className="text-sm text-gray-500">High priority</p>
          <p className="text-2xl font-semibold">{high}</p>
        </div>
        <div className="bg-white rounded-xl shadow p-5">
          <p className="text-sm text-gray-500">Dismissed</p>
          <p className="text-2xl font-semibold">{count('dismissed')}</p>
        </div>
      </div>

      <div className="flex gap-2">
        {(['open', 'dismissed', 'resolved'] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={
              'px-4 py-2 rounded-lg text-sm capitalize ' +
              (tab === t ? 'bg-blue-600 text-white' : 'bg-white border text-gray-700')
            }
          >
            {t} ({count(t)})
          </button>
        ))}
      </div>

      <div className="bg-white rounded-xl shadow overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-gray-500 border-b">
            <tr>
              <th className="p-3">Client</th>
              <th className="p-3">Type</th>
              <th className="p-3">What we noticed</th>
              <th className="p-3"></th>
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 && (
              <tr><td colSpan={4} className="p-6 text-center text-gray-500">
                {tab === 'open' ? 'Nothing open. Run the checks to look again.' : 'Nothing here.'}
              </td></tr>
            )}
            {visible.map((r) => {
              const l = linkFor(r)
              return (
                <tr key={r.id} className="border-b last:border-0 align-top">
                  <td className="p-3 font-medium whitespace-nowrap">
                    <Link href={`/clients/${r.client_id}`} className="text-blue-600">{r.clients?.name}</Link>
                  </td>
                  <td className="p-3 whitespace-nowrap">
                    <span className={'px-2 py-1 rounded-full text-xs ' + (SEV[r.severity] ?? '')}>
                      {KIND[r.kind] ?? r.kind}
                    </span>
                  </td>
                  <td className="p-3">
                    {r.message}
                    {r.note && <div className="text-xs text-gray-500 mt-1">Note: {r.note}</div>}
                  </td>
                  <td className="p-3 text-right whitespace-nowrap">
                    <Link href={l.href} className="text-blue-600 mr-3">{l.label}</Link>
                    {r.status === 'open' && (
                      <button onClick={() => dismiss(r)} className="text-gray-600">Dismiss</button>
                    )}
                    {r.status === 'dismissed' && (
                      <button onClick={() => reopen(r)} className="text-gray-600">Reopen</button>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-gray-400">
        These are prompts to look, not conclusions. If a client has more than one bank account, set an account label on
        each import (open the import from the Bank page) so balances are only compared within the same account.
      </p>
    </main>
  )
}
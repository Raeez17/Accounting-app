'use client'
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'
import { runMatch } from '@/lib/reconcile'

type T = { id: string; txn_date: string; description: string; amount: number; import_reconciles: boolean | null }
type It = { id: string; document_id: string; supplier: string | null; document_date: string | null; total: number }
type M = { transaction_id: string; extracted_item_id: string | null; state: string; reason: string | null; item: It | null }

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

const TABS = [
  { key: 'unmatched', label: 'No document' },
  { key: 'probable', label: 'To check' },
  { key: 'matched', label: 'Matched' },
  { key: 'ignored', label: 'Set aside' },
]

export default function ReconcilePage() {
  const practice = usePractice()
  const [clients, setClients] = useState<{ id: string; name: string }[]>([])
  const [clientId, setClientId] = useState('')
  const [txns, setTxns] = useState<T[]>([])
  const [matches, setMatches] = useState<M[]>([])
  const [items, setItems] = useState<It[]>([])
  const [rejections, setRejections] = useState<Set<string>>(new Set())
  const [tab, setTab] = useState('unmatched')
  const [month, setMonth] = useState('')
  const [dir, setDir] = useState('all')
  const [linkFor, setLinkFor] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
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
    if (!clientId) {
      setTxns([])
      setMatches([])
      setItems([])
      setRejections(new Set())
      return
    }
    try {
      const t = await fetchAll<any>((f, to) =>
        supabase
          .from('bank_transactions')
          .select('id, txn_date, description, amount, bank_imports(reconciles)')
          .eq('client_id', clientId)
          .order('txn_date')
          .order('id')
          .range(f, to)
      )
      setTxns(
        t.map((x) => ({
          id: x.id,
          txn_date: x.txn_date,
          description: x.description,
          amount: Number(x.amount),
          import_reconciles: one(x.bank_imports)?.reconciles ?? null,
        }))
      )

      const m = await fetchAll<any>((f, to) =>
        supabase
          .from('txn_matches')
          .select('transaction_id, extracted_item_id, state, reason, extracted_items(id, document_id, supplier, total, document_date)')
          .eq('client_id', clientId)
          .order('transaction_id')
          .range(f, to)
      )
      setMatches(
        m.map((x) => {
          const it = one(x.extracted_items)
          return {
            transaction_id: x.transaction_id,
            extracted_item_id: x.extracted_item_id,
            state: x.state,
            reason: x.reason,
            item: it ? { ...it, total: Number(it.total) } : null,
          }
        })
      )

      const i = await fetchAll<any>((f, to) =>
        supabase
          .from('extracted_items')
          .select('id, document_id, supplier, document_date, total')
          .eq('client_id', clientId)
          .eq('status', 'approved')
          .neq('doc_type', 'bank_statement')
          .not('total', 'is', null)
          .order('id')
          .range(f, to)
      )
      setItems(i.map((x) => ({ ...x, total: Number(x.total) })))

      const r = await fetchAll<any>((f, to) =>
        supabase
          .from('match_rejections')
          .select('transaction_id, extracted_item_id')
          .eq('client_id', clientId)
          .order('transaction_id')
          .range(f, to)
      )
      setRejections(new Set(r.map((x) => `${x.transaction_id}|${x.extracted_item_id}`)))
    } catch (e: any) {
      setError(e.message)
    }
  }, [clientId])

  useEffect(() => {
    load()
  }, [load])

  const matchBy = useMemo(() => {
    const o: Record<string, M> = {}
    for (const m of matches) o[m.transaction_id] = m
    return o
  }, [matches])

  const usedFinal = useMemo(
    () => new Set(matches.filter((m) => (m.state === 'matched' || m.state === 'confirmed') && m.extracted_item_id).map((m) => m.extracted_item_id as string)),
    [matches]
  )
  const usedAny = useMemo(
    () => new Set(matches.filter((m) => m.extracted_item_id).map((m) => m.extracted_item_id as string)),
    [matches]
  )

  const bucket = (t: T) => {
    const s = matchBy[t.id]?.state
    if (!s) return 'unmatched'
    if (s === 'probable') return 'probable'
    if (s === 'matched' || s === 'confirmed') return 'matched'
    return 'ignored'
  }

  const counts = { unmatched: 0, probable: 0, matched: 0, ignored: 0 } as Record<string, number>
  let unmatchedOut = 0
  let heldBack = 0
  for (const t of txns) {
    const b = bucket(t)
    counts[b]++
    if (b === 'unmatched') {
      if (t.amount < 0) unmatchedOut += -t.amount
      if (t.import_reconciles === false) heldBack++
    }
  }

  const visible = txns.filter((t) => {
    if (bucket(t) !== tab) return false
    if (month && !t.txn_date.startsWith(month)) return false
    if (dir === 'out' && t.amount >= 0) return false
    if (dir === 'in' && t.amount <= 0) return false
    return true
  })

  const withoutPayment = items.filter((i) => !usedAny.has(i.id))

  async function audit(action: string, entityId: string) {
    if (!practice) return
    const { data: u } = await supabase.auth.getUser()
    await supabase.from('audit_log').insert({
      practice_id: practice.id,
      user_id: u.user?.id ?? null,
      action,
      entity: 'txn_match',
      entity_id: entityId,
    })
  }

  async function runMatching() {
    if (!practice || !clientId) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const locked = new Set(matches.filter((m) => m.state === 'confirmed' || m.state === 'no_document').map((m) => m.transaction_id))
      const usedByLocked = new Set(
        matches.filter((m) => m.state === 'confirmed' && m.extracted_item_id).map((m) => m.extracted_item_id as string)
      )
      const eligible = txns.filter((t) => !locked.has(t.id) && t.import_reconciles !== false)
      const skipped = txns.filter((t) => !locked.has(t.id) && t.import_reconciles === false).length

      const out = runMatch({
        transactions: eligible.map((t) => ({ id: t.id, txn_date: t.txn_date, description: t.description, amount: t.amount })),
        items: items.filter((i) => !usedByLocked.has(i.id)),
        rejected: rejections,
      })

      const del = await supabase
        .from('txn_matches')
        .delete()
        .eq('client_id', clientId)
        .in('state', ['matched', 'probable', 'ignored'])
      if (del.error) throw new Error(del.error.message)

      for (let i = 0; i < out.length; i += 500) {
        const batch = out.slice(i, i + 500).map((m) => ({ ...m, practice_id: practice.id, client_id: clientId }))
        const ins = await supabase.from('txn_matches').insert(batch)
        if (ins.error) throw new Error(ins.error.message)
      }

      const run = await supabase
        .from('recon_runs')
        .upsert(
          { client_id: clientId, practice_id: practice.id, ran_at: new Date().toISOString() },
          { onConflict: 'client_id' }
        )
      if (run.error) throw new Error(run.error.message)

      const n = (s: string) => out.filter((m) => m.state === s).length
      setMessage(
        `Matched ${n('matched')} automatically, ${n('probable')} need a check, ${n('ignored')} set aside.` +
          (skipped > 0 ? ` ${skipped} transactions were left out because their statement does not add up.` : '')
      )
      setTab(n('probable') > 0 ? 'probable' : 'unmatched')
      await load()
    } catch (e: any) {
      setError('Matching failed: ' + e.message)
    }
    setBusy(false)
  }

  async function upsertMatch(t: T, itemId: string | null, state: 'confirmed' | 'no_document') {
    if (!practice) return
    setError('')
    const { data: u } = await supabase.auth.getUser()
    const { error } = await supabase.from('txn_matches').upsert(
      {
        transaction_id: t.id,
        practice_id: practice.id,
        client_id: clientId,
        extracted_item_id: itemId,
        state,
        score: null,
        reason: state === 'no_document' ? 'Marked as needing no document' : 'Linked by a reviewer',
        decided_by: u.user?.id ?? null,
      },
      { onConflict: 'transaction_id' }
    )
    if (error) {
      setError(error.message)
      return
    }
    await audit(state === 'no_document' ? 'no_document' : 'link', t.id)
    setLinkFor(null)
    load()
  }

  async function confirmProbable(t: T) {
    setError('')
    const { data: u } = await supabase.auth.getUser()
    const { error } = await supabase
      .from('txn_matches')
      .update({ state: 'confirmed', reason: 'Confirmed by a reviewer', decided_by: u.user?.id ?? null })
      .eq('transaction_id', t.id)
    if (error) {
      setError(error.message)
      return
    }
    await audit('confirm', t.id)
    load()
  }

  // Remove a match. For automatic proposals, remember it so it is not proposed again.
  async function removeMatch(t: T, rememberRejection: boolean) {
    if (!practice) return
    setError('')
    const m = matchBy[t.id]
    if (rememberRejection && m?.extracted_item_id) {
      await supabase.from('match_rejections').upsert(
        { transaction_id: t.id, extracted_item_id: m.extracted_item_id, practice_id: practice.id, client_id: clientId },
        { onConflict: 'transaction_id,extracted_item_id', ignoreDuplicates: true }
      )
    }
    const { error } = await supabase.from('txn_matches').delete().eq('transaction_id', t.id)
    if (error) {
      setError(error.message)
      return
    }
    await audit(rememberRejection ? 'reject' : 'unlink', t.id)
    load()
  }

  if (!practice) return <p className="p-10">Loading...</p>

  const money = (n: number) => n.toFixed(2)
  const btn = 'text-blue-600 mr-3'

  return (
    <main className="max-w-6xl mx-auto p-8 space-y-6">
      <h1 className="text-xl font-semibold">Reconciliation</h1>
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
              setLinkFor(null)
            }}
          >
            <option value="">Choose a client...</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </div>
        <button
          onClick={runMatching}
          disabled={!clientId || busy || txns.length === 0}
          className="bg-blue-600 text-white rounded-lg px-4 py-2 text-sm disabled:opacity-50"
        >
          {busy ? 'Matching...' : 'Run matching'}
        </button>
        {clientId && (
          <p className="text-sm text-gray-500">
            {txns.length} transactions · {items.length} approved documents
          </p>
        )}
      </div>

      {clientId && txns.length === 0 && (
        <p className="text-sm text-gray-500">
          This client has no bank transactions yet. Import a statement on the <Link href="/bank" className="text-blue-600">Bank</Link> page.
        </p>
      )}

      {clientId && txns.length > 0 && (
        <>
          <div className="grid sm:grid-cols-4 gap-4">
            <div className="bg-white rounded-xl shadow p-5">
              <p className="text-sm text-gray-500">Matched</p>
              <p className="text-2xl font-semibold">{counts.matched}</p>
            </div>
            <div className="bg-white rounded-xl shadow p-5">
              <p className="text-sm text-gray-500">To check</p>
              <p className="text-2xl font-semibold">{counts.probable}</p>
            </div>
            <div className="bg-white rounded-xl shadow p-5">
              <p className="text-sm text-gray-500">No document</p>
              <p className="text-2xl font-semibold">{counts.unmatched}</p>
              <p className="text-xs text-gray-400">Money out: {money(unmatchedOut)}</p>
            </div>
            <div className="bg-white rounded-xl shadow p-5">
              <p className="text-sm text-gray-500">Set aside</p>
              <p className="text-2xl font-semibold">{counts.ignored}</p>
            </div>
          </div>

          {heldBack > 0 && (
            <p className="text-sm bg-amber-50 text-amber-900 rounded-lg p-3">
              {heldBack} transactions come from a statement that does not add up, so they are not matched. Fix or re-import that statement on the Bank page.
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3">
            {TABS.map((x) => (
              <button
                key={x.key}
                onClick={() => setTab(x.key)}
                className={
                  'px-4 py-2 rounded-lg text-sm ' +
                  (tab === x.key ? 'bg-blue-600 text-white' : 'bg-white border text-gray-700')
                }
              >
                {x.label} ({counts[x.key]})
              </button>
            ))}
            <input
              type="month"
              className="border rounded-lg p-2 bg-white text-sm"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
            />
            <select className="border rounded-lg p-2 bg-white text-sm" value={dir} onChange={(e) => setDir(e.target.value)}>
              <option value="all">Money in and out</option>
              <option value="out">Money out only</option>
              <option value="in">Money in only</option>
            </select>
          </div>

          <div className="bg-white rounded-xl shadow overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-gray-500 border-b">
                <tr>
                  <th className="p-3">Date</th>
                  <th className="p-3">Description</th>
                  <th className="p-3">Amount</th>
                  <th className="p-3">Matched document</th>
                  <th className="p-3"></th>
                </tr>
              </thead>
              <tbody>
                {visible.length === 0 && (
                  <tr><td colSpan={5} className="p-6 text-center text-gray-500">Nothing here.</td></tr>
                )}
                {visible.map((t) => {
                  const m = matchBy[t.id]
                  const options = items.filter(
                    (i) => !usedFinal.has(i.id) && Math.abs(Math.abs(t.amount) - i.total) <= 0.01
                  )
                  return (
                    <Fragment key={t.id}>
                      <tr className="border-b last:border-0 align-top">
                        <td className="p-3 whitespace-nowrap">{t.txn_date}</td>
                        <td className="p-3">
                          {t.description}
                          {t.import_reconciles === false && (
                            <div className="text-xs text-amber-700">Statement does not add up</div>
                          )}
                        </td>
                        <td className={'p-3 whitespace-nowrap ' + (t.amount < 0 ? 'text-red-700' : 'text-green-700')}>
                          {money(t.amount)}
                        </td>
                        <td className="p-3">
                          {m?.item && (
                            <Link href={`/review/${m.item.document_id}`} className="text-blue-600">
                              {m.item.supplier ?? 'Document'} · {m.item.document_date ?? 'no date'} · {money(m.item.total)}
                            </Link>
                          )}
                          {m?.reason && <div className="text-xs text-gray-500">{m.reason}</div>}
                        </td>
                        <td className="p-3 text-right whitespace-nowrap">
                          {!m && (
                            <>
                              <button onClick={() => setLinkFor(linkFor === t.id ? null : t.id)} className={btn}>Link document</button>
                              <button onClick={() => upsertMatch(t, null, 'no_document')} className="text-gray-600">No document needed</button>
                            </>
                          )}
                          {m?.state === 'probable' && (
                            <>
                              <button onClick={() => confirmProbable(t)} className={btn}>Confirm</button>
                              <button onClick={() => removeMatch(t, true)} className="text-red-600 mr-3">Reject</button>
                              <button onClick={() => setLinkFor(linkFor === t.id ? null : t.id)} className="text-gray-600">Other document</button>
                            </>
                          )}
                          {m?.state === 'matched' && (
                            <button onClick={() => removeMatch(t, true)} className="text-red-600">Unlink</button>
                          )}
                          {m?.state === 'confirmed' && (
                            <button onClick={() => removeMatch(t, false)} className="text-red-600">Unlink</button>
                          )}
                          {m?.state === 'no_document' && (
                            <button onClick={() => removeMatch(t, false)} className="text-gray-600">Undo</button>
                          )}
                        </td>
                      </tr>
                      {linkFor === t.id && (
                        <tr className="border-b bg-gray-50">
                          <td colSpan={5} className="p-3 text-sm">
                            {options.length === 0 ? (
                              <span className="text-gray-500">
                                No approved document has exactly this amount. Part payments are not supported yet.
                              </span>
                            ) : (
                              <select
                                className="border rounded-lg p-2 bg-white"
                                defaultValue=""
                                onChange={(e) => e.target.value && upsertMatch(t, e.target.value, 'confirmed')}
                              >
                                <option value="">Choose a document...</option>
                                {options.map((i) => (
                                  <option key={i.id} value={i.id}>
                                    {i.supplier ?? 'Unknown'} · {i.document_date ?? 'no date'} · {money(i.total)}
                                  </option>
                                ))}
                              </select>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>

          <div className="bg-white rounded-xl shadow p-6 space-y-2">
            <h2 className="font-semibold">Approved documents with no payment found ({withoutPayment.length})</h2>
            <p className="text-sm text-gray-500">
              Normal for unpaid invoices, payments from another account, or dates the imported statements do not cover.
            </p>
            {withoutPayment.slice(0, 50).map((i) => (
              <p key={i.id} className="text-sm">
                <Link href={`/review/${i.document_id}`} className="text-blue-600">
                  {i.supplier ?? 'Unknown'} · {i.document_date ?? 'no date'} · {money(i.total)}
                </Link>
              </p>
            ))}
          </div>
        </>
      )}
    </main>
  )
}
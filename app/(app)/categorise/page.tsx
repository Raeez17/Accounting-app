'use client'
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'
import { Dir, Rule, norm, suggest } from '@/lib/categorise'
import { payeeKey } from '@/lib/anomaly'

type Cat = { id: string; name: string; kind: string; active: boolean }
type T = { id: string; txn_date: string; description: string; amount: number; bad: boolean }
type Assign = { category_id: string; source: string }

const one = (v: any) => (Array.isArray(v) ? v[0] ?? null : v ?? null)
const chunk = <T,>(a: T[], n: number) => {
  const out: T[][] = []
  for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n))
  return out
}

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

function monthRange(m: string): [string, string] {
  const [y, mo] = m.split('-').map(Number)
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate()
  return [`${m}-01`, `${m}-${String(last).padStart(2, '0')}`]
}

function CatSelect(p: {
  cats: Cat[]
  value: string
  placeholder: string
  onChange: (v: string) => void
}) {
  const groups: [string, string][] = [
    ['income', 'Income'],
    ['expense', 'Expenses'],
    ['other', 'Not income or expense'],
  ]
  return (
    <select
      className="border rounded-lg p-2 bg-white text-sm w-64"
      value={p.value}
      onChange={(e) => p.onChange(e.target.value)}
    >
      <option value="">{p.placeholder}</option>
      {groups.map(([k, label]) => {
        const list = p.cats.filter((c) => c.kind === k && (c.active || c.id === p.value))
        if (list.length === 0) return null
        return (
          <optgroup key={k} label={label}>
            {list.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </optgroup>
        )
      })}
    </select>
  )
}

export default function CategorisePage() {
  const practice = usePractice()
  const [clients, setClients] = useState<{ id: string; name: string }[]>([])
  const [cats, setCats] = useState<Cat[]>([])
  const [rules, setRules] = useState<Rule[]>([])
  const [clientId, setClientId] = useState('')
  const [month, setMonth] = useState('')
  const [dir, setDir] = useState('all')
  const [search, setSearch] = useState('')
  const [tab, setTab] = useState<'todo' | 'done'>('todo')
  const [txns, setTxns] = useState<T[]>([])
  const [assigns, setAssigns] = useState<Record<string, Assign>>({})
  const [ruleFor, setRuleFor] = useState<string | null>(null)
  const [rulePattern, setRulePattern] = useState('')
  const [ruleDir, setRuleDir] = useState<Dir>('any')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const loadSetup = useCallback(async () => {
    const c = await supabase.from('categories').select('id, name, kind, active').order('name')
    if (c.error) setError(c.error.message)
    else setCats((c.data as Cat[]) ?? [])
    const r = await supabase
      .from('category_rules')
      .select('id, pattern, direction, category_id')
      .order('created_at')
    if (r.error) setError(r.error.message)
    else setRules((r.data as Rule[]) ?? [])
  }, [])

  useEffect(() => {
    if (!practice) return
    loadSetup()
    supabase
      .from('clients')
      .select('id, name')
      .eq('active', true)
      .order('name')
      .then(({ data }) => setClients(data ?? []))
  }, [practice, loadSetup])

  const loadTx = useCallback(async () => {
    if (!clientId) {
      setTxns([])
      setAssigns({})
      return
    }
    try {
      const t = await fetchAll<any>((f, to) => {
        let q: any = supabase
          .from('bank_transactions')
          .select('id, txn_date, description, amount, bank_imports(reconciles)')
          .eq('client_id', clientId)
          .neq('amount', 0)
        if (month) {
          const [a, b] = monthRange(month)
          q = q.gte('txn_date', a).lte('txn_date', b)
        }
        return q.order('txn_date').order('id').range(f, to)
      })
      setTxns(
        t.map((x) => ({
          id: x.id,
          txn_date: x.txn_date,
          description: x.description ?? '',
          amount: Number(x.amount),
          bad: one(x.bank_imports)?.reconciles === false,
        }))
      )
      const a = await fetchAll<any>((f, to) =>
        supabase
          .from('txn_categories')
          .select('transaction_id, category_id, source')
          .eq('client_id', clientId)
          .order('transaction_id')
          .range(f, to)
      )
      const m: Record<string, Assign> = {}
      for (const x of a) m[x.transaction_id] = { category_id: x.category_id, source: x.source }
      setAssigns(m)
    } catch (e: any) {
      setError(e.message)
    }
  }, [clientId, month])

  useEffect(() => {
    loadTx()
  }, [loadTx])

  const activeIds = useMemo(() => new Set(cats.filter((c) => c.active).map((c) => c.id)), [cats])
  const catName = useMemo(() => Object.fromEntries(cats.map((c) => [c.id, c.name])), [cats])

  const suggestions = useMemo(() => {
    const o: Record<string, Rule> = {}
    for (const t of txns) {
      if (assigns[t.id]) continue
      const r = suggest(t.description, t.amount, rules, activeIds)
      if (r) o[t.id] = r
    }
    return o
  }, [txns, assigns, rules, activeIds])

  const q = norm(search)
  const visible = txns.filter((t) => {
    if ((tab === 'done') !== !!assigns[t.id]) return false
    if (dir === 'out' && t.amount >= 0) return false
    if (dir === 'in' && t.amount <= 0) return false
    if (q && !norm(t.description).includes(q)) return false
    return true
  })

  const doneCount = txns.filter((t) => assigns[t.id]).length
  const todoCount = txns.length - doneCount
  const suggestedCount = Object.keys(suggestions).length
  const acceptable = tab === 'todo' ? visible.filter((t) => suggestions[t.id]) : []

  async function audit(action: string, entityId: string | null, details: object) {
    if (!practice) return
    const { data: u } = await supabase.auth.getUser()
    await supabase.from('audit_log').insert({
      practice_id: practice.id,
      user_id: u.user?.id ?? null,
      action,
      entity: 'bank_transaction',
      entity_id: entityId,
      details,
    })
  }

  async function save(t: T, categoryId: string, source: 'manual' | 'rule', ruleId: string | null) {
    if (!practice) return
    setError('')
    setMessage('')
    const { data: u } = await supabase.auth.getUser()
    const { error } = await supabase.from('txn_categories').upsert(
      {
        transaction_id: t.id,
        practice_id: practice.id,
        client_id: clientId,
        category_id: categoryId,
        source,
        rule_id: ruleId,
        decided_by: u.user?.id ?? null,
      },
      { onConflict: 'transaction_id' }
    )
    if (error) {
      setError(error.message)
      return
    }
    setAssigns((prev) => ({ ...prev, [t.id]: { category_id: categoryId, source } }))
    await audit('categorise', t.id, { category_id: categoryId, source })
  }

  async function clear(t: T) {
    const { error } = await supabase.from('txn_categories').delete().eq('transaction_id', t.id)
    if (error) {
      setError(error.message)
      return
    }
    setAssigns((prev) => {
      const next = { ...prev }
      delete next[t.id]
      return next
    })
    await audit('uncategorise', t.id, {})
  }

  async function acceptAll() {
    if (!practice || acceptable.length === 0) return
    if (
      !confirm(
        `Accept ${acceptable.length} suggested categor${acceptable.length === 1 ? 'y' : 'ies'}? Each line gets the category its rule suggested. You can change any of them afterwards.`
      )
    )
      return
    setError('')
    setMessage('')
    setBusy(true)
    const { data: u } = await supabase.auth.getUser()
    const rows = acceptable.map((t) => ({
      transaction_id: t.id,
      practice_id: practice.id,
      client_id: clientId,
      category_id: suggestions[t.id].category_id,
      source: 'rule' as const,
      rule_id: suggestions[t.id].id,
      decided_by: u.user?.id ?? null,
    }))
    for (const part of chunk(rows, 200)) {
      const r = await supabase.from('txn_categories').upsert(part, { onConflict: 'transaction_id' })
      if (r.error) {
        setBusy(false)
        setError(r.error.message)
        loadTx()
        return
      }
    }
    await audit('categorise_bulk', null, { count: rows.length, client_id: clientId })
    setBusy(false)
    setMessage(`Accepted ${rows.length} suggestion${rows.length === 1 ? '' : 's'}.`)
    loadTx()
  }

  function openRule(t: T) {
    setRuleFor(t.id)
    setRulePattern(payeeKey(t.description) || norm(t.description).slice(0, 30))
    setRuleDir(t.amount < 0 ? 'out' : 'in')
  }

  async function saveRule(t: T) {
    if (!practice) return
    setError('')
    setMessage('')
    const category_id = assigns[t.id]?.category_id
    const pattern = norm(rulePattern)
    if (!category_id) return
    if (pattern.length < 3 || pattern.length > 60) {
      setError('The text to look for needs 3 to 60 letters or numbers.')
      return
    }
    const { error } = await supabase
      .from('category_rules')
      .insert({ practice_id: practice.id, category_id, pattern, direction: ruleDir })
    if (error) {
      setError(error.code === '23505' ? 'A rule with that text and direction already exists.' : error.message)
      return
    }
    setRuleFor(null)
    setMessage('Rule saved. It will suggest this category for matching lines that are not categorised yet.')
    loadSetup()
  }

  if (!practice) return <p className="p-10">Loading...</p>

  const input = 'border rounded-lg p-2 bg-white text-sm'
  const money = (n: number) => n.toFixed(2)

  return (
    <main className="max-w-6xl mx-auto p-8 space-y-6">
      <h1 className="text-xl font-semibold">Categorise bank lines</h1>
      {message && <p className="text-green-700 text-sm">{message}</p>}
      {error && <p className="text-red-600 text-sm">{error}</p>}

      {cats.length === 0 && (
        <p className="text-sm bg-amber-50 text-amber-900 rounded-lg p-3">
          There are no categories yet. Create them on the <Link href="/categories" className="text-blue-600">Categories</Link> page first.
        </p>
      )}

      <div className="bg-white rounded-xl shadow p-6 flex flex-wrap items-end gap-4">
        <div>
          <label className="text-xs text-gray-500 block mb-1">Client</label>
          <select
            className={input + ' w-64'}
            value={clientId}
            onChange={(e) => {
              setClientId(e.target.value)
              setMessage('')
              setError('')
              setRuleFor(null)
            }}
          >
            <option value="">Choose a client...</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="text-xs text-gray-500 block mb-1">Month (optional)</label>
          <input type="month" className={input} value={month} onChange={(e) => setMonth(e.target.value)} />
        </div>
        <div>
          <label className="text-xs text-gray-500 block mb-1">Show</label>
          <select className={input} value={dir} onChange={(e) => setDir(e.target.value)}>
            <option value="all">Money in and out</option>
            <option value="out">Money out only</option>
            <option value="in">Money in only</option>
          </select>
        </div>
        <div>
          <label className="text-xs text-gray-500 block mb-1">Search</label>
          <input className={input + ' w-48'} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Description" />
        </div>
      </div>

      {clientId && txns.length === 0 && (
        <p className="text-sm text-gray-500">
          No bank lines found. Import a statement on the <Link href="/bank" className="text-blue-600">Bank</Link> page, or widen the month.
        </p>
      )}

      {clientId && txns.length > 0 && (
        <>
          <div className="grid sm:grid-cols-4 gap-4">
            <div className="bg-white rounded-xl shadow p-5">
              <p className="text-sm text-gray-500">Bank lines</p>
              <p className="text-2xl font-semibold">{txns.length}</p>
              <p className="text-xs text-gray-400">Zero-amount lines are not shown</p>
            </div>
            <div className="bg-white rounded-xl shadow p-5">
              <p className="text-sm text-gray-500">Categorised</p>
              <p className="text-2xl font-semibold">{Math.round((doneCount / txns.length) * 100)}%</p>
              <p className="text-xs text-gray-400">{doneCount} of {txns.length}</p>
            </div>
            <div className="bg-white rounded-xl shadow p-5">
              <p className="text-sm text-gray-500">Still to do</p>
              <p className="text-2xl font-semibold">{todoCount}</p>
            </div>
            <div className="bg-white rounded-xl shadow p-5">
              <p className="text-sm text-gray-500">Suggestions waiting</p>
              <p className="text-2xl font-semibold">{suggestedCount}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {(['todo', 'done'] as const).map((k) => (
              <button
                key={k}
                onClick={() => setTab(k)}
                className={
                  'px-4 py-2 rounded-lg text-sm ' +
                  (tab === k ? 'bg-blue-600 text-white' : 'bg-white border text-gray-700')
                }
              >
                {k === 'todo' ? `To do (${todoCount})` : `Categorised (${doneCount})`}
              </button>
            ))}
            {tab === 'todo' && (
              <button
                onClick={acceptAll}
                disabled={busy || acceptable.length === 0}
                className="border rounded-lg px-4 py-2 text-sm bg-white disabled:opacity-50"
              >
                {busy ? 'Saving...' : `Accept ${acceptable.length} suggestion${acceptable.length === 1 ? '' : 's'} shown`}
              </button>
            )}
          </div>

          <div className="bg-white rounded-xl shadow overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-gray-500 border-b">
                <tr>
                  <th className="p-3">Date</th>
                  <th className="p-3">Description</th>
                  <th className="p-3">Amount</th>
                  <th className="p-3">Category</th>
                  <th className="p-3"></th>
                </tr>
              </thead>
              <tbody>
                {visible.length === 0 && (
                  <tr><td colSpan={5} className="p-6 text-center text-gray-500">Nothing here.</td></tr>
                )}
                {visible.map((t) => {
                  const a = assigns[t.id]
                  const s = suggestions[t.id]
                  return (
                    <Fragment key={t.id}>
                      <tr className="border-b last:border-0 align-top">
                        <td className="p-3 whitespace-nowrap">{t.txn_date}</td>
                        <td className="p-3">
                          {t.description}
                          {t.bad && <div className="text-xs text-amber-700">Statement does not add up</div>}
                        </td>
                        <td className={'p-3 whitespace-nowrap ' + (t.amount < 0 ? 'text-red-700' : 'text-green-700')}>
                          {money(t.amount)}
                        </td>
                        <td className="p-3 space-y-2">
                          {a ? (
                            <>
                              <CatSelect
                                cats={cats}
                                value={a.category_id}
                                placeholder="Choose..."
                                onChange={(v) => v && v !== a.category_id && save(t, v, 'manual', null)}
                              />
                              <div className="text-xs text-gray-400">
                                {a.source === 'rule' ? 'Accepted from a rule' : 'Chosen by a person'}
                              </div>
                            </>
                          ) : (
                            <>
                              {s && (
                                <div className="text-sm">
                                  Suggested: <span className="font-medium">{catName[s.category_id]}</span>{' '}
                                  <span className="text-xs text-gray-400">(rule: "{s.pattern}")</span>
                                  <button
                                    onClick={() => save(t, s.category_id, 'rule', s.id)}
                                    className="ml-3 text-blue-600"
                                  >
                                    Accept
                                  </button>
                                </div>
                              )}
                              <CatSelect
                                cats={cats}
                                value=""
                                placeholder={s ? 'Choose a different category...' : 'Choose a category...'}
                                onChange={(v) => v && save(t, v, 'manual', null)}
                              />
                            </>
                          )}
                        </td>
                        <td className="p-3 text-right whitespace-nowrap">
                          {a && (
                            <>
                              <button onClick={() => (ruleFor === t.id ? setRuleFor(null) : openRule(t))} className="text-blue-600 mr-4">
                                Make rule
                              </button>
                              <button onClick={() => clear(t)} className="text-gray-600">Clear</button>
                            </>
                          )}
                        </td>
                      </tr>
                      {ruleFor === t.id && a && (
                        <tr className="border-b bg-gray-50">
                          <td colSpan={5} className="p-3 text-sm">
                            <div className="flex flex-wrap items-end gap-3">
                              <div>
                                <label className="text-xs text-gray-500 block mb-1">When the description contains</label>
                                <input className={input + ' w-56'} value={rulePattern} onChange={(e) => setRulePattern(e.target.value)} />
                              </div>
                              <div>
                                <label className="text-xs text-gray-500 block mb-1">Applies to</label>
                                <select className={input} value={ruleDir} onChange={(e) => setRuleDir(e.target.value as Dir)}>
                                  <option value="any">Money in or out</option>
                                  <option value="out">Money out only</option>
                                  <option value="in">Money in only</option>
                                </select>
                              </div>
                              <p className="pb-2">suggest <span className="font-medium">{catName[a.category_id]}</span></p>
                              <button onClick={() => saveRule(t)} className="bg-blue-600 text-white rounded-lg px-4 py-2">Save rule</button>
                              <button onClick={() => setRuleFor(null)} className="text-gray-600 pb-2">Cancel</button>
                            </div>
                            <p className="text-xs text-gray-500 mt-2">
                              A rule only affects lines that are not categorised yet. Lines you have already categorised never change.
                            </p>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </main>
  )
}
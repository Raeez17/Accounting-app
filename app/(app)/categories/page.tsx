'use client'
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'
import { Dir, Kind, STARTER_CATEGORIES, STARTER_RULES, norm } from '@/lib/categorise'

type Cat = { id: string; name: string; kind: Kind; code: string | null; active: boolean }
type RuleRow = { id: string; pattern: string; direction: Dir; category_id: string }

const KIND_LABEL: Record<Kind, string> = {
  income: 'Income',
  expense: 'Expenses',
  other: 'Not income or expense',
}
const DIR_LABEL: Record<Dir, string> = { any: 'Money in or out', in: 'Money in only', out: 'Money out only' }

export default function CategoriesPage() {
  const practice = usePractice()
  const [cats, setCats] = useState<Cat[]>([])
  const [rules, setRules] = useState<RuleRow[]>([])
  const [newName, setNewName] = useState('')
  const [newKind, setNewKind] = useState<Kind>('expense')
  const [newCode, setNewCode] = useState('')
  const [editId, setEditId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [editCode, setEditCode] = useState('')
  const [rPattern, setRPattern] = useState('')
  const [rDir, setRDir] = useState<Dir>('any')
  const [rCat, setRCat] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const load = useCallback(async () => {
    const c = await supabase.from('categories').select('id, name, kind, code, active').order('name')
    if (c.error) setError(c.error.message)
    else setCats((c.data as Cat[]) ?? [])
    const r = await supabase
      .from('category_rules')
      .select('id, pattern, direction, category_id')
      .order('created_at')
    if (r.error) setError(r.error.message)
    else setRules((r.data as RuleRow[]) ?? [])
  }, [])

  useEffect(() => {
    if (practice) load()
  }, [practice, load])

  const nameOf = (id: string) => cats.find((c) => c.id === id)?.name ?? ''

  async function createStarters() {
    if (!practice) return
    setError('')
    setMessage('')
    const ins = await supabase
      .from('categories')
      .insert(STARTER_CATEGORIES.map((c, i) => ({ practice_id: practice.id, name: c.name, kind: c.kind, sort: i })))
      .select('id, name')
    if (ins.error || !ins.data) {
      setError(ins.error?.message ?? 'Could not create the starter categories.')
      return
    }
    const idByName = new Map(ins.data.map((c: any) => [c.name, c.id]))
    const rr = await supabase.from('category_rules').insert(
      STARTER_RULES.filter((r) => idByName.has(r.category)).map((r) => ({
        practice_id: practice.id,
        category_id: idByName.get(r.category),
        pattern: r.pattern,
        direction: r.direction,
      }))
    )
    if (rr.error) setError(rr.error.message)
    else setMessage('Starter categories and a few bank-charge and interest rules created. Edit them to suit this practice.')
    load()
  }

  async function addCategory() {
    if (!practice) return
    setError('')
    setMessage('')
    const name = newName.trim()
    if (!name || name.length > 60) {
      setError('Give the category a name of up to 60 characters.')
      return
    }
    const { error } = await supabase
      .from('categories')
      .insert({ practice_id: practice.id, name, kind: newKind, code: newCode.trim() || null })
    if (error) {
      setError(error.code === '23505' ? 'A category with that name already exists.' : error.message)
      return
    }
    setNewName('')
    setNewCode('')
    load()
  }

  async function saveEdit(id: string) {
    setError('')
    const name = editName.trim()
    if (!name || name.length > 60) {
      setError('Give the category a name of up to 60 characters.')
      return
    }
    const { error } = await supabase
      .from('categories')
      .update({ name, code: editCode.trim() || null })
      .eq('id', id)
    if (error) {
      setError(error.code === '23505' ? 'A category with that name already exists.' : error.message)
      return
    }
    setEditId(null)
    load()
  }

  async function toggleActive(c: Cat) {
    const { error } = await supabase.from('categories').update({ active: !c.active }).eq('id', c.id)
    if (error) setError(error.message)
    else load()
  }

  async function deleteCat(c: Cat) {
    if (!confirm(`Delete "${c.name}" and its rules?`)) return
    setError('')
    const { error } = await supabase.from('categories').delete().eq('id', c.id)
    if (error) {
      setError(
        error.code === '23503'
          ? `"${c.name}" is already used on bank lines, so it cannot be deleted. Archive it instead.`
          : error.message
      )
      return
    }
    load()
  }

  async function addRule() {
    if (!practice) return
    setError('')
    setMessage('')
    const pattern = norm(rPattern)
    if (pattern.length < 3 || pattern.length > 60) {
      setError('The text to look for needs 3 to 60 letters or numbers.')
      return
    }
    if (!rCat) {
      setError('Choose a category for the rule.')
      return
    }
    const { error } = await supabase
      .from('category_rules')
      .insert({ practice_id: practice.id, category_id: rCat, pattern, direction: rDir })
    if (error) {
      setError(error.code === '23505' ? 'A rule with that text and direction already exists.' : error.message)
      return
    }
    setRPattern('')
    load()
  }

  async function deleteRule(id: string) {
    const { error } = await supabase.from('category_rules').delete().eq('id', id)
    if (error) setError(error.message)
    else load()
  }

  if (!practice) return <p className="p-10">Loading...</p>

  const input = 'border rounded-lg p-2 bg-white text-sm'
  const activeCats = cats.filter((c) => c.active)

  return (
    <main className="max-w-5xl mx-auto p-8 space-y-6">
      <h1 className="text-xl font-semibold">Categories and rules</h1>
      {message && <p className="text-green-700 text-sm">{message}</p>}
      {error && <p className="text-red-600 text-sm">{error}</p>}

      {cats.length === 0 && (
        <div className="bg-white rounded-xl shadow p-6 space-y-3">
          <p className="text-sm text-gray-600">
            No categories yet. The starter set is a generic list for a small South African business. It is not an official
            chart of accounts, so have your accountant review it.
          </p>
          <button onClick={createStarters} className="bg-blue-600 text-white rounded-lg px-4 py-2 text-sm">
            Create starter categories
          </button>
        </div>
      )}

      <div className="bg-white rounded-xl shadow p-6 flex flex-wrap items-end gap-3">
        <div>
          <label className="text-xs text-gray-500 block mb-1">New category</label>
          <input className={input + ' w-64'} value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Plant hire" />
        </div>
        <div>
          <label className="text-xs text-gray-500 block mb-1">Kind</label>
          <select className={input} value={newKind} onChange={(e) => setNewKind(e.target.value as Kind)}>
            <option value="income">Income</option>
            <option value="expense">Expense</option>
            <option value="other">Not income or expense</option>
          </select>
        </div>
        <div>
          <label className="text-xs text-gray-500 block mb-1">Code (optional)</label>
          <input className={input + ' w-28'} value={newCode} onChange={(e) => setNewCode(e.target.value)} />
        </div>
        <button onClick={addCategory} className="bg-blue-600 text-white rounded-lg px-4 py-2 text-sm">Add</button>
      </div>

      {(['income', 'expense', 'other'] as Kind[]).map((k) => {
        const list = cats.filter((c) => c.kind === k)
        if (list.length === 0) return null
        return (
          <div key={k} className="bg-white rounded-xl shadow overflow-x-auto">
            <h2 className="font-semibold p-5 pb-2">{KIND_LABEL[k]}</h2>
            <table className="w-full text-sm">
              <tbody>
                {list.map((c) => (
                  <tr key={c.id} className={'border-t ' + (c.active ? '' : 'opacity-50')}>
                    {editId === c.id ? (
                      <>
                        <td className="p-3">
                          <input className={input + ' w-72'} value={editName} onChange={(e) => setEditName(e.target.value)} />
                        </td>
                        <td className="p-3">
                          <input className={input + ' w-24'} value={editCode} onChange={(e) => setEditCode(e.target.value)} placeholder="Code" />
                        </td>
                        <td className="p-3 text-right whitespace-nowrap">
                          <button onClick={() => saveEdit(c.id)} className="text-blue-600 mr-4">Save</button>
                          <button onClick={() => setEditId(null)} className="text-gray-600">Cancel</button>
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="p-3 font-medium">{c.name}{!c.active && <span className="ml-2 text-xs text-gray-500">archived</span>}</td>
                        <td className="p-3 text-gray-500">{c.code}</td>
                        <td className="p-3 text-right whitespace-nowrap">
                          <button
                            onClick={() => {
                              setEditId(c.id)
                              setEditName(c.name)
                              setEditCode(c.code ?? '')
                            }}
                            className="text-blue-600 mr-4"
                          >
                            Edit
                          </button>
                          <button onClick={() => toggleActive(c)} className="text-gray-600 mr-4">
                            {c.active ? 'Archive' : 'Restore'}
                          </button>
                          <button onClick={() => deleteCat(c)} className="text-red-600">Delete</button>
                        </td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      })}
      {cats.length > 0 && (
        <p className="text-xs text-gray-500">
          The kind of a category cannot be changed after it is created, because reports depend on it. To change it, create a
          new category and move the lines across. Archive a category to stop using it without losing past work.
        </p>
      )}

      <div className="bg-white rounded-xl shadow p-6 space-y-4">
        <h2 className="font-semibold">Rules that suggest a category</h2>
        <p className="text-sm text-gray-500">
          A rule suggests a category when the bank description contains its text. Suggestions are never applied until someone
          accepts them. The longest matching text wins, and two equally strong rules for different categories give no suggestion.
        </p>
        <div className="flex flex-wrap items-end gap-3 text-sm">
          <div>
            <label className="text-xs text-gray-500 block mb-1">Description contains</label>
            <input className={input + ' w-56'} value={rPattern} onChange={(e) => setRPattern(e.target.value)} placeholder="e.g. telkom" />
          </div>
          <div>
            <label className="text-xs text-gray-500 block mb-1">Applies to</label>
            <select className={input} value={rDir} onChange={(e) => setRDir(e.target.value as Dir)}>
              <option value="any">Money in or out</option>
              <option value="out">Money out only</option>
              <option value="in">Money in only</option>
            </select>
          </div>
          <div>
            <label className="text-xs text-gray-500 block mb-1">Suggest category</label>
            <select className={input + ' w-64'} value={rCat} onChange={(e) => setRCat(e.target.value)}>
              <option value="">Choose...</option>
              {activeCats.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
          <button onClick={addRule} className="bg-blue-600 text-white rounded-lg px-4 py-2">Add rule</button>
        </div>

        <table className="w-full text-sm">
          <thead className="text-left text-gray-500 border-b">
            <tr><th className="p-2">Contains</th><th className="p-2">Applies to</th><th className="p-2">Suggests</th><th className="p-2"></th></tr>
          </thead>
          <tbody>
            {rules.length === 0 && (
              <tr><td colSpan={4} className="p-4 text-gray-500">No rules yet.</td></tr>
            )}
            {rules.map((r) => (
              <tr key={r.id} className="border-b last:border-0">
                <td className="p-2 font-medium">{r.pattern}</td>
                <td className="p-2">{DIR_LABEL[r.direction]}</td>
                <td className="p-2">{nameOf(r.category_id)}</td>
                <td className="p-2 text-right">
                  <button onClick={() => deleteRule(r.id)} className="text-red-600">Delete</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  )
}
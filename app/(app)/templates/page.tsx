'use client'
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'

const DOC_TYPES: Record<string, string> = {
  bank_statement: 'Bank statement',
  sales_invoices: 'Sales invoices',
  supplier_invoices: 'Supplier invoices',
  receipts: 'Receipts and slips',
  payroll: 'Payroll records',
  loan_statement: 'Loan statement',
  other: 'Other documents',
}

const STARTERS: { name: string; types: string[] }[] = [
  { name: 'Sole trader', types: ['bank_statement', 'sales_invoices', 'receipts'] },
  { name: 'Company with staff', types: ['bank_statement', 'sales_invoices', 'supplier_invoices', 'payroll'] },
  { name: 'Retail', types: ['bank_statement', 'sales_invoices', 'supplier_invoices', 'receipts', 'payroll'] },
]

type Item = { id: string; doc_type: string; label: string; position: number }
type Template = { id: string; name: string; template_items: Item[] }
type ClientRow = { id: string; name: string; template_id: string | null }

export default function TemplatesPage() {
  const practice = usePractice()
  const [templates, setTemplates] = useState<Template[]>([])
  const [clients, setClients] = useState<ClientRow[]>([])
  const [newName, setNewName] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const load = useCallback(async () => {
    const t = await supabase
      .from('checklist_templates')
      .select('id, name, template_items(id, doc_type, label, position)')
      .order('name')
      .order('position', { referencedTable: 'template_items' })
    if (t.error) setError(t.error.message)
    else setTemplates((t.data as any) ?? [])

    const c = await supabase
      .from('clients')
      .select('id, name, template_id')
      .eq('active', true)
      .order('name')
    if (c.error) setError(c.error.message)
    else setClients((c.data as ClientRow[]) ?? [])
  }, [])

  useEffect(() => {
    if (practice) load()
  }, [practice, load])

  async function createTemplate() {
    if (!practice || !newName.trim()) return
    setError('')
    const { error } = await supabase
      .from('checklist_templates')
      .insert({ practice_id: practice.id, name: newName.trim() })
    if (error) setError(error.message)
    else {
      setNewName('')
      load()
    }
  }

  async function createStarters() {
    if (!practice) return
    setError('')
    for (const s of STARTERS) {
      const { data, error } = await supabase
        .from('checklist_templates')
        .insert({ practice_id: practice.id, name: s.name })
        .select('id')
        .single()
      if (error || !data) {
        setError(error?.message ?? 'Could not create template')
        return
      }
      const items = s.types.map((t, i) => ({
        practice_id: practice.id,
        template_id: data.id,
        doc_type: t,
        label: DOC_TYPES[t],
        position: i,
      }))
      const r = await supabase.from('template_items').insert(items)
      if (r.error) {
        setError(r.error.message)
        return
      }
    }
    setMessage('Starter templates created.')
    load()
  }

  async function deleteTemplate(id: string) {
    if (!confirm('Delete this template? Existing checklists are not affected.')) return
    const { error } = await supabase.from('checklist_templates').delete().eq('id', id)
    if (error) setError(error.message)
    else load()
  }

  async function addItem(t: Template, docType: string) {
    if (!practice || !docType) return
    const { error } = await supabase.from('template_items').insert({
      practice_id: practice.id,
      template_id: t.id,
      doc_type: docType,
      label: DOC_TYPES[docType],
      position: t.template_items.length,
    })
    if (error) setError(error.message)
    else load()
  }

  async function deleteItem(id: string) {
    const { error } = await supabase.from('template_items').delete().eq('id', id)
    if (error) setError(error.message)
    else load()
  }

  async function assign(clientId: string, templateId: string) {
    const { error } = await supabase
      .from('clients')
      .update({ template_id: templateId || null })
      .eq('id', clientId)
    if (error) setError(error.message)
    else load()
  }

  async function applyToAll(templateId: string) {
    if (!confirm('Assign this template to ALL active clients?')) return
    const { error } = await supabase
      .from('clients')
      .update({ template_id: templateId })
      .eq('active', true)
    if (error) setError(error.message)
    else {
      setMessage('Template assigned to all active clients.')
      load()
    }
  }

  if (!practice) return <p className="p-10">Loading...</p>

  return (
    <main className="min-h-screen bg-gray-50">
      <header className="bg-white border-b px-8 py-4">
        <Link href="/dashboard" className="text-sm text-blue-600">← Dashboard</Link>
        <h1 className="text-xl font-semibold">Checklist templates</h1>
      </header>

      <section className="p-8 space-y-6">
        {message && <p className="text-green-700 text-sm">{message}</p>}
        {error && <p className="text-red-600 text-sm">{error}</p>}

        <div className="flex gap-3 items-center">
          <input
            className="border rounded-lg p-2 bg-white w-64"
            placeholder="New template name"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
          <button onClick={createTemplate} className="bg-blue-600 text-white rounded-lg px-4 py-2 text-sm">
            Create
          </button>
          {templates.length === 0 && (
            <button onClick={createStarters} className="border rounded-lg px-4 py-2 text-sm bg-white">
              Create 3 starter templates
            </button>
          )}
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {templates.map((t) => (
            <div key={t.id} className="bg-white rounded-xl shadow p-5 space-y-3">
              <div className="flex justify-between items-center">
                <h2 className="font-semibold">{t.name}</h2>
                <div className="flex gap-3 text-sm">
                  <button onClick={() => applyToAll(t.id)} className="text-blue-600">Apply to all clients</button>
                  <button onClick={() => deleteTemplate(t.id)} className="text-red-600">Delete</button>
                </div>
              </div>
              <ul className="text-sm space-y-1">
                {t.template_items.map((i) => (
                  <li key={i.id} className="flex justify-between border-b py-1">
                    <span>{i.label}</span>
                    <button onClick={() => deleteItem(i.id)} className="text-gray-400 hover:text-red-600">remove</button>
                  </li>
                ))}
                {t.template_items.length === 0 && <li className="text-gray-400">No documents yet.</li>}
              </ul>
              <select
                className="border rounded-lg p-2 text-sm w-full"
                value=""
                onChange={(e) => addItem(t, e.target.value)}
              >
                <option value="">+ Add a document type...</option>
                {Object.entries(DOC_TYPES).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </div>
          ))}
        </div>

        <div className="bg-white rounded-xl shadow overflow-x-auto">
          <h2 className="font-semibold p-5 pb-2">Assign templates to clients</h2>
          <table className="w-full text-sm">
            <thead className="text-left text-gray-500 border-b">
              <tr>
                <th className="p-3">Client</th>
                <th className="p-3">Template</th>
              </tr>
            </thead>
            <tbody>
              {clients.length === 0 && (
                <tr><td colSpan={2} className="p-5 text-gray-500">No active clients yet.</td></tr>
              )}
              {clients.map((c) => (
                <tr key={c.id} className="border-b last:border-0">
                  <td className="p-3">{c.name}</td>
                  <td className="p-3">
                    <select
                      className="border rounded-lg p-2"
                      value={c.template_id ?? ''}
                      onChange={(e) => assign(c.id, e.target.value)}
                    >
                      <option value="">None</option>
                      {templates.map((t) => (
                        <option key={t.id} value={t.id}>{t.name}</option>
                      ))}
                    </select>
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
'use client'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'
import { checkItem, toNum } from '@/lib/validate'
import { canWrite } from '@/lib/roles'

type Doc = {
  id: string
  practice_id: string
  client_id: string
  period_id: string | null
  storage_path: string
  mime_type: string | null
  original_name: string
  clients: { name: string } | null
  checklist_items: { label: string } | null
  periods: { start_date: string; end_date: string } | null
  extracted_items: any | null
}

type Form = {
  doc_type: string
  supplier: string
  document_number: string
  document_date: string
  currency: string
  subtotal: string
  tax: string
  total: string
  opening_balance: string
  closing_balance: string
  notes: string
}

const emptyForm: Form = {
  doc_type: 'invoice',
  supplier: '',
  document_number: '',
  document_date: '',
  currency: 'ZAR',
  subtotal: '',
  tax: '',
  total: '',
  opening_balance: '',
  closing_balance: '',
  notes: '',
}

const one = (v: any) => (Array.isArray(v) ? v[0] ?? null : v ?? null)
const s = (v: any) => (v === null || v === undefined ? '' : String(v))

export default function ReviewClient() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const practice = usePractice()

  const [doc, setDoc] = useState<Doc | null>(null)
  const [url, setUrl] = useState('')
  const [form, setForm] = useState<Form>(emptyForm)
  const [today, setToday] = useState('')
  const [duplicate, setDuplicate] = useState(false)
  const [saving, setSaving] = useState(false)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  useEffect(() => {
    setToday(new Date().toISOString().slice(0, 10))
  }, [])

  const load = useCallback(async () => {
    setError('')
    setMessage('')
    const { data, error } = await supabase
      .from('documents')
      .select(
        'id, practice_id, client_id, period_id, storage_path, mime_type, original_name, clients(name), checklist_items(label), periods(start_date, end_date), extracted_items(*)'
      )
      .eq('id', id)
      .maybeSingle()
    if (error || !data) {
      setError(error?.message ?? 'Document not found.')
      return
    }
    const d: any = data
    const doc: Doc = {
      ...d,
      clients: one(d.clients),
      checklist_items: one(d.checklist_items),
      periods: one(d.periods),
      extracted_items: one(d.extracted_items),
    }
    setDoc(doc)

    const x = doc.extracted_items
    setForm(
      x
        ? {
            doc_type: x.doc_type ?? 'invoice',
            supplier: s(x.supplier),
            document_number: s(x.document_number),
            document_date: s(x.document_date),
            currency: x.currency ?? 'ZAR',
            subtotal: s(x.subtotal),
            tax: s(x.tax),
            total: s(x.total),
            opening_balance: s(x.opening_balance),
            closing_balance: s(x.closing_balance),
            notes: s(x.notes),
          }
        : emptyForm
    )

    const signed = await supabase.storage.from('documents').createSignedUrl(doc.storage_path, 3600)
    setUrl(signed.data?.signedUrl ?? '')
  }, [id])

  useEffect(() => {
    if (practice) load()
  }, [practice, load])

  // Duplicate check: same client, supplier, total and date on another document
  useEffect(() => {
    if (!doc) return
    const total = toNum(form.total)
    if (!form.supplier.trim() || total === null || !form.document_date) {
      setDuplicate(false)
      return
    }
    const safe = form.supplier.trim().replace(/[%_\\]/g, (m) => '\\' + m)
    supabase
      .from('extracted_items')
      .select('id', { count: 'exact', head: true })
      .eq('client_id', doc.client_id)
      .neq('document_id', doc.id)
      .ilike('supplier', safe)
      .eq('total', total)
      .eq('document_date', form.document_date)
      .then(({ count }) => setDuplicate((count ?? 0) > 0))
  }, [doc, form.supplier, form.total, form.document_date])

  const flags = useMemo(
    () =>
      checkItem(
        {
          doc_type: form.doc_type,
          supplier: form.supplier,
          document_date: form.document_date,
          subtotal: toNum(form.subtotal),
          tax: toNum(form.tax),
          total: toNum(form.total),
          opening_balance: toNum(form.opening_balance),
          closing_balance: toNum(form.closing_balance),
        },
        doc?.periods ?? null,
        today,
        duplicate
      ),
    [form, doc, today, duplicate]
  )

  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm({ ...form, [k]: e.target.value })

  async function goNext() {
    const { data } = await supabase
      .from('documents')
      .select('id, extracted_items(status)')
      .order('uploaded_at', { ascending: true })
      .limit(300)
    const todo = ((data as any[]) ?? []).filter((d) => {
      const x = one(d.extracted_items)
      return d.id !== id && (!x || x.status === 'needs_review' || x.status === 'ready' || x.status === 'failed')
    })
    router.push(todo.length > 0 ? `/review/${todo[0].id}` : '/review')
  }

  async function save(status: 'needs_review' | 'approved' | 'rejected', thenNext: boolean) {
    if (!doc || !practice) return
    setError('')
    setMessage('')
    setSaving(true)

    const { data: u } = await supabase.auth.getUser()
    const isBank = form.doc_type === 'bank_statement'
    const decided = status === 'approved' || status === 'rejected'

    const payload = {
      practice_id: doc.practice_id,
      document_id: doc.id,
      client_id: doc.client_id,
      period_id: doc.period_id,
      doc_type: form.doc_type,
      supplier: form.supplier.trim() || null,
      document_number: form.document_number.trim() || null,
      document_date: form.document_date || null,
      currency: form.currency.trim().toUpperCase() || null,
      subtotal: isBank ? null : toNum(form.subtotal),
      tax: isBank ? null : toNum(form.tax),
      total: isBank ? null : toNum(form.total),
      opening_balance: isBank ? toNum(form.opening_balance) : null,
      closing_balance: isBank ? toNum(form.closing_balance) : null,
      notes: form.notes.trim() || null,
      flags,
      status,
      source: doc.extracted_items?.source ?? 'manual',
      reviewed_by: decided ? u.user?.id ?? null : null,
      reviewed_at: decided ? new Date().toISOString() : null,
    }

    const { error } = await supabase.from('extracted_items').upsert(payload, { onConflict: 'document_id' })
    if (error) {
      setSaving(false)
      setError(error.message)
      return
    }

    if (decided) {
      await supabase.from('audit_log').insert({
        practice_id: doc.practice_id,
        user_id: u.user?.id ?? null,
        action: status === 'approved' ? 'approve' : 'reject',
        entity: 'document',
        entity_id: doc.id,
        details: { flags },
      })
    }

    setSaving(false)
    if (thenNext) {
      await goNext()
    } else {
      setMessage(status === 'needs_review' ? 'Draft saved.' : `Marked ${status}.`)
      load()
    }
  }

  async function readWithAi() {
    if (!doc) return
    if (doc.extracted_items && !confirm('This replaces the values currently in the form. Continue?')) return
    setError('')
    setMessage('')
    setReading(true)
    const { data: s } = await supabase.auth.getSession()
    const res = await fetch('/api/extract', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${s.session?.access_token ?? ''}`,
      },
      body: JSON.stringify({ documentId: doc.id }),
    })
    const j = await res.json().catch(() => ({ ok: false, error: 'Unexpected response.' }))
    setReading(false)
    if (!j.ok) {
      setError(j.error ?? 'Could not read this document.')
      return
    }
    await load()
    setMessage('Filled by AI. Check every field against the document before approving.')
  }

  function popOutDocument() {
    if (url) window.open(url, 'doc-' + id, 'width=900,height=1000')
  }

  if (!practice) return <p className="p-10">Loading...</p>
  if (!doc) return <p className="p-10 text-red-600">{error || 'Loading...'}</p>

  const status = doc.extracted_items?.status
  const canEdit = canWrite(practice.role)
  const isBank = form.doc_type === 'bank_statement'
  const isPdf = doc.mime_type === 'application/pdf'
  const input = 'w-full border rounded-lg p-2 bg-white'
  const label = 'text-xs text-gray-500 block mb-1'

  return (
    <main className="min-h-screen bg-gray-50">
      <header className="bg-white border-b px-6 py-3 flex items-center justify-between">
        <div>
          <Link href="/review" className="text-sm text-blue-600">← Review queue</Link>
          <h1 className="text-lg font-semibold">
            {doc.clients?.name} · {doc.checklist_items?.label ?? 'General'}
          </h1>
          <p className="text-xs text-gray-500">
            {doc.original_name}
            {doc.periods ? ` · period ${doc.periods.start_date} to ${doc.periods.end_date}` : ''}
            {status ? ` · ${status.replace('_', ' ')}` : ''}
          </p>
        </div>
        <div className="flex gap-3">
          <button
            onClick={readWithAi}
            disabled={reading || !canEdit ||status === 'approved' || status === 'rejected'}
            className="bg-blue-600 text-white rounded-lg px-3 py-2 text-sm disabled:opacity-50"
          >
            {reading ? 'Reading...' : 'Read with AI'}
          </button>
          <button onClick={popOutDocument} className="border rounded-lg px-3 py-2 text-sm bg-white">
            Pop out document
          </button>
          <button
            onClick={() => window.open(window.location.href, '_blank', 'width=700,height=950')}
            className="border rounded-lg px-3 py-2 text-sm bg-white"
          >
            Pop out form
          </button>
        </div>
      </header>

      <div className="grid md:grid-cols-2 gap-4 p-4">
        {/* Document viewer */}
        <div className="bg-white rounded-xl shadow overflow-auto h-[calc(100vh-170px)]">
          {!url && <p className="p-6 text-gray-500">Loading document...</p>}
          {url && isPdf && <iframe src={url} className="w-full h-full" title="Document" />}
          {url && !isPdf && (
            <img src={url} alt="Document" className="w-full object-contain" />
          )}
          {url && !isPdf && doc.mime_type?.includes('hei') && (
            <p className="p-3 text-xs text-amber-700">
              This photo format may not display in your browser. Use "Pop out document" or ask for a JPG.
            </p>
          )}
        </div>

        {/* Form */}
        <div className="bg-white rounded-xl shadow p-5 space-y-4 overflow-auto h-[calc(100vh-170px)]">
          {!canEdit && (
            <p className="text-sm bg-gray-100 text-gray-700 rounded-lg p-3">
              You have read-only access, so you can look at this document but not approve or change it.
            </p>
          )}
          {message && <p className="text-green-700 text-sm">{message}</p>}
          {error && <p className="text-red-600 text-sm">{error}</p>}
          {doc.extracted_items?.source === 'ai' && (
            <p className="text-sm bg-blue-50 text-blue-900 rounded-lg p-3">
              Filled by AI
              {doc.extracted_items.confidence != null
                ? ` (it rated itself ${Math.round(Number(doc.extracted_items.confidence) * 100)}% sure)`
                : ''}
              . Check every field against the original. The AI can be confidently wrong.
            </p>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={label}>Document type</label>
              <select className={input} value={form.doc_type} onChange={set('doc_type')}>
                <option value="invoice">Invoice</option>
                <option value="receipt">Receipt / slip</option>
                <option value="bank_statement">Bank statement</option>
                <option value="payroll">Payroll</option>
                <option value="other">Other</option>
              </select>
            </div>
            <div>
              <label className={label}>Currency</label>
              <input className={input} value={form.currency} onChange={set('currency')} />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={label}>{isBank ? 'Bank' : 'Supplier'}</label>
              <input className={input} value={form.supplier} onChange={set('supplier')} />
            </div>
            <div>
              <label className={label}>{isBank ? 'Statement / account no.' : 'Document number'}</label>
              <input className={input} value={form.document_number} onChange={set('document_number')} />
            </div>
          </div>

          <div>
            <label className={label}>{isBank ? 'Statement date' : 'Document date'}</label>
            <input type="date" className={input} value={form.document_date} onChange={set('document_date')} />
          </div>

          {isBank ? (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={label}>Opening balance</label>
                <input className={input} inputMode="decimal" value={form.opening_balance} onChange={set('opening_balance')} />
              </div>
              <div>
                <label className={label}>Closing balance</label>
                <input className={input} inputMode="decimal" value={form.closing_balance} onChange={set('closing_balance')} />
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className={label}>Subtotal</label>
                <input className={input} inputMode="decimal" value={form.subtotal} onChange={set('subtotal')} />
              </div>
              <div>
                <label className={label}>Tax (VAT)</label>
                <input className={input} inputMode="decimal" value={form.tax} onChange={set('tax')} />
              </div>
              <div>
                <label className={label}>Total</label>
                <input className={input} inputMode="decimal" value={form.total} onChange={set('total')} />
              </div>
            </div>
          )}

          <div>
            <label className={label}>Notes (optional)</label>
            <textarea className={input} rows={2} value={form.notes} onChange={set('notes')} />
          </div>

          <div className={'rounded-lg p-3 text-sm ' + (flags.length === 0 ? 'bg-green-50 text-green-800' : 'bg-amber-50 text-amber-900')}>
            {flags.length === 0 ? (
              'All checks passed.'
            ) : (
              <ul className="list-disc ml-5">
                {flags.map((f, i) => <li key={i}>{f}</li>)}
              </ul>
            )}
          </div>

          <div className="flex flex-wrap gap-3 pt-1">
            <button
              onClick={() => save('approved', true)}
              disabled={saving || !canEdit}
              className="bg-blue-600 text-white rounded-lg px-4 py-2 text-sm disabled:opacity-50"
            >
              {flags.length === 0 ? 'Approve and next' : 'Approve anyway and next'}
            </button>
            <button
              onClick={() => save('needs_review', false)}
              disabled={saving || !canEdit}
              className="border rounded-lg px-4 py-2 text-sm bg-white disabled:opacity-50"
            >
              Save draft
            </button>
            <button
              onClick={() => save('rejected', true)}
              disabled={saving || !canEdit}
              className="border border-red-300 text-red-700 rounded-lg px-4 py-2 text-sm bg-white disabled:opacity-50"
            >
              Reject
            </button>
            <button onClick={goNext} disabled={saving} className="text-sm text-gray-600 px-2">
              Skip
            </button>
          </div>
        </div>
      </div>
    </main>
  )
}
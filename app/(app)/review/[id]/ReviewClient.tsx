'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Download,
  Expand,
  Minus,
  Plus,
  RotateCw,
  Sparkles,
  X,
  CircleAlert,
  FileText,
  LoaderCircle,
} from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'
import { checkItem, toNum } from '@/lib/validate'
import { canWrite } from '@/lib/roles'
import DatePicker from '@/components/DatePicker'
import FilterMenu from '@/components/FilterMenu'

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

const DOCUMENT_TYPES = [
  { value: 'invoice', label: 'Invoice' },
  { value: 'receipt', label: 'Receipt / slip' },
  { value: 'bank_statement', label: 'Bank statement' },
  { value: 'payroll', label: 'Payroll' },
  { value: 'other', label: 'Other' },
]

const one = (value: any) => (Array.isArray(value) ? value[0] ?? null : value ?? null)
const s = (value: any) => (value === null || value === undefined ? '' : String(value))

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
  const [zoom, setZoom] = useState(100)
  const [rotation, setRotation] = useState(0)
  const [queueIds, setQueueIds] = useState<string[]>([])

  useEffect(() => {
    setToday(new Date().toISOString().slice(0, 10))
  }, [])

  const loadQueue = useCallback(async () => {
    const { data } = await supabase
      .from('documents')
      .select('id, extracted_items(status)')
      .order('uploaded_at', { ascending: true })
      .limit(300)
    const ids = ((data as any[]) ?? [])
      .filter((row) => {
        const extracted = one(row.extracted_items)
        return !extracted || ['needs_review', 'ready', 'failed'].includes(extracted.status)
      })
      .map((row) => row.id)
    setQueueIds(ids)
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
    const dataRow: any = data
    const nextDoc: Doc = {
      ...dataRow,
      clients: one(dataRow.clients),
      checklist_items: one(dataRow.checklist_items),
      periods: one(dataRow.periods),
      extracted_items: one(dataRow.extracted_items),
    }
    setDoc(nextDoc)
    setZoom(100)
    setRotation(0)

    const extracted = nextDoc.extracted_items
    setForm(extracted ? {
      doc_type: extracted.doc_type ?? 'invoice',
      supplier: s(extracted.supplier),
      document_number: s(extracted.document_number),
      document_date: s(extracted.document_date),
      currency: extracted.currency ?? 'ZAR',
      subtotal: s(extracted.subtotal),
      tax: s(extracted.tax),
      total: s(extracted.total),
      opening_balance: s(extracted.opening_balance),
      closing_balance: s(extracted.closing_balance),
      notes: s(extracted.notes),
    } : emptyForm)

    const signed = await supabase.storage.from('documents').createSignedUrl(nextDoc.storage_path, 3600)
    setUrl(signed.data?.signedUrl ?? '')
  }, [id])

  useEffect(() => {
    if (practice) {
      load()
      loadQueue()
    }
  }, [practice, load, loadQueue])

  useEffect(() => {
    if (!doc) return
    const total = toNum(form.total)
    if (!form.supplier.trim() || total === null || !form.document_date) {
      setDuplicate(false)
      return
    }
    const safe = form.supplier.trim().replace(/[%_\\]/g, (match) => '\\' + match)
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

  const flags = useMemo(() => checkItem(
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
  ), [form, doc, today, duplicate])

  const set = (key: keyof Form) => (
    event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>
  ) => setForm({ ...form, [key]: event.target.value })
  const setValue = (key: keyof Form, value: string) =>
    setForm((current) => ({ ...current, [key]: value }))

  async function goNext() {
    const index = queueIds.indexOf(id)
    const nextId = index >= 0 && index + 1 < queueIds.length ? queueIds[index + 1] : null
    router.push(nextId ? `/review/${nextId}` : '/review')
  }

  async function goPrevious() {
    const index = queueIds.indexOf(id)
    const previousId = index > 0 ? queueIds[index - 1] : null
    if (previousId) router.push(`/review/${previousId}`)
  }

  async function save(status: 'needs_review' | 'approved' | 'rejected', thenNext: boolean) {
    if (!doc || !practice) return
    setError('')
    setMessage('')
    setSaving(true)

    const { data: auth } = await supabase.auth.getUser()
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
      reviewed_by: decided ? auth.user?.id ?? null : null,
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
        user_id: auth.user?.id ?? null,
        action: status === 'approved' ? 'approve' : 'reject',
        entity: 'document',
        entity_id: doc.id,
        details: { flags },
      })
    }
    setSaving(false)
    if (thenNext) await goNext()
    else {
      setMessage(status === 'needs_review' ? 'Draft saved.' : `Marked ${status}.`)
      await load()
    }
  }

  async function readWithAi() {
    if (!doc) return
    if (doc.extracted_items && !confirm('This replaces the values currently in the form. Continue?')) return
    setError('')
    setMessage('')
    setReading(true)
    const { data: session } = await supabase.auth.getSession()
    const response = await fetch('/api/extract', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.session?.access_token ?? ''}`,
      },
      body: JSON.stringify({ documentId: doc.id }),
    })
    const result = await response.json().catch(() => ({ ok: false, error: 'Unexpected response.' }))
    setReading(false)
    if (!result.ok) {
      setError(result.error ?? 'Could not read this document.')
      return
    }
    await load()
    setMessage('Filled by AI. Check every field against the document before approving.')
  }

  function downloadOriginal() {
    if (url) window.open(url, '_blank', 'noopener,noreferrer')
  }

  if (!practice) return <p className="p-10">Loading...</p>
  if (!doc) {
    return (
      <main className="document-review-page">
        <div className={error ? 'document-load-state error' : 'document-load-state'} role={error ? 'alert' : 'status'}>
          {error ? <CircleAlert size={18} /> : <LoaderCircle className="spin" size={18} />}
          <span>{error || 'Loading document...'}</span>
          {error && <button type="button" onClick={() => { void load() }}>Try again</button>}
        </div>
      </main>
    )
  }

  const status = doc.extracted_items?.status
  const canEdit = canWrite(practice.role)
  const isBank = form.doc_type === 'bank_statement'
  const isPdf = doc.mime_type === 'application/pdf'
  const queueIndex = queueIds.indexOf(id)
  const remaining = queueIndex >= 0 ? queueIds.length - queueIndex : queueIds.length
  const aiStatus = status === 'ready' ? 'AI ready' : status === 'needs_review' ? 'Needs human review' : status === 'failed' ? 'Extraction failed' : 'Not processed'

  return (
    <main className="document-review-page">
      <header className="document-review-header">
        <div className="document-review-title">
          <Link href="/review" aria-label="Back to review queue"><ArrowLeft size={17} /></Link>
          <div>
            <p>{doc.clients?.name || 'Unassigned client'}</p>
            <h1>{doc.original_name}</h1>
          </div>
        </div>
        <div className="document-review-position">
          <span>{aiStatus}</span>
          {queueIndex >= 0 && <strong>Document {queueIndex + 1} of {queueIds.length} · {remaining} remaining</strong>}
        </div>
        <div className="document-review-nav">
          <button type="button" onClick={goPrevious} disabled={queueIndex <= 0} aria-label="Previous document"><ArrowLeft size={16} /></button>
          <button type="button" onClick={goNext} aria-label="Next document"><ArrowRight size={16} /></button>
        </div>
      </header>

      <div className="document-review-workspace">
        <section className="document-viewer-panel">
          <div className="document-viewer-toolbar">
            <div>
              <span><FileText size={15} /></span>
              <strong>{doc.original_name}</strong>
            </div>
            <div className="viewer-controls">
              <button type="button" onClick={() => setZoom((value) => Math.max(50, value - 10))} aria-label="Zoom out"><Minus size={15} /></button>
              <span>{zoom}%</span>
              <button type="button" onClick={() => setZoom((value) => Math.min(200, value + 10))} aria-label="Zoom in"><Plus size={15} /></button>
              <button type="button" onClick={() => setZoom(100)} aria-label="Fit document"><Expand size={15} /></button>
              {!isPdf && <button type="button" onClick={() => setRotation((value) => (value + 90) % 360)} aria-label="Rotate document"><RotateCw size={15} /></button>}
              <button type="button" onClick={downloadOriginal} disabled={!url} aria-label="Download original"><Download size={15} /></button>
            </div>
          </div>
          <div className="document-viewer-canvas">
            {!url ? (
              <div className="document-viewer-loading"><LoaderCircle size={20} />Loading document...</div>
            ) : isPdf ? (
              <iframe
                src={`${url}#toolbar=0&view=FitH`}
                title={doc.original_name}
                style={{ width: `${zoom}%`, height: `${zoom}%`, minWidth: `${zoom}%`, minHeight: `${zoom}%` }}
              />
            ) : (
              <img
                src={url}
                alt={doc.original_name}
                style={{
                  width: `${zoom}%`,
                  transform: `rotate(${rotation}deg)`,
                  maxWidth: zoom > 100 ? 'none' : '92%',
                }}
              />
            )}
          </div>
        </section>

        <aside className="extracted-panel">
          <div className="extracted-panel-scroll">
            {!canEdit && (
              <div className="read-only-banner"><CircleAlert size={16} />You have read-only access. Fields and review actions are disabled.</div>
            )}
            {message && <div className="review-action-message success"><Check size={15} /><span>{message}</span></div>}
            {error && <div className="review-action-message error"><CircleAlert size={15} /><span>{error}</span></div>}

            <section className="ai-extraction-card">
              <div className="ai-extraction-heading">
                <div><span><Sparkles size={16} /></span><div><strong>AI extraction</strong><p>{aiStatus}</p></div></div>
                <button type="button" onClick={readWithAi} disabled={reading || !canEdit || status === 'approved' || status === 'rejected'}>
                  {reading ? <LoaderCircle className="spin" size={15} /> : <Sparkles size={15} />}
                  {reading ? 'Reading...' : 'Read with AI'}
                </button>
              </div>
              {doc.extracted_items?.source === 'ai' && (
                <p className="confidence-copy">
                  Confidence {doc.extracted_items.confidence != null ? `${Math.round(Number(doc.extracted_items.confidence) * 100)}%` : 'not available'}
                  <span>AI results require human verification.</span>
                </p>
              )}
            </section>

            <section className="review-form-section">
              <h2>Document information</h2>
              <div className="review-form-grid">
                <label>
                  <span>Document type</span>
                  <FilterMenu
                    id="review-document-type"
                    label="Document type"
                    value={form.doc_type}
                    options={DOCUMENT_TYPES}
                    onChange={(value) => setValue('doc_type', value)}
                    variant="field"
                    disabled={!canEdit}
                  />
                </label>
                <label>
                  <span>Currency</span>
                  <input value={form.currency} onChange={set('currency')} disabled={!canEdit} />
                </label>
                <label>
                  <span>{isBank ? 'Bank' : 'Supplier'}</span>
                  <input value={form.supplier} onChange={set('supplier')} disabled={!canEdit} />
                </label>
                <label>
                  <span>{isBank ? 'Statement / account no.' : 'Document number'}</span>
                  <input value={form.document_number} onChange={set('document_number')} disabled={!canEdit} />
                </label>
                <label className="full">
                  <span>{isBank ? 'Statement date' : 'Document date'}</span>
                  <DatePicker
                    value={form.document_date}
                    onChange={(value) => setValue('document_date', value)}
                    disabled={!canEdit}
                    label={isBank ? 'Choose statement date' : 'Choose document date'}
                  />
                </label>
              </div>
            </section>

            <section className="review-form-section">
              <h2>Financial information</h2>
              {isBank ? (
                <div className="review-form-grid">
                  <label><span>Opening balance</span><input inputMode="decimal" value={form.opening_balance} onChange={set('opening_balance')} disabled={!canEdit} /></label>
                  <label><span>Closing balance</span><input inputMode="decimal" value={form.closing_balance} onChange={set('closing_balance')} disabled={!canEdit} /></label>
                </div>
              ) : (
                <div className="review-form-grid financial">
                  <label><span>Subtotal</span><input inputMode="decimal" value={form.subtotal} onChange={set('subtotal')} disabled={!canEdit} /></label>
                  <label><span>Tax (VAT)</span><input inputMode="decimal" value={form.tax} onChange={set('tax')} disabled={!canEdit} /></label>
                  <label className="total-field"><span>Total</span><input inputMode="decimal" value={form.total} onChange={set('total')} disabled={!canEdit} /></label>
                </div>
              )}
            </section>

            <section className="review-form-section">
              <h2>Internal notes</h2>
              <textarea rows={3} value={form.notes} onChange={set('notes')} disabled={!canEdit} placeholder="Add a note for other reviewers" />
            </section>

            <section className={`validation-card ${flags.length ? 'warning' : 'success'}`}>
              <div>{flags.length ? <CircleAlert size={16} /> : <Check size={16} />}<strong>{flags.length ? 'Review checks' : 'All checks passed'}</strong></div>
              {flags.length > 0 && <ul>{flags.map((flag, index) => <li key={index}>{flag}</li>)}</ul>}
            </section>
          </div>

          <div className="review-actions">
            <button type="button" className="approve-action" onClick={() => save('approved', true)} disabled={saving || !canEdit}>
              <Check size={16} />{saving ? 'Saving...' : flags.length ? 'Approve anyway and next' : 'Approve and next'}
            </button>
            <button type="button" className="draft-action" onClick={() => save('needs_review', false)} disabled={saving || !canEdit}>
              Save draft
            </button>
            <button type="button" className="reject-action" onClick={() => save('rejected', true)} disabled={saving || !canEdit}>
              <X size={16} />Reject
            </button>
            <button type="button" className="skip-action" onClick={goNext} disabled={saving}>Skip</button>
          </div>
        </aside>
      </div>
    </main>
  )
}

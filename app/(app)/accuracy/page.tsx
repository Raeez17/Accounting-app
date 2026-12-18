'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  AlertCircle,
  ArrowUpRight,
  BarChart3,
  CheckCircle2,
  CircleAlert,
  FileSearch,
  FileText,
  LoaderCircle,
  ShieldCheck,
  Sparkles,
  X,
  Zap,
} from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'

type Kind = 'text' | 'num' | 'date'
type FieldKey =
  | 'doc_type'
  | 'supplier'
  | 'document_number'
  | 'document_date'
  | 'subtotal'
  | 'tax'
  | 'total'
  | 'opening_balance'
  | 'closing_balance'

type AccuracyRecord = Record<FieldKey, string | number | null> & {
  confidence: number | null
  ai_raw: Record<string, unknown> | null
  ai_usage: { input_tokens?: number; output_tokens?: number } | null
}

type UnreadDocument = { id: string; name: string }

const FIELDS: { key: FieldKey; label: string; kind: Kind }[] = [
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

const READABLE = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp']

function isEmpty(value: unknown) {
  return value === null || value === undefined || value === ''
}

function normalize(value: unknown) {
  return String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
}

function valuesMatch(kind: Kind, aiValue: unknown, finalValue: unknown) {
  if (kind === 'num') {
    const aiNumber = Number(aiValue)
    const finalNumber = Number(finalValue)
    return Number.isFinite(aiNumber) && Number.isFinite(finalNumber) && Math.abs(aiNumber - finalNumber) <= 0.01
  }
  return normalize(aiValue) === normalize(finalValue)
}

function hasExtractedItem(value: unknown) {
  return Array.isArray(value) ? value.length > 0 : Boolean(value)
}

function percent(correct: number, checked: number) {
  return checked ? `${Math.round((correct / checked) * 100)}%` : 'n/a'
}

function averageConfidence(values: number[]) {
  return values.length
    ? `${Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 100)}%`
    : 'n/a'
}

export default function AccuracyPage() {
  const practice = usePractice()
  const [rows, setRows] = useState<AccuracyRecord[]>([])
  const [unread, setUnread] = useState<UnreadDocument[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [progress, setProgress] = useState('')
  const [failures, setFailures] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirmRead, setConfirmRead] = useState(false)

  const load = useCallback(async (silent = false) => {
    if (!practice) return
    if (!silent) setLoading(true)
    setLoadError('')

    try {
      const [approved, documents] = await Promise.all([
        supabase
          .from('extracted_items')
          .select(
            'doc_type, supplier, document_number, document_date, subtotal, tax, total, opening_balance, closing_balance, confidence, ai_raw, ai_usage'
          )
          .eq('source', 'ai')
          .eq('status', 'approved')
          .not('ai_raw', 'is', null),
        supabase
          .from('documents')
          .select('id, original_name, mime_type, extracted_items(id)')
          .limit(500),
      ])

      const messages: string[] = []
      if (approved.error) {
        setRows([])
        messages.push(`Could not load approved AI results: ${approved.error.message}`)
      } else {
        setRows((approved.data ?? []) as AccuracyRecord[])
      }

      if (documents.error) {
        setUnread([])
        messages.push(`Could not load unread documents: ${documents.error.message}`)
      } else {
        const documentRows = (documents.data ?? []) as Array<{
          id: string
          original_name: string | null
          mime_type: string | null
          extracted_items: unknown
        }>
        setUnread(
          documentRows
            .filter((document) =>
              !hasExtractedItem(document.extracted_items) && READABLE.includes(document.mime_type ?? '')
            )
            .map((document) => ({
              id: document.id,
              name: document.original_name || 'Untitled document',
            }))
        )
      }
      setLoadError(messages.join(' '))
    } catch {
      setLoadError('Could not load AI accuracy data. Check your connection and retry.')
    } finally {
      if (!silent) setLoading(false)
    }
  }, [practice])

  useEffect(() => {
    if (!practice) return
    const timer = window.setTimeout(() => void load(), 0)
    return () => window.clearTimeout(timer)
  }, [practice, load])

  async function readAll() {
    if (busy || unread.length === 0) return
    setConfirmRead(false)
    setError('')
    setFailures([])
    setBusy(true)
    const failed: string[] = []

    try {
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession()
      const token = sessionData.session?.access_token
      if (sessionError || !token) {
        setError('Your sign-in session has expired. Sign in again before reading documents.')
        return
      }

      for (let index = 0; index < unread.length; index++) {
        setProgress(`Reading ${index + 1} of ${unread.length}`)
        const response = await fetch('/api/extract', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ documentId: unread[index].id }),
        })
        const result = await response.json().catch(() => null) as { ok?: boolean; error?: string } | null
        if (!response.ok || !result?.ok) {
          failed.push(`${unread[index].name}: ${result?.error || 'The document could not be read.'}`)
          if ([401, 403, 429].includes(response.status)) break
        }
      }
      setFailures(failed)
      if (failed.length) setError('Some documents could not be processed. Review the details below.')
      await load(true)
    } catch {
      setFailures(failed)
      setError('The AI reader could not be reached. Check your connection and try again.')
      await load(true)
    } finally {
      setBusy(false)
      setProgress('')
    }
  }

  const perField: Record<FieldKey, { compared: number; correct: number }> = Object.fromEntries(
    FIELDS.map((field) => [field.key, { compared: 0, correct: 0 }])
  ) as Record<FieldKey, { compared: number; correct: number }>
  let perfectDocs = 0
  let scoredDocs = 0
  const confidencePerfect: number[] = []
  const confidenceImperfect: number[] = []
  let inputTokens = 0
  let outputTokens = 0
  let usageCount = 0

  for (const row of rows) {
    let documentMatches = true
    let hasComparedField = false
    for (const field of FIELDS) {
      const aiValue = row.ai_raw?.[field.key]
      const finalValue = row[field.key]
      if (isEmpty(aiValue) && isEmpty(finalValue)) continue
      hasComparedField = true
      perField[field.key].compared++
      const matches = !isEmpty(aiValue) && !isEmpty(finalValue) && valuesMatch(field.kind, aiValue, finalValue)
      if (matches) perField[field.key].correct++
      else documentMatches = false
    }
    if (hasComparedField) {
      scoredDocs++
      if (documentMatches) {
        perfectDocs++
        if (row.confidence != null) confidencePerfect.push(Number(row.confidence))
      } else if (row.confidence != null) {
        confidenceImperfect.push(Number(row.confidence))
      }
    }
    if (row.ai_usage?.input_tokens) {
      inputTokens += row.ai_usage.input_tokens
      outputTokens += row.ai_usage.output_tokens ?? 0
      usageCount++
    }
  }

  const comparedFields = FIELDS.reduce((sum, field) => sum + perField[field.key].compared, 0)
  const correctFields = FIELDS.reduce((sum, field) => sum + perField[field.key].correct, 0)

  if (!practice) return <main className="accuracy-loading">Loading AI accuracy…</main>

  return (
    <main className="accuracy-page">
      <header className="accuracy-header">
        <div className="accuracy-heading">
          <span className="accuracy-header-icon"><BarChart3 size={21} /></span>
          <div>
            <p className="accuracy-eyebrow">QUALITY & INSIGHT</p>
            <h1>AI accuracy</h1>
            <p>See how AI-extracted values compare with the information your team approves.</p>
          </div>
        </div>
        <div className="accuracy-header-meta">
          <span><ShieldCheck size={14} /> Based on approved documents</span>
        </div>
      </header>

      {(error || loadError) && (
        <div className="accuracy-alert error" role="alert">
          <CircleAlert size={17} />
          <span>{error || loadError}</span>
        </div>
      )}

      {failures.length > 0 && (
        <section className="accuracy-failures" aria-label="Documents that could not be read">
          <div className="accuracy-failures-heading">
            <AlertCircle size={16} />
            <strong>Some documents need attention</strong>
          </div>
          <ul>{failures.map((failure, index) => <li key={`${index}-${failure}`}>{failure}</li>)}</ul>
        </section>
      )}

      <section className="accuracy-reader-panel">
        <div className="accuracy-reader-icon"><Sparkles size={20} /></div>
        <div className="accuracy-reader-copy">
          <p className="accuracy-eyebrow">AI DOCUMENT READER</p>
          <h2>Read documents with AI</h2>
          <p>
            {unread.length
              ? `${unread.length} readable document${unread.length === 1 ? '' : 's'} have not been processed yet.`
              : 'All currently available readable documents have been processed.'}
            {' '}Reading documents may use your Anthropic credit.
          </p>
          {busy && (
            <div className="accuracy-progress" role="status">
              <span className="accuracy-progress-track"><i style={{ width: `${Math.min(100, (Number(progress.match(/\d+/)?.[0] ?? 0) / Math.max(unread.length, 1)) * 100)}%` }} /></span>
              <span>{progress}…</span>
            </div>
          )}
        </div>
        <button
          type="button"
          className="accuracy-primary-button"
          onClick={() => setConfirmRead(true)}
          disabled={busy || unread.length === 0}
        >
          {busy ? <LoaderCircle size={16} className="accuracy-spinner" /> : <Sparkles size={16} />}
          {busy ? 'Reading…' : 'Read unread documents'}
        </button>
      </section>

      {loading ? (
        <div className="accuracy-loading-card" aria-live="polite">
          <LoaderCircle size={18} className="accuracy-spinner" />
          <span>Loading approved document results…</span>
        </div>
      ) : (
        <>
          <section className="accuracy-summary-section">
            <div className="accuracy-section-heading">
              <div>
                <p className="accuracy-eyebrow">PERFORMANCE OVERVIEW</p>
                <h2>Reviewed results</h2>
                <p>{scoredDocs} approved document{scoredDocs === 1 ? '' : 's'} with at least one comparable field.</p>
              </div>
            </div>
            {scoredDocs === 0 ? (
              <div className="accuracy-empty">
                <span><FileSearch size={20} /></span>
                <strong>No accuracy results yet</strong>
                <p>Read a document with AI, compare its extracted values with the original, then approve the corrected result to start measuring accuracy.</p>
              </div>
            ) : (
              <div className="accuracy-kpis">
                <article className="accuracy-kpi-card">
                  <span className="accuracy-kpi-icon purple"><FileText size={17} /></span>
                  <div><p>Exact-match documents</p><strong>{percent(perfectDocs, scoredDocs)}</strong><small>{perfectDocs} of {scoredDocs} documents</small></div>
                </article>
                <article className="accuracy-kpi-card">
                  <span className="accuracy-kpi-icon green"><CheckCircle2 size={17} /></span>
                  <div><p>Field match rate</p><strong>{percent(correctFields, comparedFields)}</strong><small>{correctFields} of {comparedFields} compared fields</small></div>
                </article>
                <article className="accuracy-kpi-card">
                  <span className="accuracy-kpi-icon lavender"><Zap size={17} /></span>
                  <div><p>Confidence on exact matches</p><strong>{averageConfidence(confidencePerfect)}</strong><small>Average AI confidence</small></div>
                </article>
                <article className="accuracy-kpi-card">
                  <span className="accuracy-kpi-icon amber"><AlertCircle size={17} /></span>
                  <div><p>Confidence on corrected docs</p><strong>{averageConfidence(confidenceImperfect)}</strong><small>AI confidence where values differed</small></div>
                </article>
              </div>
            )}
          </section>

          {scoredDocs > 0 && (
            <section className="accuracy-panel">
              <div className="accuracy-panel-heading">
                <div>
                  <p className="accuracy-eyebrow">EXTRACTION QUALITY</p>
                  <h2>Field-level accuracy</h2>
                  <p>Compares the AI’s original values with the final values approved by your team.</p>
                </div>
                <span className="accuracy-panel-count">{FIELDS.length} fields</span>
              </div>
              <div className="accuracy-table-wrap">
                <table className="accuracy-table">
                  <thead>
                    <tr><th>Field</th><th>Match rate</th><th>Matched</th><th>Compared</th></tr>
                  </thead>
                  <tbody>
                    {FIELDS.map((field) => {
                      const result = perField[field.key]
                      const ratio = result.compared ? Math.round((result.correct / result.compared) * 100) : 0
                      return (
                        <tr key={field.key}>
                          <td><span className="accuracy-field-name">{field.label}</span></td>
                          <td>
                            <div className="accuracy-match-cell">
                              <strong>{percent(result.correct, result.compared)}</strong>
                              <span className="accuracy-match-track"><i style={{ width: `${ratio}%` }} /></span>
                            </div>
                          </td>
                          <td>{result.correct}</td>
                          <td>{result.compared}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <div className="accuracy-disclaimer">
                <CircleAlert size={15} />
                <p>These measures reflect agreement with saved approved values. They can overstate accuracy if a reviewer approves without checking the source document.</p>
              </div>
            </section>
          )}

          {usageCount > 0 && (
            <section className="accuracy-usage">
              <span className="accuracy-usage-icon"><Zap size={16} /></span>
              <div>
                <strong>AI usage overview</strong>
                <p>Average per measured document: {Math.round(inputTokens / usageCount).toLocaleString()} input tokens and {Math.round(outputTokens / usageCount).toLocaleString()} output tokens.</p>
              </div>
              <span className="accuracy-usage-note">Provider billing shows actual cost.</span>
            </section>
          )}
        </>
      )}

      {confirmRead && (
        <div className="accuracy-overlay" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !busy) setConfirmRead(false)
        }}>
          <section
            className="accuracy-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="accuracy-confirm-title"
            tabIndex={-1}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && !busy) setConfirmRead(false)
            }}
          >
            <header className="accuracy-dialog-header">
              <span className="accuracy-dialog-icon"><Sparkles size={18} /></span>
              <div><p className="accuracy-eyebrow">AI DOCUMENT READER</p><h2 id="accuracy-confirm-title">Read {unread.length} document{unread.length === 1 ? '' : 's'}?</h2></div>
              <button type="button" className="accuracy-close-button" aria-label="Close dialog" onClick={() => setConfirmRead(false)}><X size={18} /></button>
            </header>
            <div className="accuracy-dialog-copy">
              <p>The AI reader will process each supported document in sequence. This may use your Anthropic credit.</p>
              <div className="accuracy-dialog-note"><AlertCircle size={16} /><span>Documents already extracted are not included. Failed documents will be listed so you can retry them later.</span></div>
            </div>
            <footer className="accuracy-dialog-footer">
              <button type="button" className="accuracy-secondary-button" onClick={() => setConfirmRead(false)}>Cancel</button>
              <button type="button" className="accuracy-primary-button" onClick={() => void readAll()}>
                Read documents <ArrowUpRight size={15} />
              </button>
            </footer>
          </section>
        </div>
      )}
    </main>
  )
}

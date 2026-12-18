'use client'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Banknote,
  CalendarDays,
  Check,
  ChevronRight,
  CircleAlert,
  Download,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  LayoutTemplate,
  LoaderCircle,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'
import {
  Col,
  DEFAULT_OPTS,
  FIELDS,
  Kind,
  Opts,
  PRESETS,
  Raw,
  buildTable,
  buildXlsx,
  download,
  fmtDate,
  formatNumber,
  toCsv,
} from '@/lib/exportFormat'

type ExportHistoryRow = {
  id: string
  user_id: string | null
  entity: string | null
  created_at: string
  details: {
    tracking_status?: string
    format?: string
    rows?: number
  } | null
}

type Saved = {
  id: string
  name: string
  kind: Kind
  columns: Col[]
  date_fmt: Opts['dateFmt']
  decimal_sep: Opts['decimal']
  thousands_sep: Opts['thousands']
  delimiter: Opts['delimiter']
}

const one = (v: any) => (Array.isArray(v) ? v[0] ?? null : v ?? null)
const chunk = <T,>(a: T[], n: number) => {
  const out: T[][] = []
  for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n))
  return out
}

type PageResult<R> = { data: R[] | null; error: { message: string } | null }

async function fetchAll<R>(make: (from: number, to: number) => PromiseLike<PageResult<R>>): Promise<R[]> {
  const out: R[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await make(from, from + 999)
    if (error) throw new Error(error.message)
    out.push(...(data ?? []))
    if (!data || data.length < 1000) break
  }
  return out
}

const TYPE_LABEL: Record<string, string> = {
  invoice: 'Invoice',
  receipt: 'Receipt',
  payroll: 'Payroll',
  other: 'Other',
}

async function loadDocs(cid: string, name: string, from: string, to: string, onlyNew: boolean) {
  const items = await fetchAll<any>((f, t) =>
    supabase
      .from('extracted_items')
      .select(
        'id, supplier, document_number, document_date, doc_type, currency, subtotal, tax, total, notes, status, exported_at, documents(original_name)'
      )
      .eq('client_id', cid)
      .or('doc_type.is.null,doc_type.neq.bank_statement')
      .order('id')
      .range(f, t)
  )
  const docs = await fetchAll<any>((f, t) =>
    supabase.from('documents').select('id, extracted_items(id)').eq('client_id', cid).order('id').range(f, t)
  )
  const matches = await fetchAll<any>((f, t) =>
    supabase
      .from('txn_matches')
      .select('extracted_item_id, state, bank_transactions(txn_date, description)')
      .eq('client_id', cid)
      .in('state', ['matched', 'confirmed'])
      .not('extracted_item_id', 'is', null)
      .order('transaction_id')
      .range(f, t)
  )
  const pay = new Map<string, any>(matches.map((m) => [m.extracted_item_id, one(m.bank_transactions)]))

  const approved = items.filter((i) => i.status === 'approved')
  const pending = items.filter((i) => i.status !== 'approved' && i.status !== 'rejected').length
  const unentered = docs.filter((d) => !one(d.extracted_items)).length
  const undated = approved.filter((i) => !i.document_date).length
  const inRange = approved.filter((i) => i.document_date && i.document_date >= from && i.document_date <= to)
  const already = inRange.filter((i) => i.exported_at).length
  const chosen = (onlyNew ? inRange.filter((i) => !i.exported_at) : inRange).sort((a, b) =>
    a.document_date < b.document_date ? -1 : a.document_date > b.document_date ? 1 : 0
  )

  const raws: Raw[] = chosen.map((i) => {
    const tx = pay.get(i.id)
    return {
      _id: i.id,
      client: name,
      document_date: i.document_date,
      supplier: i.supplier,
      document_number: i.document_number,
      doc_type: TYPE_LABEL[i.doc_type] ?? i.doc_type,
      currency: i.currency,
      subtotal: i.subtotal === null ? null : Number(i.subtotal),
      tax: i.tax === null ? null : Number(i.tax),
      total: i.total === null ? null : Number(i.total),
      notes: i.notes,
      payment_status: tx ? 'Matched to bank payment' : 'No matching payment',
      payment_date: tx?.txn_date ?? null,
      bank_description: tx?.description ?? null,
      source_file: one(i.documents)?.original_name ?? null,
    }
  })

  const warnings: string[] = []
  if (pending + unentered > 0)
    warnings.push(
      `${pending + unentered} document${pending + unentered === 1 ? '' : 's'} for this client ${pending + unentered === 1 ? 'is' : 'are'} not approved yet and will not be included.`
    )
  if (undated > 0) warnings.push(`${undated} approved document${undated === 1 ? ' has' : 's have'} no date and cannot be placed in a range.`)
  if (onlyNew && already > 0) warnings.push(`${already} document${already === 1 ? ' was' : 's were'} exported before and ${already === 1 ? 'is' : 'are'} left out. Untick "only items not exported before" to include them.`)
  if (!onlyNew && already > 0) warnings.push(`${already} of these were exported before. Importing them again may create duplicates in the accounting software.`)
  return { raws, warnings }
}

const STATUS: Record<string, string> = {
  matched: 'Matched',
  confirmed: 'Confirmed',
  probable: 'To check',
  no_document: 'No document needed',
  ignored: 'Set aside',
}

async function loadCash(cid: string, name: string, from: string, to: string, skipBad: boolean) {
  const txns = await fetchAll<any>((f, t) =>
    supabase
      .from('bank_transactions')
      .select('id, txn_date, description, amount, balance, bank_imports(reconciles, bank_name, account_label)')
      .eq('client_id', cid)
      .gte('txn_date', from)
      .lte('txn_date', to)
      .order('txn_date')
      .order('id')
      .range(f, t)
  )
  const ms = await fetchAll<any>((f, t) =>
    supabase
      .from('txn_matches')
      .select('transaction_id, state, extracted_items(supplier, document_number, document_date, subtotal, tax, total)')
      .eq('client_id', cid)
      .order('transaction_id')
      .range(f, t)
  )
  const run = await supabase.from('recon_runs').select('client_id').eq('client_id', cid).maybeSingle()
  if (run.error) throw new Error(run.error.message)

  const by = new Map<string, any>(ms.map((m) => [m.transaction_id, m]))
  const cats = await fetchAll<any>((f, t) =>
    supabase
      .from('txn_categories')
      .select('transaction_id, categories(name, kind)')
      .eq('client_id', cid)
      .order('transaction_id')
      .range(f, t)
  )
  const catBy = new Map<string, any>(cats.map((c) => [c.transaction_id, one(c.categories)]))
  const KIND_LABEL: Record<string, string> = {
    income: 'Income',
    expense: 'Expense',
    other: 'Not income or expense',
  }
  const num = (v: any) => (v === null || v === undefined ? null : Number(v))

  let excluded = 0
  let unmatchedOut = 0
  let toCheck = 0
  const raws: Raw[] = []

  for (const t of txns) {
    const imp = one(t.bank_imports)
    if (skipBad && imp?.reconciles === false) {
      excluded++
      continue
    }
    const m = by.get(t.id)
    const amount = Number(t.amount)
    const linked = m && (m.state === 'matched' || m.state === 'confirmed')
    const doc = linked ? one(m.extracted_items) : null
    if (!m && amount < 0) unmatchedOut++
    if (m?.state === 'probable') toCheck++

    raws.push({
      client: name,
      txn_date: t.txn_date,
      description: t.description,
      amount,
      money_in: amount > 0 ? amount : null,
      money_out: amount < 0 ? -amount : null,
      balance: num(t.balance),
      match_status: m ? STATUS[m.state] ?? m.state : 'No document',
      category: catBy.get(t.id)?.name ?? null,
      category_type: KIND_LABEL[catBy.get(t.id)?.kind ?? ''] ?? null,
      supplier: doc?.supplier ?? null,
      document_number: doc?.document_number ?? null,
      document_date: doc?.document_date ?? null,
      doc_subtotal: num(doc?.subtotal),
      doc_tax: num(doc?.tax),
      doc_total: num(doc?.total),
      statement_check: imp?.reconciles === true ? 'Adds up' : imp?.reconciles === false ? 'Does not add up' : 'Not checked',
      bank_name: imp?.bank_name ?? null,
      account_label: imp?.account_label ?? null,
    })
  }

  const warnings: string[] = []
  if (txns.length === 0) warnings.push('There are no bank transactions in this date range.')
  if (excluded > 0) warnings.push(`${excluded} transaction${excluded === 1 ? ' was' : 's were'} left out because ${excluded === 1 ? 'its' : 'their'} statement does not add up. Fix it on the Bank page, or untick the option below to include ${excluded === 1 ? 'it' : 'them'}.`)
  if (!run.data) warnings.push('Matching has not been run for this client, so every line reads "No document". Run it on the Reconcile page first.')
  if (toCheck > 0) warnings.push(`${toCheck} line${toCheck === 1 ? ' is' : 's are'} still waiting for a check on the Reconcile page.`)
  if (unmatchedOut > 0) warnings.push(`${unmatchedOut} payment${unmatchedOut === 1 ? ' has' : 's have'} no document.`)
  return { raws, warnings }
}

export default function ExportPage() {
  const practice = usePractice()
  const [clients, setClients] = useState<{ id: string; name: string }[]>([])
  const [clientId, setClientId] = useState('')
  const [kind, setKind] = useState<Kind>('documents')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [format, setFormat] = useState<'csv' | 'xlsx'>('csv')
  const [cols, setCols] = useState<Col[]>(PRESETS.documents[0].cols.map((c) => ({ ...c })))
  const [opts, setOpts] = useState<Opts>(DEFAULT_OPTS)
  const [templates, setTemplates] = useState<Saved[]>([])
  const [tmplSel, setTmplSel] = useState('preset:0')
  const [tmplName, setTmplName] = useState('')
  const [onlyNew, setOnlyNew] = useState(true)
  const [markExported, setMarkExported] = useState(true)
  const [skipBad, setSkipBad] = useState(true)
  const [raws, setRaws] = useState<Raw[]>([])
  const [warnings, setWarnings] = useState<string[]>([])
  const [history, setHistory] = useState<ExportHistoryRow[]>([])
  const [historyError, setHistoryError] = useState('')
  const [historyLoading, setHistoryLoading] = useState(false)
  const [currentUserId, setCurrentUserId] = useState<string | null>(null)
  const [clientsLoading, setClientsLoading] = useState(false)
  const [clientsError, setClientsError] = useState('')
  const [templatesError, setTemplatesError] = useState('')
  const [previewSignature, setPreviewSignature] = useState('')
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [reload, setReload] = useState(0)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  // Default range: the whole of last month (set after load, so the page can be pre-built)
  useEffect(() => {
    const d = new Date()
    const first = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1))
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 0))
    setFrom(first.toISOString().slice(0, 10))
    setTo(last.toISOString().slice(0, 10))
  }, [])

  useEffect(() => {
    if (!practice) return

    let active = true

    setClientsLoading(true)
    setClientsError('')

    const loadClients = async () => {
      try {
        const { data, error: clientsLoadError } = await supabase
          .from('clients')
          .select('id, name')
          .eq('active', true)
          .order('name')

        if (!active) return

        if (clientsLoadError) {
          setClientsError('Could not load clients. Please try again.')
        } else {
          setClients(data ?? [])
        }
      } catch {
        if (active) {
          setClientsError('Could not load clients. Please try again.')
        }
      } finally {
        if (active) {
          setClientsLoading(false)
        }
      }
    }

    void loadClients()

    return () => {
      active = false
    }
  }, [practice])

  const loadTemplates = useCallback(async () => {
    setTemplatesError('')
    try {
      const { data, error: templatesLoadError } = await supabase.from('export_templates').select('*').order('name')
      if (templatesLoadError) throw new Error(templatesLoadError.message)
      setTemplates((data as Saved[]) ?? [])
    } catch {
      setTemplatesError('Saved layouts could not be loaded.')
    }
  }, [])

  useEffect(() => {
    if (practice) loadTemplates()
  }, [practice, loadTemplates])

  const clientName = clients.find((c) => c.id === clientId)?.name ?? ''

  useEffect(() => {
    if (!practice || !clientId || !from || !to || from > to || !clientName) {
      setRaws([])
      setWarnings(from && to && from > to ? ['The start date is after the end date.'] : [])
      setPreviewSignature('')
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    setRaws([])
    setWarnings([])
    setPreviewSignature('')
    setError('')
    const job = kind === 'documents' ? loadDocs(clientId, clientName, from, to, onlyNew) : loadCash(clientId, clientName, from, to, skipBad)
    job
      .then((r) => {
        if (cancelled) return
        setRaws(r.raws)
        setWarnings(r.warnings)
        setLoading(false)
      })
      .catch((e) => {
        if (cancelled) return
        setError(e instanceof Error ? e.message : 'Could not load records for this export.')
        setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [practice, clientId, clientName, kind, from, to, onlyNew, skipBad, reload])

  useEffect(() => {
    if (!practice || !clientId) {
      setHistory([])
      setHistoryError('')
      setHistoryLoading(false)
      setCurrentUserId(null)
      return
    }
    let active = true
    setHistoryLoading(true)
    setHistoryError('')
    Promise.all([
      supabase.auth.getUser(),
      supabase
        .from('audit_log')
        .select('id, user_id, entity, created_at, details')
        .eq('action', 'export')
        .eq('entity_id', clientId)
        .order('created_at', { ascending: false })
        .limit(6),
    ])
      .then(([userResult, auditResult]) => {
        if (!active) return
        setCurrentUserId(userResult.data.user?.id ?? null)
        if (auditResult.error) {
          setHistoryError('Export history is currently unavailable.')
          setHistory([])
          return
        }
        setHistory((auditResult.data as ExportHistoryRow[]) ?? [])
      })
      .catch(() => {
        if (active) setHistoryError('Export history is currently unavailable.')
      })
      .finally(() => {
        if (active) setHistoryLoading(false)
      })
    return () => {
      active = false
    }
  }, [practice, clientId, reload])

  const labelOf = (field: string) => FIELDS[kind].find((f) => f.key === field)?.label ?? field
  const valid = (c: Col[]) => c.filter((x) => FIELDS[kind].some((f) => f.key === x.field))

  function changeKind(k: Kind) {
    setKind(k)
    setCols(PRESETS[k][0].cols.map((c) => ({ ...c })))
    setOpts(DEFAULT_OPTS)
    setTmplSel('preset:0')
    setMessage('')
    setPreviewSignature('')
  }

  function chooseTemplate(sel: string) {
    setTmplSel(sel)
    if (sel.startsWith('preset:')) {
      const p = PRESETS[kind][Number(sel.slice(7))]
      if (p) {
        setCols(p.cols.map((c) => ({ ...c })))
        setOpts(DEFAULT_OPTS)
      }
    } else {
      const t = templates.find((x) => x.id === sel.slice(6))
      if (t) {
        const decimal = t.decimal_sep
        const thousands = t.thousands_sep ?? DEFAULT_OPTS.thousands
        setCols(valid(t.columns).map((c) => ({ ...c })))
        setOpts({
          dateFmt: t.date_fmt,
          decimal,
          thousands: thousands === decimal ? (decimal === ',' ? '.' : ',') : thousands,
          delimiter: t.delimiter,
        })
      }
    }
  }

  function move(i: number, d: number) {
    const j = i + d
    if (j < 0 || j >= cols.length) return
    const next = [...cols]
    ;[next[i], next[j]] = [next[j], next[i]]
    setCols(next)
  }

  async function saveTemplate() {
    if (!practice) return
    setError('')
    setMessage('')
    const name = tmplName.trim()
    if (!name || name.length > 60) {
      setError('Give the template a name of up to 60 characters.')
      return
    }
    if (cols.length === 0) {
      setError('Add at least one column first.')
      return
    }
    try {
      const { data, error } = await supabase
        .from('export_templates')
        .upsert(
          {
            practice_id: practice.id,
            name,
            kind,
            columns: cols.map((c) => ({ field: c.field, header: c.header.trim() || labelOf(c.field) })),
            date_fmt: opts.dateFmt,
            decimal_sep: opts.decimal,
            thousands_sep: opts.thousands,
            delimiter: opts.delimiter,
          },
          { onConflict: 'practice_id,kind,name' }
        )
        .select('id')
        .single()
      if (error || !data) throw new Error(error?.message ?? 'Could not save the layout.')
      setTmplName('')
      setMessage(`Layout "${name}" saved.`)
      await loadTemplates()
      setTmplSel('saved:' + data.id)
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not save the layout.')
    }
  }

  async function deleteTemplate() {
    if (!tmplSel.startsWith('saved:')) return
    if (!confirm('Delete this saved layout?')) return
    try {
      const { error: deleteError } = await supabase.from('export_templates').delete().eq('id', tmplSel.slice(6))
      if (deleteError) throw new Error(deleteError.message)
      await loadTemplates()
      chooseTemplate('preset:0')
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : 'Could not delete the saved layout.')
    }
  }

  const withHeaders = useMemo(
    () => cols.map((c) => ({ field: c.field, header: c.header.trim() || labelOf(c.field) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cols, kind]
  )
  const configSignature = useMemo(
    () => JSON.stringify({ clientId, kind, from, to, format, cols, opts, onlyNew, markExported, skipBad, reload }),
    [clientId, kind, from, to, format, cols, opts, onlyNew, markExported, skipBad, reload]
  )
  const previewReady = previewSignature === configSignature && !loading && !error
  const canGeneratePreview = Boolean(practice && clientId && from && to && from <= to && cols.length > 0 && !loading)
  const preview = useMemo(
    () => buildTable(kind, withHeaders, raws.slice(0, 8), opts, format === 'csv'),
    [kind, withHeaders, raws, opts, format]
  )
  const missingFields = useMemo(
    () =>
      withHeaders
        .map((column) => ({
          field: column.field,
          label: labelOf(column.field),
          count: raws.filter((row) => row[column.field] === null || row[column.field] === undefined || row[column.field] === '').length,
        }))
        .filter((field) => field.count > 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [withHeaders, raws, kind]
  )

  function displayCell(value: string | number | Date | null, type: string) {
    if (value === null || value === '') return '—'
    if (value instanceof Date) return fmtDate(value.toISOString().slice(0, 10), opts.dateFmt)
    if (type === 'num' && typeof value === 'number') return formatNumber(value, opts)
    return value
  }

  function generatePreview() {
    setError('')
    setMessage('')
    if (!clientId) {
      setError('Choose a client before generating a preview.')
      return
    }
    if (!from || !to || from > to) {
      setError('Choose a valid date range before generating a preview.')
      return
    }
    if (cols.length === 0) {
      setError('Select at least one column before generating a preview.')
      return
    }
    if (loading) return
    setPreviewSignature(configSignature)
  }

  async function doDownload() {
    if (!practice || !previewReady || cols.length === 0) {
      setError('Generate a fresh preview before downloading.')
      return
    }
    if (raws.length === 0) {
      setError('There is nothing to export for these settings.')
      return
    }
    setError('')
    setMessage('')
    setBusy(true)
    try {
      const csv = format === 'csv'
      const t = buildTable(kind, withHeaders, raws, opts, csv)
      const blob = csv
        ? new Blob([toCsv(t.headers, t.rows, opts.delimiter)], { type: 'text/csv;charset=utf-8' })
        : await buildXlsx(t.headers, t.rows, t.types, kind === 'documents' ? 'Documents' : 'Cash book', opts)

      const safeClient = (clientName || 'client').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '')
      download(blob, `${safeClient}-${kind === 'documents' ? 'documents' : 'cash-book'}-${from}-to-${to}.${format}`)

      let trackingFailed = false
      if (kind === 'documents' && markExported) {
        const ids = raws.map((row) => (typeof row._id === 'string' ? row._id : '')).filter(Boolean)
        try {
          if (ids.length !== raws.length) throw new Error('Some exported records could not be identified.')
          const exportedAt = new Date().toISOString()
          for (const part of chunk(ids, 100)) {
            const result = await supabase
              .from('extracted_items')
              .update({ exported_at: exportedAt })
              .eq('client_id', clientId)
              .eq('status', 'approved')
              .is('exported_at', null)
              .in('id', part)
            if (result.error) throw new Error(result.error.message)
          }
        } catch {
          trackingFailed = true
        }
      }

      let auditFailed = false
      try {
        const { data: userResult } = await supabase.auth.getUser()
        const { error: auditError } = await supabase.from('audit_log').insert({
          practice_id: practice.id,
          user_id: userResult.user?.id ?? null,
          action: 'export',
          entity: kind,
          entity_id: clientId,
          details: {
            rows: raws.length,
            from,
            to,
            format,
            marked_exported: kind === 'documents' && markExported && !trackingFailed,
            tracking_status:
              kind !== 'documents' || !markExported ? 'not_requested' : trackingFailed ? 'failed' : 'marked',
          },
        })
        auditFailed = Boolean(auditError)
      } catch {
        auditFailed = true
      }

      const fileType = format === 'csv' ? 'CSV' : 'Excel'
      setMessage(
        `${fileType} generated for ${raws.length} record${raws.length === 1 ? '' : 's'}.` +
          (kind === 'documents' && markExported && !trackingFailed ? ' Marked as exported.' : '')
      )
      if (trackingFailed) setError('The file was downloaded, but export tracking could not be updated.')
      else if (auditFailed) setError('The file was downloaded, but its export history entry could not be saved.')
      setReload((n) => n + 1)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The export could not be generated.')
    } finally {
      setBusy(false)
    }
  }

  if (!practice) return <main className="export-loading"><LoaderCircle size={18} />Loading your workspace…</main>

  const savedForKind = templates.filter((t) => t.kind === kind)
  const dateLabel = (value: string) =>
    new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric' })
  const formatLabel = format === 'csv' ? 'CSV' : 'Excel (.xlsx)'

  return (
    <main className="export-page">
      <header className="export-header">
        <div className="export-title">
          <span className="export-header-icon"><Download size={21} /></span>
          <div>
            <p className="export-eyebrow">DATA PREPARATION</p>
            <h1>Export</h1>
            <p>Prepare bookkeeping records for export into your accounting software.</p>
          </div>
        </div>
        <div className="export-practice-badge"><ShieldCheck size={15} />{practice.name}</div>
      </header>

      {message && <div className="export-alert success" role="status"><Check size={16} /><span>{message}</span></div>}
      {error && <div className="export-alert error" role="alert"><CircleAlert size={16} /><span>{error}</span></div>}
      {clientsError && <div className="export-alert error" role="alert"><CircleAlert size={16} /><span>{clientsError}</span></div>}

      <section className="export-client-panel">
        <div className="export-client-heading">
          <span className="export-step-number">01</span>
          <div><h2>Choose a client</h2><p>Exports only include records available to your practice.</p></div>
        </div>
        <label className="export-field export-client-field">
          <span>Client</span>
          <select value={clientId} onChange={(event) => {
            setClientId(event.target.value)
            setMessage('')
            setError('')
            setPreviewSignature('')
          }} disabled={clientsLoading}>
            <option value="">{clientsLoading ? 'Loading clients…' : 'Choose a client'}</option>
            {clients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}
          </select>
        </label>
      </section>

      <section className="export-type-section">
        <div className="export-section-heading">
          <div><p className="export-eyebrow">EXPORT TYPE</p><h2>What would you like to prepare?</h2></div>
          <span className="export-step-chip"><SlidersHorizontal size={13} />Step 1 of 2</span>
        </div>
        <div className="export-type-grid">
          <button type="button" className={`export-type-card ${kind === 'documents' ? 'selected' : ''}`} aria-pressed={kind === 'documents'} onClick={() => changeKind('documents')}>
            <span className="export-type-icon documents"><FileCheck2 size={20} /></span>
            <span className="export-type-copy"><strong>Approved documents</strong><small>Invoices, receipts and other records that passed review.</small></span>
            <span className="export-type-check">{kind === 'documents' && <Check size={14} />}</span>
          </button>
          <button type="button" className={`export-type-card ${kind === 'cashbook' ? 'selected' : ''}`} aria-pressed={kind === 'cashbook'} onClick={() => changeKind('cashbook')}>
            <span className="export-type-icon cashbook"><Banknote size={20} /></span>
            <span className="export-type-copy"><strong>Cash book</strong><small>Imported bank transactions and their available bookkeeping details.</small></span>
            <span className="export-type-check">{kind === 'cashbook' && <Check size={14} />}</span>
          </button>
        </div>
      </section>

      {!clientId ? (
        <section className="export-empty-state">
          <span><FileSpreadsheet size={22} /></span>
          <h2>Select a client to begin</h2>
          <p>Choose an active client to load approved documents or bank transactions for export.</p>
          {!clientsLoading && !clientsError && clients.length === 0 && <small>No active clients are available in this practice.</small>}
        </section>
      ) : (
        <>
          <section className="export-config-panel">
            <header className="export-panel-heading">
              <div><p className="export-eyebrow">CONFIGURATION</p><h2>Prepare {kind === 'documents' ? 'approved documents' : 'cash book'}</h2><p>Choose the period, columns and file format for {clientName}.</p></div>
              <span className="export-step-chip"><CalendarDays size={13} />Step 1 · Configure</span>
            </header>

            <div className="export-config-grid">
              <label className="export-field">
                <span>From</span>
                <input type="date" value={from} max={to || undefined} onChange={(event) => setFrom(event.target.value)} />
              </label>
              <label className="export-field">
                <span>To</span>
                <input type="date" value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} />
              </label>
              <div className="export-field export-file-format">
                <span>File format</span>
                <div className="export-format-options" role="group" aria-label="File format">
                  <button type="button" className={format === 'csv' ? 'selected' : ''} aria-pressed={format === 'csv'} onClick={() => setFormat('csv')}>
                    <FileText size={16} /><span>CSV</span><small>Flexible text file</small>
                  </button>
                  <button type="button" className={format === 'xlsx' ? 'selected' : ''} aria-pressed={format === 'xlsx'} onClick={() => setFormat('xlsx')}>
                    <FileSpreadsheet size={16} /><span>Excel</span><small>Formatted workbook</small>
                  </button>
                </div>
              </div>
              <div className="export-field">
                <span>Saved layout</span>
                <div className="export-template-control">
                  <select value={tmplSel} onChange={(event) => chooseTemplate(event.target.value)}>
                    {PRESETS[kind].map((preset, index) => <option key={preset.name} value={`preset:${index}`}>{preset.name}</option>)}
                    {savedForKind.map((template) => <option key={template.id} value={`saved:${template.id}`}>Saved: {template.name}</option>)}
                  </select>
                  {tmplSel.startsWith('saved:') && <button type="button" className="export-text-danger" onClick={deleteTemplate}>Delete</button>}
                </div>
                {templatesError && <small className="export-field-note error">{templatesError}</small>}
              </div>
            </div>

            {from && to && from > to && <div className="export-inline-warning"><CircleAlert size={15} />The start date must be on or before the end date.</div>}

            <div className="export-formatting">
              <div className="export-subsection-heading"><div><h3>Formatting</h3><p>Match the date and number conventions expected by your accounting software.</p></div></div>
              <div className="export-formatting-grid">
                <label className="export-field">
                  <span>Date format</span>
                  <select value={opts.dateFmt} onChange={(event) => setOpts({ ...opts, dateFmt: event.target.value as Opts['dateFmt'] })}>
                    <option value="iso">YYYY-MM-DD</option>
                    <option value="dmy">DD/MM/YYYY</option>
                    <option value="mdy">MM/DD/YYYY</option>
                  </select>
                </label>
                <label className="export-field">
                  <span>Decimal separator</span>
                  <select value={opts.decimal} onChange={(event) => {
                    const decimal = event.target.value as Opts['decimal']
                    setOpts({ ...opts, decimal, thousands: opts.thousands === decimal ? (decimal === ',' ? '.' : ',') : opts.thousands })
                  }}>
                    <option value=".">Period (1234.50)</option>
                    <option value=",">Comma (1234,50)</option>
                  </select>
                </label>
                <label className="export-field">
                  <span>Thousands separator</span>
                  <select value={opts.thousands} onChange={(event) => setOpts({ ...opts, thousands: event.target.value as Opts['thousands'] })}>
                    <option value="">None (1234)</option>
                    {opts.decimal !== ',' && <option value=",">Comma (1,234)</option>}
                    {opts.decimal !== '.' && <option value=".">Period (1.234)</option>}
                    <option value=" ">Space (1 234)</option>
                  </select>
                </label>
                <label className="export-field">
                  <span>CSV column separator</span>
                  <select value={opts.delimiter} onChange={(event) => setOpts({ ...opts, delimiter: event.target.value as Opts['delimiter'] })}>
                    <option value=",">Comma</option>
                    <option value=";">Semicolon</option>
                  </select>
                </label>
              </div>
              <p className="export-formatting-note">
                {format === 'csv'
                  ? 'CSV uses the selected separators. Values are escaped for commas, quotes and line breaks.'
                  : 'Excel keeps amounts numeric and dates typed as dates, using the selected display formats.'}
              </p>
              {format === 'csv' && opts.decimal === ',' && opts.delimiter === ',' && (
                <div className="export-inline-warning"><CircleAlert size={15} />The decimal and column separators are both commas. Fields are quoted, but semicolons are more compatible with many spreadsheet locales.</div>
              )}
            </div>

            <div className="export-columns-section">
              <div className="export-subsection-heading">
                <div><h3>Columns</h3><p>Select the fields to include, then arrange them in the order you want.</p></div>
                <span className="export-count-pill">{cols.length} selected</span>
              </div>
              {cols.length === 0 ? (
                <div className="export-no-columns"><CircleAlert size={16} />No columns selected. Choose at least one field below.</div>
              ) : (
                <div className="export-selected-columns">
                  {cols.map((column, index) => (
                    <div className="export-selected-column" key={column.field}>
                      <span className="export-column-order">{String(index + 1).padStart(2, '0')}</span>
                      <div className="export-column-name"><strong>{labelOf(column.field)}</strong><small>{column.field}</small></div>
                      <label className="export-header-field"><span>Export header</span><input value={column.header} onChange={(event) => setCols(cols.map((item, i) => i === index ? { ...item, header: event.target.value } : item))} /></label>
                      <div className="export-column-actions">
                        <button type="button" aria-label={`Move ${labelOf(column.field)} up`} disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp size={15} /></button>
                        <button type="button" aria-label={`Move ${labelOf(column.field)} down`} disabled={index === cols.length - 1} onClick={() => move(index, 1)}><ArrowDown size={15} /></button>
                        <button type="button" className="remove" aria-label={`Remove ${labelOf(column.field)}`} onClick={() => setCols(cols.filter((_, i) => i !== index))}><X size={15} /></button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="export-available-columns">
                <p>Available fields</p>
                <div>
                  {FIELDS[kind].map((field) => {
                    const selected = cols.some((column) => column.field === field.key)
                    return (
                      <label key={field.key} className={selected ? 'selected' : ''}>
                        <input type="checkbox" checked={selected} onChange={() => {
                          setCols(selected
                            ? cols.filter((column) => column.field !== field.key)
                            : [...cols, { field: field.key, header: field.label }])
                        }} />
                        <span>{field.label}</span>
                      </label>
                    )
                  })}
                </div>
              </div>
            </div>

            <div className="export-template-save">
              <div className="export-template-copy"><span><LayoutTemplate size={16} /></span><div><strong>Save this layout</strong><small>Reuse the selected columns and formatting next time.</small></div></div>
              <input aria-label="Layout name" maxLength={60} placeholder="Layout name" value={tmplName} onChange={(event) => setTmplName(event.target.value)} />
              <button type="button" className="export-secondary-button" onClick={saveTemplate} disabled={!tmplName.trim() || cols.length === 0}>Save layout</button>
            </div>

            <div className="export-filter-options">
              {kind === 'documents' ? (
                <>
                  <label className="export-check-option"><input type="checkbox" checked={onlyNew} onChange={(event) => setOnlyNew(event.target.checked)} /><span><strong>Only items not exported before</strong><small>Previously exported documents are excluded from this file.</small></span></label>
                  <label className="export-check-option"><input type="checkbox" checked={markExported} onChange={(event) => setMarkExported(event.target.checked)} /><span><strong>Mark documents as exported after download</strong><small>This tracks preparation only. Accura cannot confirm import into other software.</small></span></label>
                </>
              ) : (
                <label className="export-check-option"><input type="checkbox" checked={skipBad} onChange={(event) => setSkipBad(event.target.checked)} /><span><strong>Exclude transactions from statements that do not add up</strong><small>Available bank transactions otherwise remain unchanged.</small></span></label>
              )}
            </div>

            {warnings.length > 0 && (
              <div className="export-warning-list" role="status">
                {warnings.map((warning, index) => <p key={`${index}-${warning}`}><CircleAlert size={15} />{warning}</p>)}
              </div>
            )}

            <footer className="export-config-footer">
              <div className="export-record-count">
                {loading ? <><LoaderCircle className="export-spinner" size={16} />Loading records…</> : <><strong>{raws.length.toLocaleString()}</strong> matching record{raws.length === 1 ? '' : 's'}</>}
                <small>Only approved documents or existing bank transactions are included.</small>
              </div>
              <button type="button" className="export-primary-button" onClick={generatePreview} disabled={!canGeneratePreview}>
                {loading ? <LoaderCircle className="export-spinner" size={16} /> : <SlidersHorizontal size={16} />}
                Generate preview <ChevronRight size={15} />
              </button>
            </footer>
          </section>

          {previewReady ? (
            <section className="export-preview-panel" id="export-preview">
              <header className="export-panel-heading">
                <div><p className="export-eyebrow">REVIEW BEFORE DOWNLOAD</p><h2>Export preview</h2><p>These are the same selected records and transformations used to create your file.</p></div>
                <span className="export-step-chip complete"><Check size={13} />Step 2 · Preview</span>
              </header>
              <div className="export-preview-summary">
                <div><small>Type</small><strong>{kind === 'documents' ? 'Approved documents' : 'Cash book'}</strong></div>
                <div><small>Client</small><strong>{clientName}</strong></div>
                <div><small>Date range</small><strong>{dateLabel(from)} – {dateLabel(to)}</strong></div>
                <div><small>Format</small><strong>{formatLabel}</strong></div>
                <div><small>Records</small><strong>{raws.length.toLocaleString()}</strong></div>
              </div>
              <div className="export-preview-columns">
                <span>Included columns</span>
                {withHeaders.map((column, index) => <small key={`${column.field}-${index}`}>{column.header}</small>)}
              </div>

              {(warnings.length > 0 || missingFields.length > 0) && (
                <div className="export-preview-notes">
                  <h3><CircleAlert size={15} />Review these notes</h3>
                  {warnings.map((warning, index) => <p key={`warning-${index}`}>{warning}</p>)}
                  {missingFields.map((field) => <p key={field.field}>{field.count} record{field.count === 1 ? '' : 's'} have no {field.label} value. Blank cells are shown as “—” here.</p>)}
                </div>
              )}

              {loading ? (
                <div className="export-preview-empty"><LoaderCircle className="export-spinner" size={18} />Refreshing records…</div>
              ) : raws.length === 0 ? (
                <div className="export-preview-empty"><span><FileText size={20} /></span><strong>No records in this date range</strong><p>Adjust the dates or filters to find records. No sample data is shown.</p></div>
              ) : (
                <div className="export-preview-table-wrap">
                  <table className="export-preview-table">
                    <thead><tr>{preview.headers.map((header, index) => <th key={`${header}-${index}`}>{header}</th>)}</tr></thead>
                    <tbody>
                      {preview.rows.map((row, rowIndex) => (
                        <tr key={rowIndex}>
                          {row.map((cell, cellIndex) => (
                            <td className={cell === null || cell === '' ? 'missing' : ''} key={`${rowIndex}-${cellIndex}`}>
                              {displayCell(cell, preview.types[cellIndex])}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {raws.length > preview.rows.length && <p className="export-preview-caption">Showing {preview.rows.length} of {raws.length.toLocaleString()} records. The download includes every matching record.</p>}
                  <p className="export-preview-caption">A dash indicates an empty cell in the exported file.</p>
                </div>
              )}

              <footer className="export-preview-footer">
                <button type="button" className="export-secondary-button" onClick={() => setPreviewSignature('')}>Return to configuration</button>
                <button type="button" className="export-primary-button" onClick={doDownload} disabled={busy || loading || raws.length === 0}>
                  {busy ? <LoaderCircle className="export-spinner" size={16} /> : format === 'csv' ? <Download size={16} /> : <FileSpreadsheet size={16} />}
                  {busy ? 'Preparing file…' : `Download ${format === 'csv' ? 'CSV' : 'Excel'}`}
                </button>
              </footer>
            </section>
          ) : (
            <section className="export-preview-prompt">
              <span><FileSpreadsheet size={18} /></span><div><strong>Preview before you download</strong><p>Generate a preview to review the selected rows, columns, warnings and file format.</p></div>
              {previewSignature && <small>Settings have changed. Generate a new preview to continue.</small>}
            </section>
          )}

          <section className="export-history-panel">
            <header className="export-section-heading">
              <div><p className="export-eyebrow">RECENT ACTIVITY</p><h2>Export history</h2><p>Recent export actions recorded for {clientName}.</p></div>
              <span className="export-history-count">{history.length} shown</span>
            </header>
            {historyError ? (
              <div className="export-history-empty"><CircleAlert size={16} />{historyError}</div>
            ) : historyLoading ? (
              <div className="export-history-empty"><LoaderCircle className="export-spinner" size={16} />Loading export history…</div>
            ) : history.length === 0 ? (
              <div className="export-history-empty"><FileText size={16} />No prior exports are recorded for this client.</div>
            ) : (
              <div className="export-history-table-wrap">
                <table className="export-history-table">
                  <thead><tr><th>Exported</th><th>Type</th><th>Format</th><th className="numeric">Records</th><th>Generated by</th><th>Tracking</th></tr></thead>
                  <tbody>
                    {history.map((item) => {
                      const details = item.details ?? {}
                      const tracking = details.tracking_status === 'marked'
                        ? 'Marked as exported'
                        : details.tracking_status === 'failed'
                          ? 'Not updated'
                          : details.tracking_status === 'not_requested'
                            ? 'Not requested'
                            : 'Not recorded'
                      return (
                        <tr key={item.id}>
                          <td>{new Date(item.created_at).toLocaleString('en-ZA', { dateStyle: 'medium', timeStyle: 'short' })}</td>
                          <td>{item.entity === 'cashbook' ? 'Cash book' : 'Approved documents'}</td>
                          <td>{details.format === 'xlsx' ? 'Excel' : details.format?.toUpperCase() ?? '—'}</td>
                          <td className="numeric">{typeof details.rows === 'number' ? details.rows.toLocaleString() : '—'}</td>
                          <td>{item.user_id ? item.user_id === currentUserId ? 'You' : 'Practice member' : 'Unknown'}</td>
                          <td><span className={`export-history-status ${tracking === 'Marked as exported' ? 'marked' : ''}`}>{tracking}</span></td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <p className="export-history-note">“Exported” means the file was prepared and downloaded. It does not confirm import into the destination accounting software.</p>
          </section>
        </>
      )}
    </main>
  )
}
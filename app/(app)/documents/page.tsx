'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  CalendarDays,
  Check,
  CircleAlert,
  FileText,
  Image,
  Pencil,
  RefreshCcw,
  Search,
  Upload,
  Users,
  X,
} from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'
import { canWrite } from '@/lib/roles'
import { MAX_UPLOAD_BYTES, sniff } from '@/lib/uploadRules'
import FilterMenu from '@/components/FilterMenu'

type Doc = {
  id: string
  client_id: string
  original_name: string
  storage_path: string
  size_bytes: number | null
  uploaded_at: string
  mime_type: string | null
  source: string | null
  document_type: string
  clients: { name: string } | null
  checklist_items: { label: string; doc_type: string | null } | null
}

type ClientRow = { id: string; name: string; active: boolean }
type PeriodRow = { id: string; start_date: string; end_date: string }
type ChecklistItem = { id: string; label: string; status: string }
type RawDoc = Omit<Doc, 'clients' | 'checklist_items' | 'document_type'> & {
  clients: { name: string } | { name: string }[] | null
  checklist_items: { label: string; doc_type: string | null } | { label: string; doc_type: string | null }[] | null
  extracted_items: { doc_type: string | null } | { doc_type: string | null }[] | null
}

const DOCUMENT_TYPES = [
  { value: 'bank_statement', label: 'Bank statement' },
  { value: 'sales_invoice', label: 'Sales invoice' },
  { value: 'supplier_invoice', label: 'Supplier invoice' },
  { value: 'invoice', label: 'Invoice' },
  { value: 'receipt', label: 'Receipt' },
  { value: 'credit_note', label: 'Credit note' },
  { value: 'payroll', label: 'Payroll document' },
  { value: 'tax_document', label: 'Tax document' },
  { value: 'expense_claim', label: 'Expense claim' },
  { value: 'loan_statement', label: 'Loan statement' },
  { value: 'other', label: 'Other' },
]
const ASSOCIATION_FILTERS = [
  { value: 'all', label: 'All documents' },
  { value: 'checklist', label: 'Checklist items' },
  { value: 'general', label: 'General documents' },
]
const DATE_FILTERS = [
  { value: 'all', label: 'All dates' },
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'past_week', label: 'Past 7 days' },
  { value: 'this_month', label: 'This month' },
  { value: 'last_month', label: 'Last month' },
  { value: 'earlier', label: 'Earlier' },
]

const one = <T,>(value: T | T[] | null): T | null =>
  Array.isArray(value) ? value[0] ?? null : value ?? null

function formatBytes(bytes: number | null) {
  if (!bytes) return '—'
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatPeriod(period: PeriodRow) {
  const date = new Date(period.start_date + 'T12:00:00')
  return date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
}

function dateKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function documentTypeFromAudit(details: unknown) {
  if (!details || typeof details !== 'object' || Array.isArray(details)) return null
  const type = (details as Record<string, unknown>).document_type
  return typeof type === 'string' ? type : null
}

function fileNameParts(name: string) {
  const dot = name.lastIndexOf('.')
  if (dot <= 0) return { base: name, extension: '' }
  return { base: name.slice(0, dot), extension: name.slice(dot) }
}

export default function DocumentsPage() {
  const practice = usePractice()
  const [docs, setDocs] = useState<Doc[]>([])
  const [clients, setClients] = useState<ClientRow[]>([])
  const [periods, setPeriods] = useState<PeriodRow[]>([])
  const [checklistItems, setChecklistItems] = useState<ChecklistItem[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [search, setSearch] = useState('')
  const [clientFilter, setClientFilter] = useState('all')
  const [associationFilter, setAssociationFilter] = useState('all')
  const [typeFilter, setTypeFilter] = useState('all')
  const [dateFilter, setDateFilter] = useState('all')
  const [todayKey, setTodayKey] = useState('')
  const [yesterdayKey, setYesterdayKey] = useState('')
  const [weekStartKey, setWeekStartKey] = useState('')
  const [monthKey, setMonthKey] = useState('')
  const [lastMonthKey, setLastMonthKey] = useState('')
  const [lastMonthStartKey, setLastMonthStartKey] = useState('')
  const [renameDoc, setRenameDoc] = useState<Doc | null>(null)
  const [renameBase, setRenameBase] = useState('')
  const [renameError, setRenameError] = useState('')
  const [renameSaving, setRenameSaving] = useState(false)
  const [uploadOpen, setUploadOpen] = useState(false)
  const [uploadStage, setUploadStage] = useState<'form' | 'uploading' | 'success'>('form')
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [selectedClient, setSelectedClient] = useState('')
  const [selectedPeriod, setSelectedPeriod] = useState('')
  const [documentType, setDocumentType] = useState('other')
  const [selectedChecklist, setSelectedChecklist] = useState('')
  const [notes, setNotes] = useState('')
  const [uploadError, setUploadError] = useState('')
  const [uploadSuccess, setUploadSuccess] = useState<{
    name: string
    client: string
    period: string
    type: string
    checklist: string
  } | null>(null)

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true)
    else setRefreshing(true)
    setError('')
    const [documentResult, clientResult] = await Promise.all([
      supabase
        .from('documents')
        .select('id, client_id, original_name, storage_path, size_bytes, uploaded_at, mime_type, source, clients(name), checklist_items(label, doc_type), extracted_items(doc_type)')
        .order('uploaded_at', { ascending: false })
        .limit(100),
      supabase
        .from('clients')
        .select('id, name, active')
        .order('active', { ascending: false })
        .order('name'),
    ])
    if (documentResult.error) setError(documentResult.error.message)
    else {
      const rawDocs = (documentResult.data as unknown as RawDoc[]) ?? []
      const uploadTypes = new Map<string, string>()
      if (rawDocs.length) {
        const { data: uploads, error: auditError } = await supabase
          .from('audit_log')
          .select('entity_id, details')
          .eq('practice_id', practice?.id ?? '')
          .eq('entity', 'document')
          .eq('action', 'upload')
          .in('entity_id', rawDocs.map((row) => row.id))
          .order('created_at', { ascending: false })
        if (auditError) setError(auditError.message)
        else {
          for (const upload of uploads ?? []) {
            const type = documentTypeFromAudit(upload.details)
            if (type && !uploadTypes.has(upload.entity_id)) uploadTypes.set(upload.entity_id, type)
          }
        }
      }
      setDocs(rawDocs.map((row) => {
        const checklist = one(row.checklist_items)
        const extracted = one(row.extracted_items)
        return {
          ...row,
          clients: one(row.clients),
          checklist_items: checklist,
          document_type: extracted?.doc_type || checklist?.doc_type || uploadTypes.get(row.id) || 'other',
        }
      }))
    }
    if (clientResult.error) setError(clientResult.error.message)
    else setClients((clientResult.data as ClientRow[]) ?? [])
    setLoading(false)
    setRefreshing(false)
  }, [practice?.id])

  useEffect(() => {
    if (practice) load()
  }, [practice, load])

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      const now = new Date()
      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
      const yesterday = new Date(today)
      yesterday.setDate(yesterday.getDate() - 1)
      const weekStart = new Date(today)
      weekStart.setDate(weekStart.getDate() - 6)
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)
      const lastMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1)
      setTodayKey(dateKey(today))
      setYesterdayKey(dateKey(yesterday))
      setWeekStartKey(dateKey(weekStart))
      setMonthKey(dateKey(monthStart).slice(0, 7))
      setLastMonthKey(dateKey(lastMonthStart).slice(0, 7))
      setLastMonthStartKey(dateKey(lastMonthStart))
    }, 0)
    return () => window.clearTimeout(timeout)
  }, [])

  useEffect(() => {
    if (!selectedClient) {
      setPeriods([])
      setSelectedPeriod('')
      setChecklistItems([])
      setSelectedChecklist('')
      return
    }
    supabase
      .from('periods')
      .select('id, start_date, end_date')
      .eq('client_id', selectedClient)
      .order('start_date', { ascending: false })
      .then(({ data, error }) => {
        if (error) setUploadError(error.message)
        setPeriods((data as PeriodRow[]) ?? [])
        setSelectedPeriod('')
        setChecklistItems([])
        setSelectedChecklist('')
      })
  }, [selectedClient])

  useEffect(() => {
    if (!selectedClient || !selectedPeriod) {
      setChecklistItems([])
      setSelectedChecklist('')
      return
    }
    supabase
      .from('checklist_items')
      .select('id, label, status')
      .eq('client_id', selectedClient)
      .eq('period_id', selectedPeriod)
      .then(({ data, error }) => {
        if (error) setUploadError(error.message)
        setChecklistItems((data as ChecklistItem[]) ?? [])
        setSelectedChecklist('')
      })
  }, [selectedClient, selectedPeriod])

  async function openDoc(doc: Doc) {
    setError('')
    setMessage('')
    const tab = window.open('', '_blank')
    const signed = await supabase.storage.from('documents').createSignedUrl(doc.storage_path, 60)
    if (signed.error || !signed.data) {
      tab?.close()
      setError(signed.error?.message ?? 'Could not open the file.')
      return
    }
    if (tab) tab.location.href = signed.data.signedUrl
    const { data: auth } = await supabase.auth.getUser()
    await supabase.from('audit_log').insert({
      practice_id: practice?.id,
      user_id: auth.user?.id ?? null,
      action: 'view',
      entity: 'document',
      entity_id: doc.id,
    })
  }

  function startRename(doc: Doc) {
    setRenameDoc(doc)
    setRenameBase(fileNameParts(doc.original_name).base)
    setRenameError('')
  }

  async function renameDocument() {
    if (!renameDoc || !practice) return
    const base = renameBase.trim()
    if (!base) {
      setRenameError('Enter a filename.')
      return
    }

    const nextName = `${base}${fileNameParts(renameDoc.original_name).extension}`
    if (nextName === renameDoc.original_name) {
      setRenameDoc(null)
      return
    }

    setRenameError('')
    setError('')
    setRenameSaving(true)
    try {
      const { data: session } = await supabase.auth.getSession()
      const response = await fetch('/api/documents/rename', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.session?.access_token ?? ''}`,
        },
        body: JSON.stringify({ documentId: renameDoc.id, name: nextName }),
      })
      const result = await response.json().catch(() => null) as {
        ok?: boolean
        error?: string
        originalName?: string
      } | null
      if (!response.ok || !result?.ok) {
        throw new Error(result?.error || 'Could not rename the document.')
      }

      const savedName = result.originalName || nextName
      setDocs((current) => current.map((doc) =>
        doc.id === renameDoc.id ? { ...doc, original_name: savedName } : doc
      ))
      setMessage(`Document renamed to ${savedName}.`)
      setRenameDoc(null)
    } catch (caught) {
      setRenameError(caught instanceof Error ? caught.message : 'Could not rename the document.')
    } finally {
      setRenameSaving(false)
    }
  }

  const clientOptions = useMemo(
    () => Array.from(new Set(docs.map((doc) => doc.clients?.name).filter((value): value is string => Boolean(value)))).sort(),
    [docs]
  )
  const documentTypeOptions = useMemo(() => {
    const options = new Map<string, string>()
    DOCUMENT_TYPES.forEach((type) => options.set(type.value, type.label))
    docs.forEach((doc) => {
      if (doc.document_type && !options.has(doc.document_type)) {
        options.set(doc.document_type, doc.document_type.replaceAll('_', ' '))
      }
    })
    return [
      { value: 'all', label: 'All document types' },
      ...Array.from(options, ([value, label]) => ({ value, label })),
    ]
  }, [docs])

  const visible = useMemo(() => docs.filter((doc) => {
    if (clientFilter !== 'all' && doc.clients?.name !== clientFilter) return false
    if (associationFilter === 'checklist' && !doc.checklist_items) return false
    if (associationFilter === 'general' && doc.checklist_items) return false
    if (typeFilter !== 'all' && doc.document_type !== typeFilter) return false
    if (dateFilter !== 'all') {
      const uploaded = new Date(doc.uploaded_at)
      const uploadedKey = dateKey(uploaded)
      const uploadedMonthKey = uploadedKey.slice(0, 7)
      if (dateFilter === 'today' && todayKey && uploadedKey !== todayKey) return false
      if (dateFilter === 'yesterday' && yesterdayKey && uploadedKey !== yesterdayKey) return false
      if (dateFilter === 'past_week' && weekStartKey && (uploadedKey < weekStartKey || uploadedKey > todayKey)) return false
      if (dateFilter === 'this_month' && monthKey && uploadedMonthKey !== monthKey) return false
      if (dateFilter === 'last_month' && lastMonthKey && uploadedMonthKey !== lastMonthKey) return false
      if (dateFilter === 'earlier' && lastMonthStartKey && uploadedKey >= lastMonthStartKey) return false
    }
    if (search.trim()) {
      const query = search.trim().toLowerCase()
      if (![doc.original_name, doc.clients?.name ?? '', doc.checklist_items?.label ?? ''].join(' ').toLowerCase().includes(query)) return false
    }
    return true
  }), [docs, clientFilter, associationFilter, typeFilter, dateFilter, search, todayKey, yesterdayKey, weekStartKey, monthKey, lastMonthKey, lastMonthStartKey])

  const stats = useMemo(() => {
    return {
      total: docs.length,
      thisMonth: monthKey ? docs.filter((doc) => dateKey(new Date(doc.uploaded_at)).slice(0, 7) === monthKey).length : 0,
      clients: new Set(docs.map((doc) => doc.client_id).filter(Boolean)).size,
      recent: todayKey ? docs.filter((doc) => dateKey(new Date(doc.uploaded_at)) === todayKey).length : 0,
    }
  }, [docs, monthKey, todayKey])

  async function validateFile(file: File) {
    if (file.size === 0) return 'That file is empty.'
    if (file.size > MAX_UPLOAD_BYTES) return 'That file is larger than 15 MB.'
    if (!['application/pdf', 'image/jpeg', 'image/png'].includes(file.type) &&
        !/\.(pdf|jpe?g|png)$/i.test(file.name)) {
      return 'Please choose a PDF, JPG or PNG file.'
    }
    const bytes = new Uint8Array(await file.arrayBuffer())
    const detected = sniff(bytes)
    if (detected === 'image/heic') return 'HEIC photos are not supported. Please choose a JPG or PDF.'
    if (!detected || !['application/pdf', 'image/jpeg', 'image/png'].includes(detected)) {
      return 'That file is not supported. Please choose a PDF, JPG or PNG.'
    }
    return ''
  }

  async function chooseFile(file: File | undefined) {
    if (!file) return
    setUploadError('')
    const problem = await validateFile(file)
    if (problem) {
      setSelectedFile(null)
      setUploadError(problem)
      return
    }
    setSelectedFile(file)
  }

  function resetUpload() {
    setUploadStage('form')
    setSelectedFile(null)
    setSelectedClient('')
    setSelectedPeriod('')
    setDocumentType('other')
    setSelectedChecklist('')
    setNotes('')
    setUploadError('')
    setUploadSuccess(null)
  }

  function closeUpload() {
    if (uploadStage === 'uploading') return
    setUploadOpen(false)
    resetUpload()
  }

  async function uploadDocument() {
    if (!selectedFile) {
      setUploadError('Choose a PDF, JPG or PNG file.')
      return
    }
    if (!selectedClient) {
      setUploadError('Choose a client.')
      return
    }
    setUploadError('')
    setUploadStage('uploading')

    try {
      const { data: session } = await supabase.auth.getSession()
      const headers = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.session?.access_token ?? ''}`,
      }
      const start = await fetch('/api/documents/upload/start', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: selectedFile.name,
          size: selectedFile.size,
          type: selectedFile.type || (selectedFile.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : selectedFile.name.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg'),
          clientId: selectedClient,
          periodId: selectedPeriod || null,
          checklistItemId: selectedChecklist || null,
        }),
      })
      const startResult = await start.json().catch(() => ({ ok: false, error: 'Unexpected upload response.' }))
      if (!start.ok || !startResult.ok) throw new Error(startResult.error || 'Could not start the upload.')

      const uploadType = selectedFile.type ||
        (selectedFile.name.toLowerCase().endsWith('.pdf')
          ? 'application/pdf'
          : selectedFile.name.toLowerCase().endsWith('.png')
            ? 'image/png'
            : 'image/jpeg')
      const uploaded = await supabase.storage
        .from('documents')
        .uploadToSignedUrl(startResult.path, startResult.upload_token, selectedFile, { contentType: uploadType })
      if (uploaded.error) throw new Error('The upload did not complete. Please try again.')

      const finish = await fetch('/api/documents/upload/finish', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          path: startResult.path,
          originalName: selectedFile.name,
          clientId: selectedClient,
          periodId: selectedPeriod || null,
          checklistItemId: selectedChecklist || null,
          documentType,
          notes,
        }),
      })
      const finishResult = await finish.json().catch(() => ({ ok: false, error: 'Unexpected upload response.' }))
      if (!finish.ok || !finishResult.ok) throw new Error(finishResult.error || 'Could not save the document.')

      const clientName = clients.find((client) => client.id === selectedClient)?.name || 'Client'
      const periodName = periods.find((period) => period.id === selectedPeriod)
      const checklistName = checklistItems.find((item) => item.id === selectedChecklist)?.label || ''
      setUploadSuccess({
        name: selectedFile.name,
        client: clientName,
        period: periodName ? formatPeriod(periodName) : 'Unassigned',
        type: DOCUMENT_TYPES.find((type) => type.value === documentType)?.label || 'Other',
        checklist: checklistName,
      })
      setUploadStage('success')
      await load(true)
    } catch (caught) {
      setUploadError(caught instanceof Error ? caught.message : 'Could not upload the document.')
      setUploadStage('form')
    }
  }

  if (!practice) return <p className="p-10">Loading...</p>

  return (
    <main className="documents-page">
      <section className="documents-header">
        <div>
          <p className="documents-eyebrow">Workspace</p>
          <h1>Documents</h1>
          <p>Manage and access all documents received across your bookkeeping practice.</p>
        </div>
        <div className="documents-actions">
          <button type="button" className="documents-secondary" onClick={() => load(true)} disabled={refreshing}>
            <RefreshCcw size={16} className={refreshing ? 'spin' : ''} />Refresh
          </button>
          {canWrite(practice.role) && (
            <button type="button" className="documents-primary" onClick={() => setUploadOpen(true)}>
              <Upload size={16} />Upload document
            </button>
          )}
        </div>
      </section>

      {error && (
        <div className="documents-alert error" role="alert">
          <CircleAlert size={16} /><span>{error}</span>
          <button type="button" onClick={() => setError('')} aria-label="Dismiss"><X size={14} /></button>
        </div>
      )}
      {message && (
        <div className="documents-alert success" role="status">
          <Check size={16} /><span>{message}</span>
          <button type="button" onClick={() => setMessage('')} aria-label="Dismiss"><X size={14} /></button>
        </div>
      )}

      {loading ? (
        <div className="documents-loading"><span className="loading-dot" />Loading documents...</div>
      ) : (
        <>
          <section className="documents-kpis">
            <div className="documents-kpi"><span><FileText size={18} /></span><div><p>Total documents</p><strong>{stats.total}</strong></div></div>
            <div className="documents-kpi"><span><CalendarDays size={18} /></span><div><p>Uploaded this month</p><strong>{stats.thisMonth}</strong></div></div>
            <div className="documents-kpi"><span><Users size={18} /></span><div><p>Clients with documents</p><strong>{stats.clients}</strong></div></div>
            <div className="documents-kpi"><span><RefreshCcw size={18} /></span><div><p>Received today</p><strong>{stats.recent}</strong></div></div>
          </section>

          <section className="documents-table-panel">
            <div className="documents-toolbar">
              <label className="documents-search">
                <Search size={16} />
                <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search filename or client" aria-label="Search documents" />
                {search && <button type="button" onClick={() => setSearch('')} aria-label="Clear search"><X size={14} /></button>}
              </label>
              <FilterMenu
                id="documents-client-filter"
                label="Filter by client"
                value={clientFilter}
                options={[{ value: 'all', label: 'All clients' }, ...clientOptions.map((client) => ({ value: client, label: client }))]}
                onChange={setClientFilter}
              />
              <FilterMenu
                id="documents-association-filter"
                label="Filter by association"
                value={associationFilter}
                options={ASSOCIATION_FILTERS}
                onChange={setAssociationFilter}
              />
              <FilterMenu
                id="documents-type-filter"
                label="Filter by document type"
                value={typeFilter}
                options={documentTypeOptions}
                onChange={setTypeFilter}
              />
              <FilterMenu
                id="documents-date-filter"
                label="Filter by upload date"
                value={dateFilter}
                options={DATE_FILTERS}
                onChange={setDateFilter}
              />
              {(search || clientFilter !== 'all' || associationFilter !== 'all' || typeFilter !== 'all' || dateFilter !== 'all') && (
                <button type="button" className="documents-reset" onClick={() => { setSearch(''); setClientFilter('all'); setAssociationFilter('all'); setTypeFilter('all'); setDateFilter('all') }}>
                  Reset
                </button>
              )}
              <span className="documents-count">{visible.length} document{visible.length === 1 ? '' : 's'}</span>
            </div>

            <div className="documents-table-wrap">
              <table>
                <thead><tr><th>Client</th><th>Associated with</th><th>Filename</th><th>Size</th><th>Received</th><th><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {visible.length === 0 ? (
                    <tr><td colSpan={6}>
                      <div className="documents-empty">
                        <span><FileText size={20} /></span>
                        <strong>{docs.length === 0 ? 'No documents yet' : 'No documents match these filters'}</strong>
                        <p>{docs.length === 0 ? 'Upload a document to create the first record.' : 'Try changing or resetting the active filters.'}</p>
                        {docs.length === 0 && canWrite(practice.role) && <button type="button" className="documents-primary" onClick={() => setUploadOpen(true)}><Upload size={16} />Upload document</button>}
                      </div>
                    </td></tr>
                  ) : visible.map((doc) => {
                    const Icon = doc.mime_type?.startsWith('image/') ? Image : FileText
                    return (
                      <tr key={doc.id}>
                        <td><Link className="document-client" href={`/clients/${doc.client_id}`}>{doc.clients?.name || 'Unassigned'}</Link></td>
                        <td>{doc.checklist_items ? <span className="document-association">{doc.checklist_items.label}</span> : <span className="muted-value">General</span>}</td>
                        <td><div className="document-name"><span><Icon size={16} /></span><strong>{doc.original_name}</strong></div></td>
                        <td>{formatBytes(doc.size_bytes)}</td>
                        <td><div className="document-date"><strong>{new Date(doc.uploaded_at).toLocaleDateString()}</strong><span>{new Date(doc.uploaded_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span></div></td>
                        <td className="document-actions">
                          {canWrite(practice.role) && <button type="button" className="document-rename-button" onClick={() => startRename(doc)}><Pencil size={13} />Rename</button>}
                          <button type="button" onClick={() => openDoc(doc)}>Open</button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {uploadOpen && (
        <div className="document-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeUpload() }}>
          <section className="document-upload-modal" role="dialog" aria-modal="true" aria-labelledby="upload-document-title">
            <header className="document-upload-header">
              <div><p>Document management</p><h2 id="upload-document-title">Upload document</h2></div>
              <button type="button" onClick={closeUpload} disabled={uploadStage === 'uploading'} aria-label="Close upload"><X size={17} /></button>
            </header>

            {uploadStage === 'success' && uploadSuccess ? (
              <div className="document-upload-success">
                <span className="success-icon"><Check size={22} /></span>
                <h3>Document uploaded successfully</h3>
                <div className="upload-success-details">
                  <div><span>Filename</span><strong>{uploadSuccess.name}</strong></div>
                  <div><span>Client</span><strong>{uploadSuccess.client}</strong></div>
                  <div><span>Reporting period</span><strong>{uploadSuccess.period}</strong></div>
                  <div><span>Document type</span><strong>{uploadSuccess.type}</strong></div>
                  {uploadSuccess.checklist && <div><span>Checklist item</span><strong>{uploadSuccess.checklist}</strong></div>}
                </div>
                <div className="upload-success-actions">
                  <button type="button" className="documents-secondary" onClick={closeUpload}>Return to Documents</button>
                  <button type="button" className="documents-primary" onClick={resetUpload}>Upload another</button>
                </div>
              </div>
            ) : (
              <div className="document-upload-body">
                {uploadError && <div className="document-upload-error"><CircleAlert size={15} /><span>{uploadError}</span></div>}
                <label className="document-dropzone">
                  <input
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                    onChange={(event) => chooseFile(event.target.files?.[0])}
                    disabled={uploadStage === 'uploading'}
                  />
                  {selectedFile ? (
                    <div className="selected-file">
                      <span><FileText size={20} /></span>
                      <div><strong>{selectedFile.name}</strong><p>{formatBytes(selectedFile.size)} · PDF, JPG or PNG</p></div>
                      <button type="button" onClick={(event) => { event.preventDefault(); setSelectedFile(null) }} aria-label="Remove selected file"><X size={15} /></button>
                    </div>
                  ) : (
                    <div className="dropzone-copy">
                      <span><Upload size={20} /></span>
                      <strong>Choose a document or drag it here</strong>
                      <p>PDF, JPG or PNG · Maximum 15 MB</p>
                    </div>
                  )}
                </label>

                <div className="document-upload-form">
                  <div className="upload-form-section">
                    <h3>Document details</h3>
                    <div className="upload-form-grid">
                      <label>
                        <span>Client *</span>
                        <FilterMenu
                          id="upload-client"
                          label="Client"
                          value={selectedClient}
                          options={[{ value: '', label: 'Choose a client' }, ...clients.map((client) => ({ value: client.id, label: `${client.name}${client.active ? '' : ' (inactive)'}` }))]}
                          onChange={setSelectedClient}
                          variant="field"
                        />
                      </label>
                      <label>
                        <span>Reporting period</span>
                        <FilterMenu
                          id="upload-period"
                          label="Reporting period"
                          value={selectedPeriod}
                          options={[{ value: '', label: 'Unassigned period' }, ...periods.map((period) => ({ value: period.id, label: formatPeriod(period) }))]}
                          onChange={setSelectedPeriod}
                          variant="field"
                          disabled={!selectedClient}
                        />
                      </label>
                      <label>
                        <span>Document type *</span>
                        <FilterMenu
                          id="upload-document-type"
                          label="Document type"
                          value={documentType}
                          options={DOCUMENT_TYPES}
                          onChange={setDocumentType}
                          variant="field"
                        />
                      </label>
                      <label>
                        <span>Checklist item</span>
                        <FilterMenu
                          id="upload-checklist"
                          label="Checklist item"
                          value={selectedChecklist}
                          options={[{ value: '', label: 'No checklist association' }, ...checklistItems.map((item) => ({ value: item.id, label: `${item.label}${item.status === 'received' ? ' (received)' : ''}` }))]}
                          onChange={setSelectedChecklist}
                          variant="field"
                          disabled={!selectedPeriod}
                        />
                      </label>
                      <label className="upload-notes"><span>Internal notes</span><textarea rows={3} value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Add context for reviewers" /></label>
                    </div>
                  </div>
                </div>

                <footer className="document-upload-footer">
                  <button type="button" className="documents-secondary" onClick={closeUpload} disabled={uploadStage === 'uploading'}>Cancel</button>
                  <button type="button" className="documents-primary" onClick={uploadDocument} disabled={uploadStage === 'uploading'}>
                    {uploadStage === 'uploading' ? <><span className="button-spinner" />Uploading...</> : <><Upload size={16} />Upload document</>}
                  </button>
                </footer>
              </div>
            )}
          </section>
        </div>
      )}

      {renameDoc && (
        <div
          className="document-modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !renameSaving) setRenameDoc(null)
          }}
        >
          <section className="document-upload-modal document-rename-modal" role="dialog" aria-modal="true" aria-labelledby="rename-document-title">
            <header className="document-upload-header">
              <div><p>Document management</p><h2 id="rename-document-title">Rename document</h2></div>
              <button type="button" onClick={() => setRenameDoc(null)} disabled={renameSaving} aria-label="Close rename dialog"><X size={17} /></button>
            </header>
            <form
              onSubmit={(event) => {
                event.preventDefault()
                void renameDocument()
              }}
            >
              <div className="document-rename-body">
                {renameError && <div className="document-upload-error"><CircleAlert size={15} /><span>{renameError}</span></div>}
                <label className="document-rename-field">
                  <span>Filename</span>
                  <div>
                    <input
                      autoFocus
                      maxLength={Math.max(1, 200 - fileNameParts(renameDoc.original_name).extension.length)}
                      value={renameBase}
                      onChange={(event) => setRenameBase(event.target.value)}
                      disabled={renameSaving}
                    />
                    {fileNameParts(renameDoc.original_name).extension && <strong>{fileNameParts(renameDoc.original_name).extension}</strong>}
                  </div>
                </label>
                <p>Only the displayed filename changes; the stored file and extension remain unchanged.</p>
              </div>
              <footer className="document-upload-footer">
                <button type="button" className="documents-secondary" onClick={() => setRenameDoc(null)} disabled={renameSaving}>Cancel</button>
                <button type="submit" className="documents-primary" disabled={renameSaving || !renameBase.trim()}>
                  {renameSaving ? <><span className="button-spinner" />Saving...</> : <><Check size={16} />Save name</>}
                </button>
              </footer>
            </form>
          </section>
        </div>
      )}
    </main>
  )
}

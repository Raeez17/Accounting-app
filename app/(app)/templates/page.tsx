'use client'

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Check,
  CircleAlert,
  Copy,
  FileText,
  Layers3,
  LoaderCircle,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'
import { canManage } from '@/lib/roles'
import FilterMenu from '@/components/FilterMenu'

const DOC_TYPES: Record<string, string> = {
  bank_statement: 'Bank statements',
  sales_invoices: 'Sales invoices',
  supplier_invoices: 'Supplier invoices',
  receipts: 'Receipts and slips',
  payroll: 'Payroll records',
  loan_statement: 'Loan statements',
  other: 'Other supporting documents',
}

const STARTERS: { name: string; types: string[] }[] = [
  { name: 'Sole trader', types: ['bank_statement', 'sales_invoices', 'receipts'] },
  { name: 'Company with staff', types: ['bank_statement', 'sales_invoices', 'supplier_invoices', 'payroll'] },
  { name: 'Retail', types: ['bank_statement', 'sales_invoices', 'supplier_invoices', 'receipts', 'payroll'] },
]

type TemplateItem = { id: string; doc_type: string; label: string; position: number }
type Template = { id: string; name: string; template_items: TemplateItem[] }
type ClientRow = { id: string; name: string; template_id: string | null }
type CustomDocumentType = { id: string; name: string; doc_type: string }
type EditorItem = { id?: string; doc_type: string; label: string; position: number }
type TemplateEditor = {
  templateId: string | null
  originalItems: EditorItem[]
  name: string
  items: EditorItem[]
}
type Confirmation =
  | { kind: 'delete'; templateId: string; templateName: string }
  | { kind: 'apply-all'; templateId: string; templateName: string }

function canonicalName(value: string) {
  return value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

function customTypeKey(value: string) {
  const slug = canonicalName(value).replace(/\s+/g, '_')
  return `custom_${slug || value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, '_')}`
}

function messageFrom(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback
}

export default function TemplatesPage() {
  const practice = usePractice()
  const [templates, setTemplates] = useState<Template[]>([])
  const [clients, setClients] = useState<ClientRow[]>([])
  const [customTypes, setCustomTypes] = useState<CustomDocumentType[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [creatingType, setCreatingType] = useState(false)
  const [creatingStarters, setCreatingStarters] = useState(false)
  const [error, setError] = useState('')
  const [loadError, setLoadError] = useState('')
  const [customTypeLoadError, setCustomTypeLoadError] = useState('')
  const [message, setMessage] = useState('')
  const [editor, setEditor] = useState<TemplateEditor | null>(null)
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)
  const [customTypeName, setCustomTypeName] = useState('')
  const [customSearch, setCustomSearch] = useState('')
  const [createdType, setCreatedType] = useState<CustomDocumentType | null>(null)

  const canEdit = canManage(practice?.role)

  const load = useCallback(async () => {
    if (!practice) return
    setLoading(true)
    setLoadError('')
    setCustomTypeLoadError('')
    setError('')
    try {
      const [templateResult, clientResult, customResult] = await Promise.all([
        supabase
          .from('checklist_templates')
          .select('id, name, template_items(id, doc_type, label, position)')
          .eq('practice_id', practice.id)
          .order('name')
          .order('position', { referencedTable: 'template_items' }),
        supabase
          .from('clients')
          .select('id, name, template_id')
          .eq('practice_id', practice.id)
          .eq('active', true)
          .order('name'),
        supabase
          .from('custom_document_types')
          .select('id, name, doc_type')
          .eq('practice_id', practice.id)
          .order('name'),
      ])

      if (templateResult.error) throw new Error(templateResult.error.message)
      if (clientResult.error) throw new Error(clientResult.error.message)

      const loadedTemplates = (templateResult.data ?? []) as unknown as Template[]
      setTemplates(loadedTemplates.map((template) => ({
        ...template,
        template_items: [...(template.template_items ?? [])].sort((a, b) => a.position - b.position),
      })))
      setClients((clientResult.data ?? []) as ClientRow[])
      if (customResult.error) {
        setCustomTypes([])
        const missingTable = customResult.error.code === 'PGRST205'
          || customResult.error.code === '42P01'
          || customResult.error.message.toLowerCase().includes('schema cache')
        setCustomTypeLoadError(missingTable
          ? `Custom document types need database setup. Apply migration 20261217214500_custom_document_types.sql to your Supabase project, then reload. Existing templates and client assignments remain available. (${customResult.error.message})`
          : `Custom document types could not be loaded: ${customResult.error.message}`)
      } else {
        setCustomTypes((customResult.data ?? []) as CustomDocumentType[])
      }
    } catch (loadError) {
      setLoadError(messageFrom(loadError, 'Could not load templates and assignments.'))
    } finally {
      setLoading(false)
    }
  }, [practice])

  useEffect(() => {
    if (!practice) return
    const timer = window.setTimeout(() => void load(), 0)
    return () => window.clearTimeout(timer)
  }, [practice, load])

  useEffect(() => {
    if ((!editor && !confirmation) || saving || (editor && creatingType)) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setEditor(null)
        setConfirmation(null)
      }
    }
    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [editor, confirmation, saving, creatingType])

  const missingStarters = useMemo(() => {
    const existing = new Set(templates.map((template) => template.name.trim().toLowerCase()))
    return STARTERS.filter((starter) => !existing.has(starter.name.toLowerCase()))
  }, [templates])

  function openCreateEditor() {
    setError('')
    setCreatedType(null)
    setCustomSearch('')
    setEditor({ templateId: null, originalItems: [], name: '', items: [] })
  }

  function openEditEditor(template: Template) {
    setError('')
    setCreatedType(null)
    setCustomSearch('')
    const items = template.template_items.map((item, position) => ({
      id: item.id,
      doc_type: item.doc_type,
      label: item.label,
      position,
    }))
    setEditor({
      templateId: template.id,
      originalItems: items,
      name: template.name,
      items,
    })
  }

  function duplicateTemplate(template: Template) {
    setError('')
    setCreatedType(null)
    setCustomSearch('')
    setEditor({
      templateId: null,
      originalItems: [],
      name: `${template.name} copy`,
      items: template.template_items.map((item, position) => ({
        doc_type: item.doc_type,
        label: item.label,
        position,
      })),
    })
  }

  function addToEditor(docType: string, label: string) {
    setEditor((current) => {
      if (!current) return current
      if (current.items.some((item) => item.doc_type === docType)) return current
      const restored = current.originalItems.find((item) => item.doc_type === docType)
      return {
        ...current,
        items: [...current.items, {
          ...(restored ?? {}),
          doc_type: docType,
          label: restored?.label ?? label,
          position: current.items.length,
        }],
      }
    })
  }

  function removeFromEditor(docType: string) {
    setEditor((current) => current ? {
      ...current,
      items: current.items
        .filter((item) => item.doc_type !== docType)
        .map((item, position) => ({ ...item, position })),
    } : current)
  }

  function moveEditorItem(index: number, direction: -1 | 1) {
    setEditor((current) => {
      if (!current) return current
      const target = index + direction
      if (target < 0 || target >= current.items.length) return current
      const items = [...current.items]
      ;[items[index], items[target]] = [items[target], items[index]]
      return { ...current, items: items.map((item, position) => ({ ...item, position })) }
    })
  }

  async function saveTemplate() {
    if (!practice || !editor || !canEdit || saving) return
    const name = editor.name.trim()
    if (!name) {
      setError('Enter a template name before saving.')
      return
    }

    setError('')
    setMessage('')
    setSaving(true)

    const isNew = !editor.templateId
    let templateId = editor.templateId
    if (templateId) {
      const updated = await supabase
        .from('checklist_templates')
        .update({ name })
        .eq('id', templateId)
        .eq('practice_id', practice.id)
      if (updated.error) {
        setSaving(false)
        setError(`Could not save the template name: ${updated.error.message}`)
        return
      }
    } else {
      const created = await supabase
        .from('checklist_templates')
        .insert({ practice_id: practice.id, name })
        .select('id')
        .single()
      if (created.error || !created.data) {
        setSaving(false)
        setError(created.error?.message ?? 'Could not create the template.')
        return
      }
      templateId = created.data.id
    }

    const savedItemRows = editor.items.filter((item) => item.id).map((item) => ({
      id: item.id,
      practice_id: practice.id,
      template_id: templateId,
      doc_type: item.doc_type,
      label: item.label,
      position: item.position,
    }))
    const newItemRows = editor.items.filter((item) => !item.id).map((item) => ({
      practice_id: practice.id,
      template_id: templateId,
      doc_type: item.doc_type,
      label: item.label,
      position: item.position,
    }))

    let itemSaveError: { message: string } | null = null
    if (savedItemRows.length > 0) {
      const savedItems = await supabase.from('template_items').upsert(savedItemRows, { onConflict: 'id' })
      itemSaveError = savedItems.error
    }
    if (!itemSaveError && newItemRows.length > 0) {
      const insertedItems = await supabase.from('template_items').insert(newItemRows)
      itemSaveError = insertedItems.error
    }
    if (itemSaveError) {
        if (isNew && templateId) {
          const rollback = await supabase
            .from('checklist_templates')
            .delete()
            .eq('id', templateId)
            .eq('practice_id', practice.id)
          setSaving(false)
          setError(rollback.error
            ? `Could not save document requirements: ${itemSaveError.message}. The empty template could not be removed: ${rollback.error.message}`
            : `Could not save document requirements: ${itemSaveError.message}`)
          return
        }
        setSaving(false)
        setError(`The template name was saved, but its document requirements were not: ${itemSaveError.message}`)
        return
    }

    const currentItemIds = new Set(editor.items.map((item) => item.id).filter((id): id is string => Boolean(id)))
    const removedItemIds = editor.originalItems
      .map((item) => item.id)
      .filter((id): id is string => Boolean(id && !currentItemIds.has(id)))
    if (removedItemIds.length > 0) {
      const removed = await supabase
        .from('template_items')
        .delete()
        .eq('practice_id', practice.id)
        .eq('template_id', templateId)
        .in('id', removedItemIds)
      if (removed.error) {
        setSaving(false)
        setError(`The template was saved, but removed document requirements could not be deleted: ${removed.error.message}`)
        return
      }
    }

    setSaving(false)
    setEditor(null)
    setMessage(isNew ? 'Template created.' : 'Template changes saved.')
    await load()
  }

  async function createStarters() {
    if (!practice || !canEdit || creatingStarters || missingStarters.length === 0) return
    setError('')
    setMessage('')
    setCreatingStarters(true)
    let createdCount = 0

    for (const starter of missingStarters) {
      const created = await supabase
        .from('checklist_templates')
        .insert({ practice_id: practice.id, name: starter.name })
        .select('id')
        .single()
      if (created.error || !created.data) {
        setCreatingStarters(false)
        setError(created.error?.message ?? `Could not create ${starter.name}.`)
        return
      }
      const rows = starter.types.map((docType, position) => ({
        practice_id: practice.id,
        template_id: created.data.id,
        doc_type: docType,
        label: DOC_TYPES[docType],
        position,
      }))
      const inserted = await supabase.from('template_items').insert(rows)
      if (inserted.error) {
        const rollback = await supabase
          .from('checklist_templates')
          .delete()
          .eq('id', created.data.id)
          .eq('practice_id', practice.id)
        setCreatingStarters(false)
        setError(rollback.error
          ? `Could not add document requirements to ${starter.name}: ${inserted.error.message}. The empty template could not be removed: ${rollback.error.message}`
          : `Could not add document requirements to ${starter.name}: ${inserted.error.message}`)
        return
      }
      createdCount += 1
    }

    setCreatingStarters(false)
    setMessage(createdCount === 0 ? 'All starter templates already exist.' : 'Starter templates created.')
    await load()
  }

  async function createCustomType(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!practice || !canEdit || creatingType || customTypeLoadError) return
    const name = customTypeName.trim()
    if (!name || !canonicalName(name)) {
      setError('Enter a document type name using letters or numbers.')
      return
    }
    if (name.length > 80) {
      setError('Document type names must be 80 characters or fewer.')
      return
    }

    const normalized = canonicalName(name)
    const alreadyExists = [
      ...Object.entries(DOC_TYPES).map(([docType, label]) => ({ docType, name: label })),
      ...customTypes.map((type) => ({ docType: type.doc_type, name: type.name })),
    ].some((type) => (
      canonicalName(type.name) === normalized
      || canonicalName(type.docType.replace(/_/g, ' ')) === normalized
      || type.docType === customTypeKey(name)
    ))
    if (alreadyExists) {
      setError('That document type already exists. Choose a different name.')
      return
    }

    setError('')
    setMessage('')
    setCreatingType(true)
    const created = await supabase
      .from('custom_document_types')
      .insert({
        practice_id: practice.id,
        name,
        doc_type: customTypeKey(name),
      })
      .select('id, name, doc_type')
      .single()
    setCreatingType(false)

    if (created.error || !created.data) {
      if (created.error?.code === '23505') {
        setError('A document type with that name already exists in this practice.')
      } else {
        setError(`Could not create the custom document type: ${created.error?.message ?? 'No record was returned.'}`)
      }
      return
    }

    const newType = created.data as CustomDocumentType
    setCustomTypes((current) => [...current, newType].sort((a, b) => a.name.localeCompare(b.name)))
    setCreatedType(newType)
    setCustomTypeName('')
    setMessage(`“${newType.name}” is now available to reuse in your templates.`)
  }

  async function assign(clientId: string, templateId: string) {
    if (!practice || !canEdit) return
    setError('')
    setMessage('')
    const result = await supabase
      .from('clients')
      .update({ template_id: templateId || null })
      .eq('id', clientId)
      .eq('practice_id', practice.id)
    if (result.error) {
      setError(`Could not update the client assignment: ${result.error.message}`)
      return
    }
    setMessage('Client template assignment updated.')
    await load()
  }

  async function confirmAction() {
    if (!practice || !confirmation || !canEdit) return
    const action = confirmation
    setConfirmation(null)
    setError('')
    setMessage('')

    if (action.kind === 'delete') {
      const result = await supabase
        .from('checklist_templates')
        .delete()
        .eq('id', action.templateId)
        .eq('practice_id', practice.id)
      if (result.error) {
        setError(`Could not delete the template: ${result.error.message}`)
        return
      }
      setMessage('Template deleted. Previously generated checklists remain unchanged.')
      await load()
      return
    }

    const result = await supabase
      .from('clients')
      .update({ template_id: action.templateId })
      .eq('practice_id', practice.id)
      .eq('active', true)
    if (result.error) {
      setError(`Could not assign the template to all active clients: ${result.error.message}`)
      return
    }
    setMessage('Template assigned to all active clients.')
    await load()
  }

  if (!practice) return <main className="templates-loading">Loading templates…</main>

  const customTypeForm = (formId: string) => (
    <form className="template-custom-form" onSubmit={createCustomType}>
      <label htmlFor={formId}>Document type name</label>
      <div className="template-custom-form-row">
        <input
          id={formId}
          value={customTypeName}
          maxLength={80}
          onChange={(event) => setCustomTypeName(event.target.value)}
          placeholder="e.g. Vehicle finance statements"
          disabled={!canEdit || creatingType || Boolean(customTypeLoadError)}
        />
        <button className="primary-button" type="submit" disabled={!canEdit || creatingType || Boolean(customTypeLoadError)}>
          {creatingType ? <LoaderCircle size={15} className="template-spinner" /> : <Plus size={16} />}
          Add document type
        </button>
      </div>
    </form>
  )

  return (
    <main className="templates-page">
      <header className="templates-header">
        <div>
          <p className="templates-eyebrow">WORKSPACE / DOCUMENTS</p>
          <h1>Templates</h1>
          <p>Create reusable document request templates and assign them to your clients.</p>
        </div>
        <div className="templates-header-actions">
          <button
            type="button"
            className="secondary-button"
            onClick={createStarters}
            disabled={!canEdit || creatingStarters || missingStarters.length === 0}
          >
            {creatingStarters ? <LoaderCircle size={15} className="template-spinner" /> : <Sparkles size={15} />}
            {missingStarters.length === 3 ? 'Create 3 starter templates' : 'Add remaining starter templates'}
          </button>
          <button type="button" className="primary-button" onClick={openCreateEditor} disabled={!canEdit}>
            <Plus size={16} />
            Create template
          </button>
        </div>
      </header>

      {!canEdit && (
        <div className="templates-alert warning" role="status">
          <CircleAlert size={16} />
          <span>Only practice owners and managers can change templates or client assignments.</span>
        </div>
      )}
      {message && (
        <div className="templates-alert success" role="status">
          <Check size={16} />
          <span>{message}</span>
        </div>
      )}
      {(error || loadError) && (
        <div className="templates-alert error" role="alert">
          <CircleAlert size={16} />
          <span>{error || loadError}</span>
        </div>
      )}

      <section className="templates-section">
        <div className="templates-section-heading">
          <div>
            <p className="templates-eyebrow">LIBRARY</p>
            <h2>Your templates</h2>
            <p>Reusable document requirements for future reporting periods.</p>
          </div>
          <span className="templates-count">{templates.length} {templates.length === 1 ? 'template' : 'templates'}</span>
        </div>

        {loading ? (
          <div className="templates-empty"><LoaderCircle size={19} className="template-spinner" />Loading your templates…</div>
        ) : loadError ? (
          <div className="templates-empty"><CircleAlert size={19} /><strong>Templates are unavailable</strong><p>Resolve the error above and reload this page to view the library.</p></div>
        ) : templates.length === 0 ? (
          <div className="templates-empty">
            <span className="templates-empty-icon"><Layers3 size={20} /></span>
            <strong>No templates yet</strong>
            <p>Create a template from scratch or start with one of the three practice templates.</p>
            <button type="button" className="primary-button" onClick={openCreateEditor} disabled={!canEdit}>
              <Plus size={15} /> Create your first template
            </button>
          </div>
        ) : (
          <div className="templates-grid">
            {templates.map((template) => {
              const assignedCount = clients.filter((client) => client.template_id === template.id).length
              const preview = template.template_items.slice(0, 3)
              return (
                <article className="template-card" key={template.id}>
                  <div className="template-card-top">
                    <span className="template-card-icon"><FileText size={17} /></span>
                    <div className="template-card-actions">
                      <button type="button" aria-label={`Edit ${template.name}`} title="Edit template" onClick={() => openEditEditor(template)} disabled={!canEdit}>
                        <Pencil size={15} />
                      </button>
                      <button type="button" aria-label={`Duplicate ${template.name}`} title="Duplicate template" onClick={() => duplicateTemplate(template)} disabled={!canEdit}>
                        <Copy size={15} />
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${template.name}`}
                        title="Delete template"
                        className="danger"
                        onClick={() => setConfirmation({ kind: 'delete', templateId: template.id, templateName: template.name })}
                        disabled={!canEdit}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                  <h3>{template.name}</h3>
                  <div className="template-card-stats">
                    <span><FileText size={14} />{template.template_items.length} document {template.template_items.length === 1 ? 'type' : 'types'}</span>
                    <span><Users size={14} />{assignedCount} {assignedCount === 1 ? 'client' : 'clients'}</span>
                  </div>
                  <div className="template-card-preview">
                    {preview.length === 0 ? (
                      <span className="template-card-empty">No document types selected</span>
                    ) : preview.map((item) => <span key={item.id}>{item.label}</span>)}
                    {template.template_items.length > preview.length && (
                      <span className="template-card-more">+{template.template_items.length - preview.length} more</span>
                    )}
                  </div>
                  <button
                    type="button"
                    className="template-assign-all"
                    onClick={() => setConfirmation({
                      kind: 'apply-all',
                      templateId: template.id,
                      templateName: template.name,
                    })}
                    disabled={!canEdit || clients.length === 0}
                  >
                    <Users size={14} /> Assign to all active clients
                  </button>
                </article>
              )
            })}
          </div>
        )}
      </section>

      <section className="templates-section">
        <div className="templates-section-heading">
          <div>
            <p className="templates-eyebrow">CLIENT SETUP</p>
            <h2>Assign templates to clients</h2>
            <p>Choose the requirements used when a client’s future checklist is generated.</p>
          </div>
          <span className="templates-count">{clients.length} active {clients.length === 1 ? 'client' : 'clients'}</span>
        </div>
        <div className="templates-client-panel">
          {loading ? (
            <div className="templates-empty compact"><LoaderCircle size={17} className="template-spinner" />Loading active clients…</div>
          ) : loadError ? (
            <div className="templates-empty compact"><CircleAlert size={18} /><strong>Client assignments are unavailable</strong><p>Resolve the error above and reload this page.</p></div>
          ) : clients.length === 0 ? (
            <div className="templates-empty compact">
              <Users size={20} />
              <strong>No active clients yet</strong>
              <p>Active clients will appear here when they are ready for checklist setup.</p>
            </div>
          ) : (
            <div className="templates-client-list">
              <div className="templates-client-row templates-client-heading">
                <span>Client</span>
                <span>Assigned template</span>
              </div>
              {clients.map((client) => (
                <div className="templates-client-row" key={client.id}>
                  <div className="templates-client-name">
                    <span>{client.name.trim().slice(0, 1).toUpperCase() || '?'}</span>
                    <strong>{client.name}</strong>
                  </div>
                  <FilterMenu
                    id={`template-assignment-${client.id}`}
                    label={`Template for ${client.name}`}
                    value={client.template_id ?? ''}
                    options={[
                      { value: '', label: 'No template assigned' },
                      ...templates.map((template) => ({ value: template.id, label: template.name })),
                    ]}
                    onChange={(templateId) => void assign(client.id, templateId)}
                    variant="field"
                    disabled={!canEdit || loading}
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="templates-section custom-type-section">
        <div className="templates-section-heading">
          <div>
            <p className="templates-eyebrow">REUSABLE LIBRARY</p>
            <h2>Custom document types</h2>
            <p>Create your own document types to match the specific requirements of your accounting practice.</p>
          </div>
          <span className="templates-count">{customTypes.length} {customTypes.length === 1 ? 'custom type' : 'custom types'}</span>
        </div>
        <div className="templates-custom-panel">
          {customTypeForm('custom-document-type-name')}
          {customTypeLoadError ? (
            <div className="templates-alert warning" role="status"><CircleAlert size={16} /><span>{customTypeLoadError}</span></div>
          ) : customTypes.length === 0 ? (
            <div className="template-custom-empty">
              <FileText size={17} />
              <span>No custom document types yet. New types will be available to reuse in any template.</span>
            </div>
          ) : (
            <div className="template-custom-library">
              {customTypes.map((type) => (
                <span className="template-custom-chip" key={type.id}>
                  <FileText size={14} />{type.name}
                </span>
              ))}
            </div>
          )}
        </div>
      </section>

      {editor && (
        <div className="templates-overlay" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !saving && !creatingType) setEditor(null)
        }}>
          <section className="templates-dialog template-editor-dialog" role="dialog" aria-modal="true" aria-labelledby="template-editor-title">
            <header className="templates-dialog-header">
              <div>
                <p className="templates-eyebrow">{editor.templateId ? 'EDIT TEMPLATE' : 'NEW TEMPLATE'}</p>
                <h2 id="template-editor-title">{editor.templateId ? 'Edit template' : 'Create template'}</h2>
              </div>
              <button type="button" className="templates-icon-button" aria-label="Close template editor" onClick={() => setEditor(null)} disabled={saving || creatingType}>
                <X size={18} />
              </button>
            </header>
            <div>
              <div className="templates-dialog-body">
                {error && (
                  <div className="templates-alert error" role="alert">
                    <CircleAlert size={16} />
                    <span>{error}</span>
                  </div>
                )}
                <label className="templates-field-label" htmlFor="template-name">Template name</label>
                <input
                  id="template-name"
                  className="templates-text-input"
                  value={editor.name}
                  onChange={(event) => setEditor((current) => current ? { ...current, name: event.target.value } : current)}
                  placeholder="e.g. Monthly bookkeeping"
                  maxLength={100}
                  autoFocus
                  disabled={!canEdit || saving}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      void saveTemplate()
                    }
                  }}
                />

                <div className="template-editor-columns">
                  <section className="template-editor-requirements">
                    <div className="template-editor-section-heading">
                      <div>
                        <h3>Document requirements</h3>
                        <p>Add, remove or reorder the documents requested for this template.</p>
                      </div>
                      <span>{editor.items.length}</span>
                    </div>
                    {editor.items.length === 0 ? (
                      <div className="template-editor-empty">
                        <FileText size={18} />
                        <strong>No document types selected</strong>
                        <span>Add requirements from the library.</span>
                      </div>
                    ) : (
                      <ol className="template-editor-item-list">
                        {editor.items.map((item, index) => (
                          <li key={item.id ?? item.doc_type}>
                            <span className="template-item-position">{String(index + 1).padStart(2, '0')}</span>
                            <strong>{item.label}</strong>
                            <div className="template-item-actions">
                              <button type="button" aria-label={`Move ${item.label} up`} title="Move up" onClick={() => moveEditorItem(index, -1)} disabled={index === 0 || saving}>
                                <ArrowUp size={14} />
                              </button>
                              <button type="button" aria-label={`Move ${item.label} down`} title="Move down" onClick={() => moveEditorItem(index, 1)} disabled={index === editor.items.length - 1 || saving}>
                                <ArrowDown size={14} />
                              </button>
                              <button type="button" aria-label={`Remove ${item.label}`} title="Remove" className="danger" onClick={() => removeFromEditor(item.doc_type)} disabled={saving}>
                                <X size={15} />
                              </button>
                            </div>
                          </li>
                        ))}
                      </ol>
                    )}
                  </section>

                  <section className="template-editor-library">
                    <div className="template-editor-section-heading">
                      <div>
                        <h3>Document type library</h3>
                        <p>Add existing types to this template. Creating a type does not add it automatically.</p>
                      </div>
                    </div>
                    <h4>Standard document types</h4>
                    <div className="template-type-options">
                      {Object.entries(DOC_TYPES).map(([docType, label]) => {
                        const included = editor.items.some((item) => item.doc_type === docType)
                        return (
                          <div className="template-type-option" key={docType}>
                            <span>{label}</span>
                            <button type="button" onClick={() => addToEditor(docType, label)} disabled={included || saving}>
                              {included ? <><Check size={14} /> Added</> : <><Plus size={14} /> Add</>}
                            </button>
                          </div>
                        )
                      })}
                    </div>
                    <div className="template-custom-picker-heading">
                      <h4>Custom document types</h4>
                      <span>{customTypes.length}</span>
                    </div>
                    <label className="template-search">
                      <Search size={15} />
                      <input
                        value={customSearch}
                        onChange={(event) => setCustomSearch(event.target.value)}
                        placeholder="Search custom types"
                        aria-label="Search custom document types"
                      />
                    </label>
                    <div className="template-type-options custom">
                      {customTypeLoadError ? (
                        <p className="template-type-no-results">{customTypeLoadError}</p>
                      ) : customTypes
                        .filter((type) => type.name.toLowerCase().includes(customSearch.trim().toLowerCase()))
                        .map((type) => {
                          const included = editor.items.some((item) => item.doc_type === type.doc_type)
                          return (
                            <div className="template-type-option" key={type.id}>
                              <span>{type.name}</span>
                              <button type="button" onClick={() => addToEditor(type.doc_type, type.name)} disabled={included || saving}>
                                {included ? <><Check size={14} /> Added</> : <><Plus size={14} /> Add</>}
                              </button>
                            </div>
                          )
                        })}
                      {customTypes.length > 0 && customTypes.every((type) => !type.name.toLowerCase().includes(customSearch.trim().toLowerCase())) && (
                        <p className="template-type-no-results">No custom types match that search.</p>
                      )}
                      {customTypes.length === 0 && <p className="template-type-no-results">Create a custom type below to make it reusable.</p>}
                    </div>
                    {createdType && (
                      <div className="template-created-type">
                        <span><Check size={14} /> “{createdType.name}” is saved and reusable.</span>
                        {editor.items.some((item) => item.doc_type === createdType.doc_type) ? (
                          <span className="template-added-draft">Included in this draft</span>
                        ) : (
                          <button type="button" onClick={() => addToEditor(createdType.doc_type, createdType.name)} disabled={saving}>
                            <Plus size={14} /> Add to this template
                          </button>
                        )}
                      </div>
                    )}
                    <div className="template-create-type">
                      <h4>Create a reusable document type</h4>
                      <p>Save it to your practice library first, then add it to this template.</p>
                      {customTypeLoadError
                        ? <p className="template-type-no-results">{customTypeLoadError}</p>
                        : customTypeForm('editor-custom-document-type-name')}
                    </div>
                  </section>
                </div>
              </div>
              <footer className="templates-dialog-footer">
                <button type="button" className="secondary-button" onClick={() => setEditor(null)} disabled={saving || creatingType}>Cancel</button>
                <button type="button" className="primary-button" onClick={() => void saveTemplate()} disabled={!canEdit || saving}>
                  {saving ? <LoaderCircle size={15} className="template-spinner" /> : <Check size={15} />}
                  {saving ? 'Saving…' : 'Save template'}
                </button>
              </footer>
            </div>
          </section>
        </div>
      )}

      {confirmation && (
        <div className="templates-overlay" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setConfirmation(null)
        }}>
          <section className="templates-dialog templates-confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="template-confirm-title">
            <header className="templates-dialog-header">
              <div>
                <p className="templates-eyebrow">{confirmation.kind === 'delete' ? 'DELETE TEMPLATE' : 'CLIENT ASSIGNMENTS'}</p>
                <h2 id="template-confirm-title">
                  {confirmation.kind === 'delete' ? 'Delete this template?' : 'Apply template to all active clients?'}
                </h2>
              </div>
              <button type="button" className="templates-icon-button" aria-label="Close confirmation" onClick={() => setConfirmation(null)}>
                <X size={18} />
              </button>
            </header>
            <div className="templates-confirm-copy">
              {confirmation.kind === 'delete' ? (
                <p><strong>{confirmation.templateName}</strong> will be removed. Previously generated reporting-period checklists will remain unchanged.</p>
              ) : (
                <p><strong>{confirmation.templateName}</strong> will replace the assigned template for all {clients.length} active clients, including clients who already have a different assignment.</p>
              )}
            </div>
            <footer className="templates-dialog-footer">
              <button type="button" className="secondary-button" onClick={() => setConfirmation(null)}>Cancel</button>
              <button
                type="button"
                className={confirmation.kind === 'delete' ? 'template-danger-button' : 'primary-button'}
                onClick={confirmAction}
              >
                {confirmation.kind === 'delete' ? <><Trash2 size={15} /> Delete template</> : <><Users size={15} /> Apply to all clients</>}
              </button>
            </footer>
          </section>
        </div>
      )}
    </main>
  )
}

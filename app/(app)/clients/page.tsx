'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import Papa from 'papaparse'
import {
  Check,
  Mail,
  MoreHorizontal,
  Phone,
  Search,
  Upload,
  UserPlus,
  Users,
  X,
  CircleAlert,
} from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'
import { canManage } from '@/lib/roles'

type Client = {
  id: string
  name: string
  contact_name: string | null
  email: string | null
  phone: string | null
  preferred_channel: string
  period_type: string
  active: boolean
  chasing_paused: boolean
}

type ImportRow = {
  practice_id: string
  name: string
  contact_name: string | null
  email: string | null
  phone: string | null
  preferred_channel: string
  period_type: string
  duplicate: boolean
}

export default function ClientsPage() {
  const practice = usePractice()
  const [clients, setClients] = useState<Client[]>([])
  const [search, setSearch] = useState('')
  const [showInactive, setShowInactive] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [importPreview, setImportPreview] = useState<ImportRow[]>([])
  const [importFileName, setImportFileName] = useState('')
  const [openActions, setOpenActions] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)

  useEffect(() => {
    const query = new URLSearchParams(window.location.search).get('search')
    if (query) setSearch(query)
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    const { data, error } = await supabase
      .from('clients')
      .select('id, name, contact_name, email, phone, preferred_channel, period_type, active, chasing_paused')
      .order('name')
    if (error) setError(error.message)
    else setClients((data as Client[]) ?? [])
    setLoading(false)
  }, [])

  useEffect(() => {
    if (practice) load()
  }, [practice, load])

  function handleCsv(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file || !practice) return
    setError('')
    setMessage('')
    setImportPreview([])
    setImportFileName(file.name)

    Papa.parse<Record<string, string>>(file, {
      header: true,
      skipEmptyLines: true,
      transformHeader: (header) => header.trim().toLowerCase(),
      complete: (result) => {
        const channels = ['whatsapp', 'email', 'sms']
        const periods = ['monthly', 'quarterly']
        const rows: ImportRow[] = []
        let skipped = 0

        for (const record of result.data) {
          const name = (record.name ?? '').trim()
          if (!name) {
            skipped++
            continue
          }
          const email = (record.email ?? '').trim() || null
          const phone = (record.phone ?? '').trim() || null
          const channel = (record.preferred_channel ?? '').trim().toLowerCase()
          const period = (record.period_type ?? '').trim().toLowerCase()
          const duplicate = clients.some((client) =>
            client.name.trim().toLowerCase() === name.toLowerCase() ||
            (email && client.email?.trim().toLowerCase() === email.toLowerCase())
          )
          rows.push({
            practice_id: practice.id,
            name,
            contact_name: (record.contact_name ?? '').trim() || null,
            email,
            phone,
            preferred_channel: channels.includes(channel) ? channel : 'whatsapp',
            period_type: periods.includes(period) ? period : 'monthly',
            duplicate,
          })
        }

        if (rows.length === 0) {
          setError('No valid rows found. Make sure the file has a "name" column.')
          setImportFileName('')
          return
        }
        setImportPreview(rows)
        if (skipped > 0) setMessage(`${skipped} row${skipped === 1 ? '' : 's'} without a name will be skipped.`)
      },
      error: (parseError) => setError(`Could not read the file: ${parseError.message}`),
    })
    e.target.value = ''
  }

  async function confirmImport() {
    if (!practice || !importPreview.length) return
    const newRows = importPreview.filter((row) => !row.duplicate)
    if (newRows.length === 0) {
      setError('There are no new clients to import.')
      return
    }
    setImporting(true)
    setError('')
    const { error } = await supabase
      .from('clients')
      .insert(newRows.map(({ duplicate: _duplicate, ...row }) => row))
    setImporting(false)
    if (error) {
      setError(`Import failed: ${error.message}`)
      return
    }
    setMessage(`Imported ${newRows.length} client${newRows.length === 1 ? '' : 's'}.`)
    setImportPreview([])
    setImportFileName('')
    load()
  }

  async function togglePaused(client: Client) {
    setError('')
    const { error } = await supabase
      .from('clients')
      .update({ chasing_paused: !client.chasing_paused })
      .eq('id', client.id)
    if (error) setError(error.message)
    else {
      setOpenActions(null)
      load()
    }
  }

  const visible = useMemo(() => {
    const query = search.trim().toLowerCase()
    return clients.filter((client) => {
      if (!showInactive && !client.active) return false
      if (!query) return true
      return (
        client.name.toLowerCase().includes(query) ||
        (client.contact_name ?? '').toLowerCase().includes(query) ||
        (client.email ?? '').toLowerCase().includes(query) ||
        (client.phone ?? '').includes(query)
      )
    })
  }, [clients, search, showInactive])

  const activeCount = clients.filter((client) => client.active).length

  if (!practice) return <p className="p-10">Loading...</p>

  return (
    <main className="clients-page">
      <section className="clients-header">
        <div>
          <p className="clients-eyebrow">Workspace</p>
          <h1>Clients</h1>
          <p>Manage your clients and their bookkeeping information.</p>
        </div>
        {canManage(practice.role) && (
          <div className="clients-actions">
            <label className="secondary-button">
              <Upload size={16} />
              Import CSV
              <input type="file" accept=".csv,text/csv" onChange={handleCsv} hidden />
            </label>
            <Link href="/clients/new" className="primary-button">
              <UserPlus size={16} />
              Add client
            </Link>
          </div>
        )}
      </section>

      {(message || error) && (
        <div className={error ? 'clients-alert error' : 'clients-alert success'} role="alert">
          {error ? <CircleAlert size={16} /> : <Check size={16} />}
          <span>{error || message}</span>
          <button type="button" onClick={() => { setError(''); setMessage('') }} aria-label="Dismiss">
            <X size={14} />
          </button>
        </div>
      )}

      {importPreview.length > 0 && (
        <section className="import-preview">
          <div className="import-preview-header">
            <div>
              <p className="import-title">Import preview</p>
              <p>{importFileName} · {importPreview.length} rows · {importPreview.filter((row) => row.duplicate).length} possible duplicate(s)</p>
            </div>
            <button type="button" onClick={() => { setImportPreview([]); setImportFileName('') }} aria-label="Close import preview">
              <X size={16} />
            </button>
          </div>
          <div className="import-preview-table">
            <table>
              <thead><tr><th>Client</th><th>Contact</th><th>Email</th><th>Status</th></tr></thead>
              <tbody>
                {importPreview.slice(0, 5).map((row, index) => (
                  <tr key={`${row.name}-${index}`}>
                    <td>{row.name}</td>
                    <td>{row.contact_name || '—'}</td>
                    <td>{row.email || '—'}</td>
                    <td>{row.duplicate ? <span className="status-chip warning">Possible duplicate</span> : <span className="status-chip success">Ready</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="import-preview-footer">
            <span>{importPreview.filter((row) => !row.duplicate).length} new client(s) will be imported.</span>
            <button type="button" className="secondary-button" onClick={() => setImportPreview([])}>Cancel</button>
            <button type="button" className="primary-button" onClick={confirmImport} disabled={importing}>
              {importing ? 'Importing...' : 'Confirm import'}
            </button>
          </div>
        </section>
      )}

      <section className="clients-toolbar">
        <label className="client-search">
          <Search size={16} />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search name, contact, email or phone"
            aria-label="Search clients"
          />
          {search && (
            <button type="button" onClick={() => setSearch('')} aria-label="Clear search">
              <X size={14} />
            </button>
          )}
        </label>
        <label className="inactive-filter">
          <input type="checkbox" checked={showInactive} onChange={(event) => setShowInactive(event.target.checked)} />
          <span>Show inactive</span>
        </label>
        <span className="client-count">
          {visible.length} {visible.length === 1 ? 'client' : 'clients'}
          {!showInactive && activeCount !== visible.length ? ` · ${activeCount} active` : ''}
        </span>
      </section>

      <section className="clients-table-panel">
        <div className="table-wrap clients-table-wrap">
          <table>
            <thead>
              <tr>
                <th>Client</th>
                <th>Contact</th>
                <th>Email</th>
                <th>Phone</th>
                <th>Channel</th>
                <th>Period</th>
                <th><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={7} className="client-table-state"><span className="loading-dot" />Loading clients...</td></tr>
              ) : visible.length === 0 ? (
                <tr>
                  <td colSpan={7}>
                    <div className="client-empty-state">
                      <span className="empty-icon"><Users size={20} /></span>
                      <strong>{clients.length === 0 ? 'No clients yet' : 'No matching clients'}</strong>
                      <p>{clients.length === 0 ? 'Add your first client or import a CSV file.' : 'Try changing your search or inactive filter.'}</p>
                      {clients.length === 0 && canManage(practice.role) && (
                        <Link href="/clients/new" className="primary-button"><UserPlus size={16} />Add client</Link>
                      )}
                    </div>
                  </td>
                </tr>
              ) : visible.map((client) => (
                <tr key={client.id} className={!client.active ? 'inactive-row' : undefined}>
                  <td>
                    <div className="client-name-cell">
                      <span className="client-avatar">{client.name.slice(0, 1).toUpperCase()}</span>
                      <div>
                        <Link href={`/clients/${client.id}`}>{client.name}</Link>
                        <div className="client-badges">
                          {!client.active && <span className="status-chip inactive">Inactive</span>}
                          {client.chasing_paused && <span className="status-chip warning">Paused</span>}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td>{client.contact_name || <span className="muted-value">—</span>}</td>
                  <td>
                    {client.email ? (
                      <a className="table-contact" href={`mailto:${client.email}`}><Mail size={14} />{client.email}</a>
                    ) : <span className="muted-value">—</span>}
                  </td>
                  <td>
                    {client.phone ? (
                      <a className="table-contact" href={`tel:${client.phone}`}><Phone size={14} />{client.phone}</a>
                    ) : <span className="muted-value">—</span>}
                  </td>
                  <td><span className="channel-value">{client.preferred_channel}</span></td>
                  <td><span className="period-value">{client.period_type}</span></td>
                  <td className="client-actions-cell">
                    <button type="button" className="row-menu-button" onClick={() => setOpenActions(openActions === client.id ? null : client.id)} aria-label={`Actions for ${client.name}`}>
                      <MoreHorizontal size={17} />
                    </button>
                    {openActions === client.id && (
                      <div className="row-menu">
                        <Link href={`/clients/${client.id}`}>Open profile</Link>
                        {canManage(practice.role) && (
                          <button type="button" onClick={() => togglePaused(client)}>
                            {client.chasing_paused ? 'Resume reminders' : 'Pause reminders'}
                          </button>
                        )}
                      </div>
                    )}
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

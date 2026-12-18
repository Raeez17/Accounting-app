'use client'

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import {
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  CircleAlert,
  Clock3,
  FileCheck2,
  Plus,
  Search,
  Users,
  X,
} from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'
import { canWrite } from '@/lib/roles'
import FilterMenu from '@/components/FilterMenu'

type CItem = { id: string; label: string; status: string }
type PeriodRow = {
  id: string
  client_id: string
  start_date: string
  end_date: string
  due_date: string | null
  clients: { name: string } | null
  checklist_items: CItem[]
}

const STATUSES = [
  { value: 'pending', label: 'Pending' },
  { value: 'received', label: 'Received' },
  { value: 'not_applicable', label: 'Not applicable' },
] as const
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const COMPLETION_FILTERS = [
  { value: 'all', label: 'All statuses' },
  { value: 'complete', label: 'Complete' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'not_started', label: 'Not started' },
  { value: 'no_template', label: 'No template' },
]
const DUE_FILTERS = [
  { value: 'all', label: 'All due dates' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'due_7', label: 'Due within 7 days' },
]

const one = <T,>(value: T | T[] | null): T | null =>
  Array.isArray(value) ? value[0] ?? null : value ?? null

function applicableItems(period: PeriodRow) {
  return period.checklist_items.filter((item) => item.status !== 'not_applicable')
}

function receivedItems(period: PeriodRow) {
  return applicableItems(period).filter((item) => item.status === 'received').length
}

function periodProgress(period: PeriodRow) {
  const applicable = applicableItems(period).length
  const received = receivedItems(period)
  return { applicable, received, percent: applicable ? Math.round((received / applicable) * 100) : 0 }
}

function formatDate(value: string) {
  return new Date(value + 'T12:00:00').toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

function formatPeriod(value: string) {
  return new Date(value + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', year: 'numeric' })
}

export default function PeriodsPage() {
  const practice = usePractice()
  const [month, setMonth] = useState('')
  const [calendarYear, setCalendarYear] = useState<number | null>(null)
  const [monthPickerOpen, setMonthPickerOpen] = useState(false)
  const [today, setToday] = useState('')
  const [periods, setPeriods] = useState<PeriodRow[]>([])
  const [open, setOpen] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [completionFilter, setCompletionFilter] = useState('all')
  const [dueFilter, setDueFilter] = useState('all')
  const [loading, setLoading] = useState(true)
  const [generating, setGenerating] = useState(false)
  const [updating, setUpdating] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const monthPickerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const now = new Date()
    setToday(now.toISOString().slice(0, 10))
    setMonth(now.toISOString().slice(0, 7))
  }, [])

  useEffect(() => {
    if (!monthPickerOpen) return
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (event.target instanceof Node && !monthPickerRef.current?.contains(event.target)) {
        setMonthPickerOpen(false)
      }
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMonthPickerOpen(false)
    }
    document.addEventListener('pointerdown', closeOnOutsideClick)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [monthPickerOpen])

  const load = useCallback(async () => {
    if (!month) return
    setLoading(true)
    setError('')
    const { data, error } = await supabase
      .from('periods')
      .select('id, client_id, start_date, end_date, due_date, clients(name), checklist_items(id, label, status)')
      .eq('start_date', `${month}-01`)
      .order('start_date')
    if (error) setError(error.message)
    else {
      const rows = (((data as unknown) as Array<Omit<PeriodRow, 'clients'> & { clients: { name: string } | { name: string }[] | null }>) ?? []).map((row) => ({
        ...row,
        clients: one(row.clients),
      }))
      rows.sort((a, b) => (a.clients?.name ?? '').localeCompare(b.clients?.name ?? ''))
      setPeriods(rows)
    }
    setLoading(false)
  }, [month])

  useEffect(() => {
    if (practice && month) load()
  }, [practice, month, load])

  async function generate() {
    if (!month || generating) return
    setError('')
    setMessage('')
    setGenerating(true)
    const { data, error } = await supabase.rpc('generate_periods', { p_month: `${month}-01` })
    setGenerating(false)
    if (error) {
      setError(error.message)
      return
    }
    setMessage(
      data === 0
        ? 'Nothing new to create. Periods already exist for this month or no clients are due.'
        : `Created ${data} new period${data === 1 ? '' : 's'} for ${formatPeriod(`${month}-01`)}.`
    )
    await load()
  }

  async function setStatus(itemId: string, status: string) {
    if (!canWrite(practice?.role)) return
    setUpdating(itemId)
    setError('')
    setMessage('')
    const { error } = await supabase.from('checklist_items').update({ status }).eq('id', itemId)
    setUpdating(null)
    if (error) {
      setError(error.message)
      return
    }
    setMessage('Checklist item updated.')
    await load()
  }

  const totals = useMemo(() => {
    const applicable = periods.reduce((sum, period) => sum + applicableItems(period).length, 0)
    const received = periods.reduce((sum, period) => sum + receivedItems(period), 0)
    const pending = periods.reduce(
      (sum, period) => sum + applicableItems(period).filter((item) => item.status === 'pending').length,
      0
    )
    const notApplicable = periods.reduce(
      (sum, period) => sum + period.checklist_items.filter((item) => item.status === 'not_applicable').length,
      0
    )
    return {
      clients: new Set(periods.map((period) => period.clients?.name).filter(Boolean)).size,
      checklists: periods.length,
      applicable,
      received,
      pending,
      notApplicable,
      percent: applicable ? Math.round((received / applicable) * 100) : 0,
    }
  }, [periods])

  const visible = useMemo(() => periods.filter((period) => {
    const name = period.clients?.name ?? ''
    if (search.trim() && !name.toLowerCase().includes(search.trim().toLowerCase())) return false

    const progress = periodProgress(period)
    if (completionFilter === 'complete' && progress.applicable > 0 && progress.percent !== 100) return false
    if (completionFilter === 'in_progress' && (progress.percent === 0 || progress.percent === 100)) return false
    if (completionFilter === 'not_started' && progress.percent !== 0) return false
    if (completionFilter === 'no_template' && progress.applicable !== 0) return false

    if (dueFilter !== 'all' && period.due_date) {
      const due = new Date(period.due_date + 'T23:59:59')
      const now = today ? new Date(today + 'T00:00:00') : new Date()
      if (dueFilter === 'overdue' && !(due < now && progress.percent < 100)) return false
      if (dueFilter === 'due_7') {
        const inSeven = new Date(now)
        inSeven.setDate(inSeven.getDate() + 7)
        if (!(due >= now && due <= inSeven && progress.percent < 100)) return false
      }
    } else if (dueFilter === 'overdue' || dueFilter === 'due_7') {
      return false
    }
    return true
  }), [periods, search, completionFilter, dueFilter, today])

  if (!practice) return <p className="p-10">Loading...</p>

  function dueState(period: PeriodRow) {
    if (!period.due_date) return { label: 'No due date', tone: 'neutral' }
    const progress = periodProgress(period)
    const due = new Date(period.due_date + 'T23:59:59')
    const now = today ? new Date(today + 'T00:00:00') : new Date()
    if (due < now && progress.percent < 100) return { label: 'Overdue', tone: 'overdue' }
    const inSeven = new Date(now)
    inSeven.setDate(inSeven.getDate() + 7)
    if (due <= inSeven && progress.percent < 100) return { label: 'Due soon', tone: 'soon' }
    return { label: formatDate(period.due_date), tone: 'neutral' }
  }

  function progressState(period: PeriodRow) {
    const progress = periodProgress(period)
    if (progress.applicable === 0) return { label: 'No template', tone: 'neutral' }
    if (progress.percent === 100) return { label: 'Complete', tone: 'complete' }
    if (progress.percent === 0) {
      const due = dueState(period)
      return { label: due.tone === 'overdue' ? 'Overdue' : 'Not started', tone: due.tone === 'overdue' ? 'overdue' : 'neutral' }
    }
    const due = dueState(period)
    if (due.tone === 'overdue') return { label: 'Overdue', tone: 'overdue' }
    if (due.tone === 'soon') return { label: 'Attention', tone: 'soon' }
    return { label: 'In progress', tone: 'progress' }
  }

  return (
    <main className="checklists-page">
      <section className="checklists-header">
        <div>
          <p className="checklists-eyebrow">Workspace</p>
          <h1>Monthly Checklists</h1>
          <p>Track monthly document requirements and monitor collection progress across your clients.</p>
        </div>
        <div className="checklists-actions">
          <div className="month-picker" ref={monthPickerRef}>
            <button
              className="month-field"
              type="button"
              aria-label="Choose checklist month"
              aria-haspopup="dialog"
              aria-expanded={monthPickerOpen}
              onClick={() => {
                if (!monthPickerOpen) {
                  const year = month ? Number(month.slice(0, 4)) : today ? Number(today.slice(0, 4)) : new Date().getFullYear()
                  setCalendarYear(year)
                }
                setMonthPickerOpen(!monthPickerOpen)
              }}
            >
              <CalendarDays size={16} />
              <span>{month ? formatPeriod(`${month}-01`) : 'Choose month'}</span>
              <ChevronDown size={14} className={monthPickerOpen ? 'month-field-chevron open' : 'month-field-chevron'} />
            </button>
            {monthPickerOpen && (
              <div className="month-picker-popover" role="dialog" aria-label="Choose checklist month">
                <div className="month-picker-heading">
                  <button type="button" aria-label="Previous year" onClick={() => setCalendarYear((year) => (year ?? new Date().getFullYear()) - 1)}>
                    <ChevronLeft size={16} />
                  </button>
                  <strong>{calendarYear ?? new Date().getFullYear()}</strong>
                  <button type="button" aria-label="Next year" onClick={() => setCalendarYear((year) => (year ?? new Date().getFullYear()) + 1)}>
                    <ChevronRight size={16} />
                  </button>
                </div>
                <div className="month-picker-grid">
                  {MONTHS.map((label, index) => {
                    const value = `${calendarYear ?? new Date().getFullYear()}-${String(index + 1).padStart(2, '0')}`
                    const isCurrent = today.slice(0, 7) === value
                    return (
                      <button
                        key={label}
                        type="button"
                        className={`${month === value ? 'selected ' : ''}${isCurrent ? 'current' : ''}`.trim()}
                        aria-pressed={month === value}
                        aria-current={isCurrent ? 'date' : undefined}
                        onClick={() => {
                          setMonth(value)
                          setMonthPickerOpen(false)
                        }}
                      >
                        {label}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
          <button className="generate-button" type="button" onClick={generate} disabled={!month || generating}>
            {generating ? <span className="button-spinner" /> : <Plus size={16} />}
            {generating ? 'Generating...' : 'Generate for this month'}
          </button>
        </div>
      </section>

      {(message || error) && (
        <div className={error ? 'checklist-alert error' : 'checklist-alert success'} role="alert">
          {error ? <CircleAlert size={16} /> : <CheckCircle2 size={16} />}
          <span>{error || message}</span>
          <button type="button" onClick={() => { setError(''); setMessage('') }} aria-label="Dismiss">
            <X size={14} />
          </button>
        </div>
      )}

      {loading ? (
        <div className="checklist-loading"><span className="loading-dot" />Loading monthly checklists...</div>
      ) : (
        <>
          <section className="checklist-kpis" aria-label="Monthly checklist summary">
            <div className="checklist-kpi">
              <span className="checklist-kpi-icon"><Users size={18} /></span>
              <div><p>Total clients</p><strong>{totals.clients}</strong><span>With periods this month</span></div>
            </div>
            <div className="checklist-kpi">
              <span className="checklist-kpi-icon purple"><ClipboardCheck size={18} /></span>
              <div><p>Checklists generated</p><strong>{totals.checklists}</strong><span>{formatPeriod(`${month}-01`)}</span></div>
            </div>
            <div className="checklist-kpi">
              <span className="checklist-kpi-icon green"><FileCheck2 size={18} /></span>
              <div><p>Documents received</p><strong>{totals.received}</strong><span>{totals.applicable} applicable documents</span></div>
            </div>
            <div className="checklist-kpi">
              <span className="checklist-kpi-icon amber"><Clock3 size={18} /></span>
              <div><p>Overall completion</p><strong>{totals.percent}%</strong><span>{totals.pending} pending · {totals.notApplicable} not applicable</span></div>
            </div>
          </section>

          <section className="collection-panel">
            <div className="collection-heading">
              <div><p>Collection progress</p><span>Applicable document requirements</span></div>
              <strong>{totals.received} / {totals.applicable} received</strong>
            </div>
            <div className="collection-bar">
              <span className="collection-received" style={{ width: `${totals.applicable ? (totals.received / totals.applicable) * 100 : 0}%` }} />
              <span className="collection-pending" style={{ width: `${totals.applicable ? (totals.pending / totals.applicable) * 100 : 0}%` }} />
            </div>
            <div className="collection-legend">
              <span><i className="received" />Received {totals.received}</span>
              <span><i className="pending" />Pending {totals.pending}</span>
              <span><i className="not-applicable" />Not applicable {totals.notApplicable}</span>
            </div>
          </section>

          <section className="checklists-table-panel">
            {periods.length > 0 && (
              <div className="checklist-toolbar">
                <label className="checklist-search">
                  <Search size={16} />
                  <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search clients" aria-label="Search clients" />
                  {search && <button type="button" onClick={() => setSearch('')} aria-label="Clear search"><X size={14} /></button>}
                </label>
                <FilterMenu
                  id="checklist-completion-filter"
                  label="Completion status"
                  value={completionFilter}
                  options={COMPLETION_FILTERS}
                  onChange={setCompletionFilter}
                />
                <FilterMenu
                  id="checklist-due-filter"
                  label="Due date"
                  value={dueFilter}
                  options={DUE_FILTERS}
                  onChange={setDueFilter}
                />
                <span className="checklist-count">{visible.length} of {periods.length} checklists</span>
              </div>
            )}

            {periods.length === 0 ? (
              <div className="checklist-empty">
                <span className="checklist-empty-icon"><ClipboardCheck size={22} /></span>
                <h2>No checklists generated yet</h2>
                <p>Generate monthly checklists to create document requirements for clients assigned to checklist templates.</p>
                <div>
                  <button type="button" className="generate-button" onClick={generate} disabled={generating}>
                    {generating ? 'Generating...' : 'Generate for this month'}
                  </button>
                  <Link href="/templates" className="templates-link">Manage checklist templates</Link>
                </div>
              </div>
            ) : (
              <div className="checklists-table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Client</th>
                      <th>Period</th>
                      <th>Due</th>
                      <th>Progress</th>
                      <th><span className="sr-only">Expand</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.length === 0 ? (
                      <tr><td colSpan={5} className="checklist-no-results">No checklists match these filters.</td></tr>
                    ) : visible.map((period) => {
                      const progress = periodProgress(period)
                      const state = progressState(period)
                      const due = dueState(period)
                      const isOpen = open === period.id
                      return (
                        <Fragment key={period.id}>
                          <tr className={isOpen ? 'checklist-row expanded' : 'checklist-row'}>
                            <td>
                              <Link className="checklist-client" href={`/clients/${period.client_id}`}>
                                {period.clients?.name ?? 'Unknown client'}
                              </Link>
                            </td>
                            <td>
                              <div className="period-range">
                                <strong>{formatPeriod(period.start_date)}</strong>
                                <span>{formatDate(period.start_date)} – {formatDate(period.end_date)}</span>
                              </div>
                            </td>
                            <td>
                              {period.due_date ? (
                                <div className={`due-date ${due.tone}`}>
                                  <span>{due.tone === 'overdue' ? 'Overdue' : due.tone === 'soon' ? 'Due soon' : 'Due'}</span>
                                  <strong>{formatDate(period.due_date)}</strong>
                                </div>
                              ) : <span className="muted-value">No due date</span>}
                            </td>
                            <td>
                              <div className="client-progress">
                                <div className="client-progress-heading">
                                  <span className={`progress-state ${state.tone}`}>{state.label}</span>
                                  <strong>{progress.received} / {progress.applicable} received</strong>
                                </div>
                                <div className="client-progress-track">
                                  <span className={progress.percent === 100 ? 'complete' : state.tone === 'overdue' ? 'overdue' : ''} style={{ width: `${progress.percent}%` }} />
                                </div>
                                <span className="progress-percent">{progress.percent}% complete</span>
                              </div>
                            </td>
                            <td className="checklist-expand-cell">
                              <button type="button" onClick={() => setOpen(isOpen ? null : period.id)} aria-expanded={isOpen} aria-label={isOpen ? 'Collapse checklist' : 'Expand checklist'}>
                                {isOpen ? <ChevronDown size={17} /> : <ChevronRight size={17} />}
                              </button>
                            </td>
                          </tr>
                          {isOpen && (
                            <tr className="checklist-detail-row">
                              <td colSpan={5}>
                                <div className="checklist-detail">
                                  {period.checklist_items.length === 0 ? (
                                    <div className="checklist-detail-empty">
                                      <span>This client has no template items.</span>
                                      <Link href="/templates">Manage templates</Link>
                                    </div>
                                  ) : period.checklist_items.map((item) => (
                                    <div className="checklist-item" key={item.id}>
                                      <div className="checklist-item-name">
                                        <span className={`item-status-icon ${item.status}`}><FileCheck2 size={15} /></span>
                                        <strong>{item.label}</strong>
                                      </div>
                                      <select
                                        value={item.status}
                                        disabled={!canWrite(practice.role) || updating === item.id}
                                        onChange={(event) => setStatus(item.id, event.target.value)}
                                        className={`item-status-select ${item.status}`}
                                        aria-label={`Status for ${item.label}`}
                                      >
                                        {STATUSES.map((status) => (
                                          <option key={status.value} value={status.value}>{status.label}</option>
                                        ))}
                                      </select>
                                    </div>
                                  ))}
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </main>
  )
}

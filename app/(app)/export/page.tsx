'use client'
import { useCallback, useEffect, useMemo, useState } from 'react'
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
  toCsv,
} from '@/lib/exportFormat'

type Saved = {
  id: string
  name: string
  kind: Kind
  columns: Col[]
  date_fmt: Opts['dateFmt']
  decimal_sep: Opts['decimal']
  delimiter: Opts['delimiter']
}

const one = (v: any) => (Array.isArray(v) ? v[0] ?? null : v ?? null)
const chunk = <T,>(a: T[], n: number) => {
  const out: T[][] = []
  for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n))
  return out
}

async function fetchAll<R>(make: (from: number, to: number) => any): Promise<R[]> {
  const out: R[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await make(from, from + 999)
    if (error) throw new Error(error.message)
    out.push(...((data as R[]) ?? []))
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
    supabase
      .from('clients')
      .select('id, name')
      .eq('active', true)
      .order('name')
      .then(({ data }) => setClients(data ?? []))
  }, [practice])

  const loadTemplates = useCallback(async () => {
    const { data } = await supabase.from('export_templates').select('*').order('name')
    setTemplates((data as Saved[]) ?? [])
  }, [])

  useEffect(() => {
    if (practice) loadTemplates()
  }, [practice, loadTemplates])

  const clientName = clients.find((c) => c.id === clientId)?.name ?? ''

  useEffect(() => {
    if (!practice || !clientId || !from || !to || from > to || !clientName) {
      setRaws([])
      setWarnings(from && to && from > to ? ['The start date is after the end date.'] : [])
      return
    }
    let cancelled = false
    setLoading(true)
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
        setError(e.message)
        setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [practice, clientId, clientName, kind, from, to, onlyNew, skipBad, reload])

  const labelOf = (field: string) => FIELDS[kind].find((f) => f.key === field)?.label ?? field
  const valid = (c: Col[]) => c.filter((x) => FIELDS[kind].some((f) => f.key === x.field))

  function changeKind(k: Kind) {
    setKind(k)
    setCols(PRESETS[k][0].cols.map((c) => ({ ...c })))
    setOpts(DEFAULT_OPTS)
    setTmplSel('preset:0')
    setMessage('')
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
        setCols(valid(t.columns).map((c) => ({ ...c })))
        setOpts({ dateFmt: t.date_fmt, decimal: t.decimal_sep, delimiter: t.delimiter })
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
          delimiter: opts.delimiter,
        },
        { onConflict: 'practice_id,kind,name' }
      )
      .select('id')
      .single()
    if (error || !data) {
      setError(error?.message ?? 'Could not save the template.')
      return
    }
    setTmplName('')
    setMessage(`Template "${name}" saved.`)
    await loadTemplates()
    setTmplSel('saved:' + data.id)
  }

  async function deleteTemplate() {
    if (!tmplSel.startsWith('saved:')) return
    if (!confirm('Delete this template?')) return
    const { error } = await supabase.from('export_templates').delete().eq('id', tmplSel.slice(6))
    if (error) {
      setError(error.message)
      return
    }
    await loadTemplates()
    chooseTemplate('preset:0')
  }

  const withHeaders = useMemo(
    () => cols.map((c) => ({ field: c.field, header: c.header.trim() || labelOf(c.field) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cols, kind]
  )
  const preview = useMemo(
    () => buildTable(kind, withHeaders, raws.slice(0, 8), opts, true),
    [kind, withHeaders, raws, opts]
  )

  async function doDownload() {
    if (!practice || cols.length === 0) return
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
        : await buildXlsx(t.headers, t.rows, t.types, kind === 'documents' ? 'Documents' : 'Cash book')

      const safeClient = (clientName || 'client').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '')
      download(blob, `${safeClient}-${kind === 'documents' ? 'documents' : 'cash-book'}-${from}-to-${to}.${format}`)

      const { data: u } = await supabase.auth.getUser()
      await supabase.from('audit_log').insert({
        practice_id: practice.id,
        user_id: u.user?.id ?? null,
        action: 'export',
        entity: kind,
        entity_id: clientId,
        details: { rows: raws.length, from, to, format },
      })

      if (kind === 'documents' && markExported) {
        const ids = raws.map((r) => r._id as string).filter(Boolean)
        for (const part of chunk(ids, 100)) {
          const r = await supabase
            .from('extracted_items')
            .update({ exported_at: new Date().toISOString() })
            .in('id', part)
          if (r.error) throw new Error('Downloaded, but could not mark as exported: ' + r.error.message)
        }
      }
      setMessage(`Downloaded ${raws.length} row${raws.length === 1 ? '' : 's'}.` + (kind === 'documents' && markExported ? ' They are now marked as exported.' : ''))
      setReload((n) => n + 1)
    } catch (e: any) {
      setError(e.message ?? 'The export failed.')
    }
    setBusy(false)
  }

  if (!practice) return <p className="p-10">Loading...</p>

  const input = 'border rounded-lg p-2 bg-white text-sm'
  const label = 'text-xs text-gray-500 block mb-1'
  const unused = FIELDS[kind].filter((f) => !cols.some((c) => c.field === f.key))
  const savedForKind = templates.filter((t) => t.kind === kind)

  return (
    <main className="max-w-6xl mx-auto p-8 space-y-6">
      <h1 className="text-xl font-semibold">Export</h1>
      {message && <p className="text-green-700 text-sm">{message}</p>}
      {error && <p className="text-red-600 text-sm">{error}</p>}

      <div className="bg-white rounded-xl shadow p-6 grid sm:grid-cols-5 gap-4">
        <div className="sm:col-span-2">
          <label className={label}>Client</label>
          <select className={input + ' w-full'} value={clientId} onChange={(e) => { setClientId(e.target.value); setMessage('') }}>
            <option value="">Choose a client...</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className={label}>What to export</label>
          <select className={input + ' w-full'} value={kind} onChange={(e) => changeKind(e.target.value as Kind)}>
            <option value="documents">Approved documents</option>
            <option value="cashbook">Cash book (bank lines)</option>
          </select>
        </div>
        <div>
          <label className={label}>From</label>
          <input type="date" className={input + ' w-full'} value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div>
          <label className={label}>To</label>
          <input type="date" className={input + ' w-full'} value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
      </div>

      {clientId && (
        <>
          <div className="bg-white rounded-xl shadow p-6 space-y-4">
            <div className="flex flex-wrap items-end gap-4">
              <div>
                <label className={label}>Layout</label>
                <select className={input + ' w-80'} value={tmplSel} onChange={(e) => chooseTemplate(e.target.value)}>
                  {PRESETS[kind].map((p, i) => (
                    <option key={i} value={'preset:' + i}>{p.name}</option>
                  ))}
                  {savedForKind.map((t) => (
                    <option key={t.id} value={'saved:' + t.id}>Saved: {t.name}</option>
                  ))}
                </select>
              </div>
              {tmplSel.startsWith('saved:') && (
                <button onClick={deleteTemplate} className="text-sm text-red-600 pb-2">Delete this template</button>
              )}
            </div>

            <div className="grid sm:grid-cols-4 gap-4">
              <div>
                <label className={label}>File type</label>
                <select className={input + ' w-full'} value={format} onChange={(e) => setFormat(e.target.value as 'csv' | 'xlsx')}>
                  <option value="csv">CSV</option>
                  <option value="xlsx">Excel (.xlsx)</option>
                </select>
              </div>
              <div>
                <label className={label}>Dates written as</label>
                <select className={input + ' w-full'} value={opts.dateFmt} onChange={(e) => setOpts({ ...opts, dateFmt: e.target.value as Opts['dateFmt'] })}>
                  <option value="iso">2026-03-31</option>
                  <option value="dmy">31/03/2026</option>
                  <option value="mdy">03/31/2026</option>
                </select>
              </div>
              <div>
                <label className={label}>Decimal mark (CSV)</label>
                <select className={input + ' w-full'} value={opts.decimal} onChange={(e) => setOpts({ ...opts, decimal: e.target.value as Opts['decimal'] })}>
                  <option value=".">1234.50</option>
                  <option value=",">1234,50</option>
                </select>
              </div>
              <div>
                <label className={label}>Separator (CSV)</label>
                <select className={input + ' w-full'} value={opts.delimiter} onChange={(e) => setOpts({ ...opts, delimiter: e.target.value as Opts['delimiter'] })}>
                  <option value=",">Comma ( , )</option>
                  <option value=";">Semicolon ( ; )</option>
                </select>
              </div>
            </div>
            {format === 'csv' && opts.decimal === ',' && opts.delimiter === ',' && (
              <p className="text-sm text-amber-700">
                Amounts use commas and so does the separator. Fields are quoted so it still works, but many programs expect a semicolon here.
              </p>
            )}
            {format === 'xlsx' && (
              <p className="text-xs text-gray-500">In Excel files, amounts are real numbers and dates are written as text in the format above.</p>
            )}

            <div className="space-y-2">
              <p className="text-sm font-medium">Columns, in order</p>
              {cols.length === 0 && <p className="text-sm text-gray-500">No columns yet. Add one below.</p>}
              {cols.map((c, i) => (
                <div key={c.field} className="flex items-center gap-3 text-sm">
                  <span className="w-60 text-gray-600 truncate">{labelOf(c.field)}</span>
                  <input
                    className={input + ' w-56'}
                    value={c.header}
                    placeholder={labelOf(c.field)}
                    onChange={(e) => setCols(cols.map((x, k) => (k === i ? { ...x, header: e.target.value } : x)))}
                  />
                  <button onClick={() => move(i, -1)} disabled={i === 0} className="text-gray-600 disabled:text-gray-300">Up</button>
                  <button onClick={() => move(i, 1)} disabled={i === cols.length - 1} className="text-gray-600 disabled:text-gray-300">Down</button>
                  <button onClick={() => setCols(cols.filter((_, k) => k !== i))} className="text-red-600">Remove</button>
                </div>
              ))}
              {unused.length > 0 && (
                <select
                  className={input}
                  value=""
                  onChange={(e) => e.target.value && setCols([...cols, { field: e.target.value, header: labelOf(e.target.value) }])}
                >
                  <option value="">+ Add a column...</option>
                  {unused.map((f) => (
                    <option key={f.key} value={f.key}>{f.label}</option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3 border-t pt-4">
              <input className={input + ' w-64'} placeholder="Name this layout to save it" value={tmplName} onChange={(e) => setTmplName(e.target.value)} />
              <button onClick={saveTemplate} className="border rounded-lg px-4 py-2 text-sm bg-white">Save layout</button>
            </div>
          </div>

          <div className="bg-white rounded-xl shadow p-6 space-y-3">
            <div className="flex flex-wrap items-center gap-6 text-sm">
              {kind === 'documents' ? (
                <>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={onlyNew} onChange={(e) => setOnlyNew(e.target.checked)} />
                    Only items not exported before
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={markExported} onChange={(e) => setMarkExported(e.target.checked)} />
                    Mark as exported after download
                  </label>
                </>
              ) : (
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={skipBad} onChange={(e) => setSkipBad(e.target.checked)} />
                  Leave out transactions from statements that do not add up
                </label>
              )}
            </div>

            {warnings.length > 0 && (
              <ul className="list-disc ml-5 text-sm bg-amber-50 text-amber-900 rounded-lg p-3 pl-8 space-y-1">
                {warnings.map((w, i) => <li key={i}>{w}</li>)}
              </ul>
            )}

            <p className="text-sm text-gray-600">
              {loading ? 'Loading...' : `${raws.length} row${raws.length === 1 ? '' : 's'} will be exported.`}
            </p>

            {raws.length > 0 && cols.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-gray-500 border-b">
                    <tr>{preview.headers.map((h, i) => <th key={i} className="p-2 whitespace-nowrap">{h}</th>)}</tr>
                  </thead>
                  <tbody>
                    {preview.rows.map((r, i) => (
                      <tr key={i} className="border-b last:border-0">
                        {r.map((c, k) => <td key={k} className="p-2 whitespace-nowrap">{c}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {raws.length > 8 && <p className="text-xs text-gray-400 p-2">Showing the first 8 of {raws.length}.</p>}
              </div>
            )}

            <button
              onClick={doDownload}
              disabled={busy || loading || raws.length === 0 || cols.length === 0}
              className="bg-blue-600 text-white rounded-lg px-4 py-2 text-sm disabled:opacity-50"
            >
              {busy ? 'Preparing...' : `Download ${format === 'csv' ? 'CSV' : 'Excel file'}`}
            </button>
          </div>
        </>
      )}
    </main>
  )
}
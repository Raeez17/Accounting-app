'use client'
import { useMemo, useState } from 'react'
import Papa from 'papaparse'
import { supabase } from '@/lib/supabase'
import { toNum } from '@/lib/validate'
import { DateFmt, Txn, explain, orderChronological, parseAmount, parseDate, summarise, withKeys } from '@/lib/bank'

type Props = { practiceId: string; clientId: string; onDone: (message: string) => void }
type Cols = { date: number; desc: number; amount: number; debit: number; credit: number; balance: number }

const guess = (cells: string[]): Cols => {
  const find = (re: RegExp) => cells.findIndex((c) => re.test((c ?? '').trim()))
  return {
    date: find(/date/i),
    desc: find(/desc|narrat|detail|reference|particular/i),
    amount: find(/^(amount|value)/i),
    debit: find(/debit|money out|withdraw|paid out/i),
    credit: find(/credit|money in|deposit|paid in/i),
    balance: find(/balance/i),
  }
}

const noCols: Cols = { date: -1, desc: -1, amount: -1, debit: -1, credit: -1, balance: -1 }

export default function CsvImport({ practiceId, clientId, onDone }: Props) {
  const [rows, setRows] = useState<string[][]>([])
  const [fileName, setFileName] = useState('')
  const [headerRow, setHeaderRow] = useState(1)
  const [cols, setCols] = useState<Cols>(noCols)
  const [mode, setMode] = useState<'single' | 'split'>('single')
  const [dateFmt, setDateFmt] = useState<DateFmt>('dmy')
  const [opening, setOpening] = useState('')
  const [closing, setClosing] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  function applyHeader(all: string[][], hr: number) {
    const g = guess(all[hr - 1] ?? [])
    setCols(g)
    setMode(g.amount < 0 && g.debit >= 0 && g.credit >= 0 ? 'split' : 'single')
  }

  function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setError('')
    Papa.parse<string[]>(file, {
      skipEmptyLines: 'greedy',
      complete: (res) => {
        const all = (res.data as string[][]).map((r) => r.map((c) => String(c ?? '')))
        if (all.length < 2) {
          setError('That file looks empty.')
          return
        }
        // The header is the first row that mentions a date and has several filled cells
        let hr = all.findIndex(
          (r, i) => i < 30 && r.filter((c) => c.trim()).length >= 3 && r.some((c) => /date/i.test(c))
        )
        if (hr < 0) hr = 0
        setRows(all)
        setFileName(file.name)
        setHeaderRow(hr + 1)
        applyHeader(all, hr + 1)
      },
      error: (err) => setError('Could not read the file: ' + err.message),
    })
  }

  const parsed = useMemo(() => {
    const out: Txn[] = []
    let skipped = 0
    for (const r of rows.slice(headerRow)) {
      if (r.every((c) => !String(c ?? '').trim())) continue
      const date = cols.date >= 0 ? parseDate(r[cols.date], dateFmt) : null
      let amount: number | null = null
      if (mode === 'single') {
        amount = cols.amount >= 0 ? parseAmount(r[cols.amount]) : null
      } else {
        const d = cols.debit >= 0 ? parseAmount(r[cols.debit]) : null
        const c = cols.credit >= 0 ? parseAmount(r[cols.credit]) : null
        if (d !== null || c !== null) {
          amount = Math.round(((c !== null ? Math.abs(c) : 0) - (d !== null ? Math.abs(d) : 0)) * 100) / 100
        }
      }
      if (!date || amount === null) {
        skipped++
        continue
      }
      out.push({
        txn_date: date,
        description: (cols.desc >= 0 ? String(r[cols.desc] ?? '') : '').trim().slice(0, 300),
        amount,
        balance: cols.balance >= 0 ? parseAmount(r[cols.balance]) : null,
      })
    }
    return { out, skipped }
  }, [rows, headerRow, cols, mode, dateFmt])

  const ordered = useMemo(() => orderChronological(parsed.out), [parsed])
  const summary = useMemo(
    () => summarise(ordered, toNum(opening), toNum(closing)),
    [ordered, opening, closing]
  )
  const moneyIn = Math.round(ordered.filter((t) => t.amount > 0).reduce((s, t) => s + t.amount, 0) * 100) / 100
  const moneyOut = Math.round(ordered.filter((t) => t.amount < 0).reduce((s, t) => s + t.amount, 0) * 100) / 100

  async function doImport() {
    if (ordered.length === 0) {
      setError('No transactions to import. Check the column choices below.')
      return
    }
    setError('')
    setBusy(true)

    const dates = ordered.map((t) => t.txn_date).sort()
    const { data: u } = await supabase.auth.getUser()
    const imp = await supabase
      .from('bank_imports')
      .insert({
        practice_id: practiceId,
        client_id: clientId,
        source: 'csv',
        file_name: fileName,
        statement_start: dates[0],
        statement_end: dates[dates.length - 1],
        opening_balance: summary.opening,
        closing_balance: summary.closing,
        row_count: 0,
        reconciles: summary.reconciles,
        note: explain(summary),
        created_by: u.user?.id ?? null,
      })
      .select('id')
      .single()
    if (imp.error || !imp.data) {
      setBusy(false)
      setError(imp.error?.message ?? 'Could not start the import.')
      return
    }

    const keyed = withKeys(ordered)
    let inserted = 0
    for (let i = 0; i < keyed.length; i += 500) {
      const batch = keyed.slice(i, i + 500).map((t) => ({
        practice_id: practiceId,
        client_id: clientId,
        import_id: imp.data.id,
        ...t,
      }))
      const r = await supabase
        .from('bank_transactions')
        .upsert(batch, { onConflict: 'client_id,dedupe_key', ignoreDuplicates: true })
        .select('id')
      if (r.error) {
        await supabase.from('bank_imports').delete().eq('id', imp.data.id)
        setBusy(false)
        setError('Import failed: ' + r.error.message)
        return
      }
      inserted += r.data?.length ?? 0
    }

    if (inserted === 0) {
      await supabase.from('bank_imports').delete().eq('id', imp.data.id)
      setBusy(false)
      setError('Every row in this file was already imported for this client.')
      return
    }
    await supabase.from('bank_imports').update({ row_count: inserted }).eq('id', imp.data.id)

    setBusy(false)
    const dup = keyed.length - inserted
    setRows([])
    setFileName('')
    onDone(
      `Imported ${inserted} transactions.` +
        (dup > 0 ? ` ${dup} were already on file and skipped.` : '') +
        (summary.reconciles === false ? ' The statement does not add up. See the warning on the import.' : '')
    )
  }

  const header = rows[headerRow - 1] ?? []
  const pick = (k: keyof Cols) => (
    <select
      className="border rounded-lg p-2 bg-white text-sm w-full"
      value={cols[k]}
      onChange={(e) => setCols({ ...cols, [k]: Number(e.target.value) })}
    >
      <option value={-1}>(none)</option>
      {header.map((h, i) => (
        <option key={i} value={i}>{`${i + 1}: ${h.slice(0, 30)}`}</option>
      ))}
    </select>
  )
  const label = 'text-xs text-gray-500 block mb-1'

  return (
    <div className="space-y-4">
      <label className="inline-block cursor-pointer border rounded-lg px-4 py-2 text-sm bg-white hover:bg-gray-50">
        Choose CSV file
        <input type="file" accept=".csv,text/csv" onChange={onFile} className="hidden" />
      </label>
      {fileName && <span className="ml-3 text-sm text-gray-500">{fileName}</span>}
      {error && <p className="text-red-600 text-sm">{error}</p>}

      {rows.length > 0 && (
        <div className="space-y-4">
          <div className="grid sm:grid-cols-4 gap-3">
            <div>
              <label className={label}>Header row number</label>
              <input
                type="number"
                min={1}
                className="border rounded-lg p-2 bg-white text-sm w-full"
                value={headerRow}
                onChange={(e) => {
                  const hr = Math.max(1, Number(e.target.value) || 1)
                  setHeaderRow(hr)
                  applyHeader(rows, hr)
                }}
              />
            </div>
            <div>
              <label className={label}>Dates are written as</label>
              <select
                className="border rounded-lg p-2 bg-white text-sm w-full"
                value={dateFmt}
                onChange={(e) => setDateFmt(e.target.value as DateFmt)}
              >
                <option value="dmy">Day/Month/Year</option>
                <option value="mdy">Month/Day/Year</option>
              </select>
            </div>
            <div>
              <label className={label}>Amounts are in</label>
              <select
                className="border rounded-lg p-2 bg-white text-sm w-full"
                value={mode}
                onChange={(e) => setMode(e.target.value as 'single' | 'split')}
              >
                <option value="single">One column (negative = money out)</option>
                <option value="split">Separate debit and credit columns</option>
              </select>
            </div>
          </div>

          <div className="grid sm:grid-cols-4 gap-3">
            <div><label className={label}>Date column</label>{pick('date')}</div>
            <div><label className={label}>Description column</label>{pick('desc')}</div>
            {mode === 'single' ? (
              <div><label className={label}>Amount column</label>{pick('amount')}</div>
            ) : (
              <>
                <div><label className={label}>Debit (money out)</label>{pick('debit')}</div>
                <div><label className={label}>Credit (money in)</label>{pick('credit')}</div>
              </>
            )}
            <div><label className={label}>Balance column (optional)</label>{pick('balance')}</div>
          </div>

          <div className="grid sm:grid-cols-4 gap-3">
            <div>
              <label className={label}>Opening balance (optional)</label>
              <input className="border rounded-lg p-2 bg-white text-sm w-full" inputMode="decimal" value={opening} onChange={(e) => setOpening(e.target.value)} />
            </div>
            <div>
              <label className={label}>Closing balance (optional)</label>
              <input className="border rounded-lg p-2 bg-white text-sm w-full" inputMode="decimal" value={closing} onChange={(e) => setClosing(e.target.value)} />
            </div>
          </div>

          <div className="bg-gray-50 rounded-lg p-4 text-sm space-y-1">
            <p>
              <span className="font-medium">{ordered.length}</span> transactions found,{' '}
              {parsed.skipped} rows skipped (headings, totals, or unreadable rows).
            </p>
            <p>Money in {moneyIn.toFixed(2)} · Money out {Math.abs(moneyOut).toFixed(2)} · Net {summary.sum.toFixed(2)}</p>
            <p>
              Opening {summary.opening !== null ? summary.opening.toFixed(2) : 'unknown'} · Closing{' '}
              {summary.closing !== null ? summary.closing.toFixed(2) : 'unknown'}
            </p>
            <p
              className={
                summary.reconciles === true ? 'text-green-700' : summary.reconciles === false ? 'text-red-700' : 'text-gray-500'
              }
            >
              {summary.reconciles === true
                ? 'The statement adds up.'
                : explain(summary)}
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-gray-500 border-b">
                <tr><th className="p-2">Date</th><th className="p-2">Description</th><th className="p-2">Amount</th><th className="p-2">Balance</th></tr>
              </thead>
              <tbody>
                {ordered.slice(0, 8).map((t, i) => (
                  <tr key={i} className="border-b last:border-0">
                    <td className="p-2">{t.txn_date}</td>
                    <td className="p-2">{t.description}</td>
                    <td className={'p-2 ' + (t.amount < 0 ? 'text-red-700' : 'text-green-700')}>{t.amount.toFixed(2)}</td>
                    <td className="p-2">{t.balance !== null ? t.balance.toFixed(2) : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {ordered.length > 8 && <p className="text-xs text-gray-400 p-2">Showing the first 8 of {ordered.length}.</p>}
          </div>

          <button
            onClick={doImport}
            disabled={busy || ordered.length === 0}
            className="bg-blue-600 text-white rounded-lg px-4 py-2 text-sm disabled:opacity-50"
          >
            {busy ? 'Importing...' : `Import ${ordered.length} transactions`}
          </button>
        </div>
      )}
    </div>
  )
}
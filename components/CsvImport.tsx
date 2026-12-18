'use client'
import { useMemo, useState } from 'react'
import Papa from 'papaparse'
import { Upload } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import FilterMenu from '@/components/FilterMenu'
import { toNum } from '@/lib/validate'
import { DateFmt, Txn, explain, orderChronological, parseAmount, parseDate, summarise, withKeys } from '@/lib/bank'
import { MAX_XLSX_BYTES, MAX_XLSX_ROWS, SheetData, readWorkbook } from '@/lib/xlsxRead'

type Props = { practiceId: string; clientId: string; onDone: (message: string) => void }
type Cols = { date: number; desc: number; amount: number; debit: number; credit: number; balance: number }
type InvalidRow = { rowNumber: number; reason: string }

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
  const [kind, setKind] = useState<'csv' | 'xlsx'>('csv')
  const [sheets, setSheets] = useState<SheetData[]>([])
  const [sheetIdx, setSheetIdx] = useState(0)
  const [headerRow, setHeaderRow] = useState(1)
  const [cols, setCols] = useState<Cols>(noCols)
  const [mode, setMode] = useState<'single' | 'split'>('single')
  const [dateFmt, setDateFmt] = useState<DateFmt>('dmy')
  const [opening, setOpening] = useState('')
  const [closing, setClosing] = useState('')
  const [accountLabel, setAccountLabel] = useState('')
  const [error, setError] = useState('')
  const [reading, setReading] = useState(false)
  const [busy, setBusy] = useState<'checking' | 'importing' | null>(null)
  const [dragging, setDragging] = useState(false)
  const [potentialDuplicates, setPotentialDuplicates] = useState(0)
  const [checkedSignature, setCheckedSignature] = useState('')

  const truncated = kind === 'xlsx' && !!sheets[sheetIdx]?.truncated

  function applyHeader(all: string[][], hr: number) {
    const g = guess(all[hr - 1] ?? [])
    setCols(g)
    setMode(g.amount < 0 && g.debit >= 0 && g.credit >= 0 ? 'split' : 'single')
  }

  function startWith(all: string[][]) {
    // The header is the first row that mentions a date and has several filled cells
    let hr = all.findIndex(
      (r, i) => i < 30 && r.filter((c) => c.trim()).length >= 3 && r.some((c) => /date/i.test(c))
    )
    if (hr < 0) hr = 0
    setRows(all)
    setHeaderRow(hr + 1)
    applyHeader(all, hr + 1)
  }

  function reset() {
    setRows([])
    setSheets([])
    setSheetIdx(0)
    setFileName('')
    setOpening('')
    setClosing('')
    setAccountLabel('')
  }

  async function readFile(file: File | undefined) {
    if (!file) return
    setError('')
    reset()
    const lower = file.name.toLowerCase()

    if (lower.endsWith('.csv')) {
      Papa.parse<string[]>(file, {
        skipEmptyLines: 'greedy',
        complete: (res) => {
          const all = (res.data as string[][]).map((r) => r.map((c) => String(c ?? '')))
          if (all.length < 2) {
            setError('That file looks empty.')
            return
          }
          setKind('csv')
          setFileName(file.name)
          startWith(all)
        },
        error: (err) => setError('Could not read the file: ' + err.message),
      })
      return
    }

    if (lower.endsWith('.xlsx')) {
      if (file.size > MAX_XLSX_BYTES) {
        setError('That Excel file is larger than 5 MB. Export a shorter period, or save it as CSV.')
        return
      }
      setReading(true)
      try {
        const data = await readWorkbook(await file.arrayBuffer())
        if (data.length === 0) {
          setError('That workbook has no visible sheets with data in them.')
        } else {
          setKind('xlsx')
          setSheets(data)
          setSheetIdx(0)
          setFileName(file.name)
          startWith(data[0].rows)
        }
      } catch {
        setError(
          'Could not read that Excel file. If it is password-protected, remove the password first, or save it as CSV.'
        )
      }
      setReading(false)
      return
    }

    if (/\.(xls|xlsm|xlsb)$/.test(lower)) {
      setError(
        'Old .xls, macro-enabled (.xlsm) and .xlsb files are not supported. Open it in Excel and choose Save As, then Excel Workbook (.xlsx) or CSV.'
      )
      return
    }
    setError('Please choose a .csv or .xlsx file.')
  }

  function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    void readFile(file)
  }

  function onDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault()
    setDragging(false)
    void readFile(e.dataTransfer.files?.[0])
  }

  function changeSheet(i: number) {
    setSheetIdx(i)
    setOpening('')
    setClosing('')
    startWith(sheets[i].rows)
  }

  const parsed = useMemo(() => {
    const out: Txn[] = []
    const invalidRows: InvalidRow[] = []
    const warningRows: InvalidRow[] = []
    for (const [offset, r] of rows.slice(headerRow).entries()) {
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
        const reasons: string[] = []
        if (!date) reasons.push(cols.date < 0 ? 'No date column is mapped' : 'Missing or invalid date')
        if (amount === null) reasons.push(mode === 'single' ? 'Missing or invalid amount' : 'Missing or invalid debit/credit')
        invalidRows.push({ rowNumber: headerRow + offset + 1, reason: reasons.join(' · ') })
        continue
      }
      const description = (cols.desc >= 0 ? String(r[cols.desc] ?? '') : '').trim().slice(0, 300)
      const rawBalance = cols.balance >= 0 ? String(r[cols.balance] ?? '').trim() : ''
      const balance = cols.balance >= 0 ? parseAmount(rawBalance) : null
      if (!description && cols.desc >= 0) {
        warningRows.push({ rowNumber: headerRow + offset + 1, reason: 'Missing description; transaction can still be imported' })
      }
      if (rawBalance && balance === null) {
        warningRows.push({ rowNumber: headerRow + offset + 1, reason: 'Invalid running balance; transaction will be imported without a balance' })
      }
      out.push({
        txn_date: date,
        description,
        amount,
        balance,
      })
    }
    return { out, invalidRows, warningRows, skipped: invalidRows.length }
  }, [rows, headerRow, cols, mode, dateFmt])

  const ordered = useMemo(() => orderChronological(parsed.out), [parsed])
  const summary = useMemo(
    () => summarise(ordered, toNum(opening), toNum(closing)),
    [ordered, opening, closing]
  )
  const balancesValid =
    (!opening.trim() || toNum(opening) !== null) &&
    (!closing.trim() || toNum(closing) !== null)
  const moneyIn = Math.round(ordered.filter((t) => t.amount > 0).reduce((s, t) => s + t.amount, 0) * 100) / 100
  const moneyOut = Math.round(ordered.filter((t) => t.amount < 0).reduce((s, t) => s + t.amount, 0) * 100) / 100
  const previewSignature = JSON.stringify(withKeys(ordered).map((transaction) => transaction.dedupe_key))

  async function findPotentialDuplicates() {
    const keyed = withKeys(ordered)
    const existing = new Set<string>()
    for (let offset = 0; offset < keyed.length; offset += 500) {
      const batch = keyed.slice(offset, offset + 500)
      const result = await supabase
        .from('bank_transactions')
        .select('dedupe_key')
        .eq('client_id', clientId)
        .in('dedupe_key', batch.map((transaction) => transaction.dedupe_key))
      if (result.error) throw new Error('Could not check for existing transactions: ' + result.error.message)
      for (const row of result.data ?? []) existing.add(row.dedupe_key)
    }
    return existing.size
  }

  async function doImport() {
    if (!balancesValid) {
      setError('Opening and closing balances must be valid numbers or left blank.')
      return
    }
    if (truncated) {
      setError('This sheet is too long to import safely. Split it by month, or use a shorter export.')
      return
    }
    if (ordered.length === 0) {
      setError('No transactions to import. Check the column choices below.')
      return
    }
    setError('')
    if (checkedSignature !== previewSignature) {
      setBusy('checking')
      try {
        setPotentialDuplicates(await findPotentialDuplicates())
        setCheckedSignature(previewSignature)
      } catch (duplicateError) {
        setError(duplicateError instanceof Error ? duplicateError.message : 'Could not check for existing transactions.')
      } finally {
        setBusy(null)
      }
      return
    }
    setBusy('importing')

    const dates = ordered.map((t) => t.txn_date).sort()
    const label =
      kind === 'xlsx' ? `${fileName} (${sheets[sheetIdx]?.name ?? ''})`.slice(0, 150) : fileName
    try {
      const { data: u, error: userError } = await supabase.auth.getUser()
      if (userError) throw new Error('Could not verify your account: ' + userError.message)
      const imp = await supabase
        .from('bank_imports')
        .insert({
          practice_id: practiceId,
          client_id: clientId,
          source: kind,
          file_name: label,
          account_label: accountLabel.trim() || null,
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
      if (imp.error || !imp.data) throw new Error(imp.error?.message ?? 'Could not start the import.')

      const keyed = withKeys(ordered)
      let inserted = 0
      for (let i = 0; i < keyed.length; i += 500) {
        const batch = keyed.slice(i, i + 500).map((t) => ({
          practice_id: practiceId,
          client_id: clientId,
          import_id: imp.data.id,
          ...t,
        }))
        const result = await supabase
          .from('bank_transactions')
          .upsert(batch, { onConflict: 'client_id,dedupe_key', ignoreDuplicates: true })
          .select('id')
        if (result.error) {
          const cleanup = await supabase.from('bank_imports').delete().eq('id', imp.data.id)
          if (cleanup.error) console.error('CSV import cleanup failed:', cleanup.error.message)
          throw new Error('Import failed: ' + result.error.message)
        }
        inserted += result.data?.length ?? 0
      }

      if (inserted === 0) {
        const cleanup = await supabase.from('bank_imports').delete().eq('id', imp.data.id)
        if (cleanup.error) console.error('CSV import cleanup failed:', cleanup.error.message)
        throw new Error('Every row in this file was already imported for this client.')
      }
      const update = await supabase
        .from('bank_imports')
        .update({ row_count: inserted })
        .eq('id', imp.data.id)
        .select('id')
        .single()
      if (update.error || !update.data) {
        const cleanup = await supabase.from('bank_imports').delete().eq('id', imp.data.id)
        if (cleanup.error) console.error('CSV import cleanup failed:', cleanup.error.message)
        throw new Error('Transactions were saved, but the import summary could not be updated: ' + (update.error?.message ?? 'No import row was returned.'))
      }

      const dup = keyed.length - inserted
      reset()
      onDone(
        `Imported ${inserted} transactions.` +
          (dup > 0 ? ` ${dup} were already on file and skipped.` : '') +
          (summary.reconciles === false ? ' The statement does not add up. See the warning on the import.' : '')
      )
    } catch (importError) {
      setError(importError instanceof Error ? importError.message : 'The CSV import failed.')
    } finally {
      setBusy(null)
    }
  }

  const header = rows[headerRow - 1] ?? []
  const statementPeriod = ordered.length
    ? `${ordered[0].txn_date} — ${ordered[ordered.length - 1].txn_date}`
    : 'Could not identify'
  const pick = (k: keyof Cols) => (
    <FilterMenu
      id={`csv-column-${k}`}
      label={`${k} column`}
      variant="field"
      value={String(cols[k])}
      options={[
        { value: '-1', label: '(none)' },
        ...header.map((heading, index) => ({ value: String(index), label: `${index + 1}: ${heading.slice(0, 30)}` })),
      ]}
      onChange={(value) => setCols({ ...cols, [k]: Number(value) })}
    />
  )
  const label = 'text-xs text-gray-500 block mb-1'

  return (
    <div className="space-y-4">
      <div
        className={'bank-csv-dropzone' + (dragging ? ' dragging' : '')}
        onDragOver={(event) => { event.preventDefault(); setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <label className="inline-block cursor-pointer border rounded-lg px-4 py-2 text-sm bg-white hover:bg-gray-50">
          <Upload size={15} />
          <span>Browse CSV or Excel file</span>
          <input
            type="file"
            accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={onFile}
            className="hidden"
          />
        </label>
        <div>
          <strong>{fileName || 'Drop your statement file here'}</strong>
          <small>{reading ? 'Reading the Excel workbook…' : 'CSV or .xlsx · Excel files up to 5 MB'}</small>
        </div>
      </div>
      {error && <p className="text-red-600 text-sm">{error}</p>}

      {rows.length > 0 && (
        <div className="space-y-4">
          {kind === 'xlsx' && (
            <div className="grid sm:grid-cols-4 gap-3">
              {sheets.length > 1 && (
                <div>
                  <label className={label}>Sheet</label>
                  <FilterMenu
                    id="csv-sheet"
                    label="Workbook sheet"
                    variant="field"
                    value={String(sheetIdx)}
                    options={sheets.map((sheet, index) => ({ value: String(index), label: sheet.name }))}
                    onChange={(value) => changeSheet(Number(value))}
                  />
                </div>
              )}
              <p className="sm:col-span-3 text-xs text-gray-500 self-end">
                Real Excel dates are read exactly. The day/month setting below only applies to dates stored as text.
                Row numbers match the row numbers in Excel.
              </p>
            </div>
          )}

          {truncated && (
            <p className="text-sm bg-red-50 text-red-800 rounded-lg p-3">
              This sheet has more than {MAX_XLSX_ROWS.toLocaleString()} rows. Only the first {MAX_XLSX_ROWS.toLocaleString()} were read,
              so it cannot be imported. Split it by month, or use a shorter export.
            </p>
          )}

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
              <label className={label}>Dates stored as text are written as</label>
              <FilterMenu
                id="csv-date-format"
                label="Date format"
                variant="field"
                value={dateFmt}
                options={[
                  { value: 'dmy', label: 'Day/Month/Year' },
                  { value: 'mdy', label: 'Month/Day/Year' },
                ]}
                onChange={(value) => setDateFmt(value as DateFmt)}
              />
            </div>
            <div>
              <label className={label}>Amounts are in</label>
              <FilterMenu
                id="csv-amount-format"
                label="Amount format"
                variant="field"
                value={mode}
                options={[
                  { value: 'single', label: 'One column (negative = money out)' },
                  { value: 'split', label: 'Separate debit and credit columns' },
                ]}
                onChange={(value) => setMode(value as 'single' | 'split')}
              />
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
              <label className={label}>Account label (optional)</label>
              <input
                className="border rounded-lg p-2 bg-white text-sm w-full"
                value={accountLabel}
                onChange={(e) => setAccountLabel(e.target.value)}
                placeholder="e.g. Main business account"
              />
            </div>
            <div>
              <label className={label}>Opening balance (optional)</label>
              <input className="border rounded-lg p-2 bg-white text-sm w-full" inputMode="decimal" value={opening} onChange={(e) => setOpening(e.target.value)} />
            </div>
            <div>
              <label className={label}>Closing balance (optional)</label>
              <input className="border rounded-lg p-2 bg-white text-sm w-full" inputMode="decimal" value={closing} onChange={(e) => setClosing(e.target.value)} />
            </div>
          </div>

          <div className="bank-csv-summary">
            <p>
              <span>{ordered.length}</span> valid transactions found ·{' '}
              <span>{ordered.length + parsed.skipped}</span> total rows detected ·{' '}
              <span>{parsed.skipped}</span> invalid row(s) will not be imported.
            </p>
            <p>Money in {moneyIn.toFixed(2)} · Money out {Math.abs(moneyOut).toFixed(2)} · Net movement {summary.sum.toFixed(2)}</p>
            <p>Statement period {statementPeriod}</p>
            <p>
              Potential duplicates{' '}
              {checkedSignature === previewSignature ? potentialDuplicates : 'not checked yet'}
            </p>
            <p>
              Opening {summary.opening !== null ? summary.opening.toFixed(2) : 'unknown'} · Closing{' '}
              {summary.closing !== null ? summary.closing.toFixed(2) : 'unknown'}
            </p>
            {!balancesValid && <p className="bank-csv-balance-error">Opening and closing balances must be valid numbers or left blank.</p>}
            <p
              className={`bank-csv-reconciliation ${
                summary.reconciles === true ? 'balanced' : summary.reconciles === false ? 'discrepancy' : 'unverified'
              }`}
            >
              {summary.reconciles === true ? 'The statement adds up.' : explain(summary)}
            </p>
          </div>
          {parsed.invalidRows.length > 0 && (
            <details className="bank-csv-invalid">
              <summary>Review {parsed.invalidRows.length} row(s) that will be excluded</summary>
              <ul>
                {parsed.invalidRows.slice(0, 20).map((row) => (
                  <li key={`${row.rowNumber}-${row.reason}`}><strong>Row {row.rowNumber}</strong><span>{row.reason}</span></li>
                ))}
              </ul>
              {parsed.invalidRows.length > 20 && <small>Showing the first 20 invalid rows.</small>}
            </details>
          )}
          {parsed.warningRows.length > 0 && (
            <details className="bank-csv-warning">
              <summary>Review {parsed.warningRows.length} optional field warning(s); these rows remain included</summary>
              <ul>
                {parsed.warningRows.slice(0, 20).map((row, index) => (
                  <li key={`${row.rowNumber}-${index}`}><strong>Row {row.rowNumber}</strong><span>{row.reason}</span></li>
                ))}
              </ul>
              {parsed.warningRows.length > 20 && <small>Showing the first 20 warnings.</small>}
            </details>
          )}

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
            disabled={busy !== null || ordered.length === 0 || truncated || !balancesValid}
            className="bg-blue-600 text-white rounded-lg px-4 py-2 text-sm disabled:opacity-50"
          >
            {busy === 'checking' ? 'Checking for duplicates…' : busy === 'importing' ? 'Importing…' : checkedSignature === previewSignature ? `Import ${ordered.length} transactions` : 'Check duplicates'}
          </button>
        </div>
      )}
    </div>
  )
}
'use client'
import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Check, FileText, LoaderCircle, RefreshCw, Sparkles, Upload } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { Txn, explain, orderChronological, summarise } from '@/lib/bank'

type Props = { clientId: string; onDone: (message: string) => void }
type EditableTxn = { txn_date: string; description: string; amount: string; balance: string }
type Preview = {
  bank_name: string | null
  statement_start: string | null
  statement_end: string | null
  opening_balance: number | null
  closing_balance: number | null
  note: string | null
  transactions: Txn[]
  skipped: number
  potential_duplicates: number
}
type BusyState = 'uploading' | 'extracting' | 'saving' | null

const MAX_FILE_BYTES = 15 * 1024 * 1024
const ACCEPTED_TYPES = ['application/pdf', 'image/jpeg', 'image/png']
const money = (value: number | null) =>
  value === null
    ? '—'
    : new Intl.NumberFormat('en-ZA', { style: 'currency', currency: 'ZAR' }).format(value)

function guessedType(file: File): string {
  if (ACCEPTED_TYPES.includes(file.type)) return file.type
  const name = file.name.toLowerCase()
  if (name.endsWith('.pdf')) return 'application/pdf'
  if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'image/jpeg'
  if (name.endsWith('.png')) return 'image/png'
  return file.type
}

export default function BankAIImport({ clientId, onDone }: Props) {
  const [file, setFile] = useState<File | null>(null)
  const [fileUrl, setFileUrl] = useState('')
  const [fileType, setFileType] = useState('')
  const [documentId, setDocumentId] = useState('')
  const [transactions, setTransactions] = useState<EditableTxn[]>([])
  const [bankName, setBankName] = useState('')
  const [accountLabel, setAccountLabel] = useState('')
  const [statementStart, setStatementStart] = useState('')
  const [statementEnd, setStatementEnd] = useState('')
  const [openingBalance, setOpeningBalance] = useState('')
  const [closingBalance, setClosingBalance] = useState('')
  const [sourceNote, setSourceNote] = useState('')
  const [skipped, setSkipped] = useState(0)
  const [potentialDuplicates, setPotentialDuplicates] = useState(0)
  const [duplicateSignature, setDuplicateSignature] = useState('')
  const [busy, setBusy] = useState<BusyState>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!fileUrl) return
    return () => URL.revokeObjectURL(fileUrl)
  }, [fileUrl])

  const validTransactions = useMemo(() => {
    const parsed: Txn[] = []
    let invalid = 0
    for (const transaction of transactions) {
      const amount = transaction.amount.trim() ? Number(transaction.amount) : NaN
      const balance = transaction.balance.trim() ? Number(transaction.balance) : null
      const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(transaction.txn_date)
        ? new Date(`${transaction.txn_date}T00:00:00.000Z`)
        : null
      if (
        !parsedDate ||
        Number.isNaN(parsedDate.getTime()) ||
        parsedDate.toISOString().slice(0, 10) !== transaction.txn_date ||
        !Number.isFinite(amount) ||
        (balance !== null && !Number.isFinite(balance))
      ) {
        invalid++
        continue
      }
      parsed.push({
        txn_date: transaction.txn_date,
        description: transaction.description.trim(),
        amount: Math.round(amount * 100) / 100,
        balance: balance === null ? null : Math.round(balance * 100) / 100,
      })
    }
    return { rows: orderChronological(parsed), invalid }
  }, [transactions])

  const parsedOpening = openingBalance.trim() ? Number(openingBalance) : null
  const parsedClosing = closingBalance.trim() ? Number(closingBalance) : null
  const balancesValid =
    (parsedOpening === null || Number.isFinite(parsedOpening)) &&
    (parsedClosing === null || Number.isFinite(parsedClosing))
  const summary =
    validTransactions.invalid === 0 && validTransactions.rows.length > 0 && balancesValid
      ? summarise(validTransactions.rows, parsedOpening, parsedClosing)
      : null
  const credits = validTransactions.rows.filter((row) => row.amount > 0).reduce((sum, row) => sum + row.amount, 0)
  const debits = validTransactions.rows.filter((row) => row.amount < 0).reduce((sum, row) => sum + row.amount, 0)

  async function getAccessToken(): Promise<string> {
    const { data, error: sessionError } = await supabase.auth.getSession()
    if (sessionError) throw new Error('Could not verify your session. Sign in again and retry.')
    const token = data.session?.access_token
    if (!token) throw new Error('Your session has expired. Sign in again and retry.')
    return token
  }

  async function selectFile(selected: File | undefined) {
    if (!selected) return
    setError('')
    setDocumentId('')
    setTransactions([])
    setSourceNote('')
    setSkipped(0)
    setPotentialDuplicates(0)
    setDuplicateSignature('')
    setFile(null)
    setFileUrl('')
    setFileType('')
    const type = guessedType(selected)
    if (!ACCEPTED_TYPES.includes(type)) {
      setError('Choose a PDF, JPG or PNG statement.')
      return
    }
    if (selected.size <= 0 || selected.size > MAX_FILE_BYTES) {
      setError('Choose a non-empty statement smaller than 15 MB.')
      return
    }
    setFile(selected)
    setFileType(type)
    setFileUrl(URL.createObjectURL(selected))
    setBusy('uploading')
    try {
      const accessToken = await getAccessToken()
      const start = await fetch('/api/documents/upload/start', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          name: selected.name,
          size: selected.size,
          type,
          clientId,
        }),
      })
      const started = await start.json()
      if (!start.ok || !started.ok) throw new Error(started.error || 'Could not start the statement upload.')

      const upload = await supabase.storage
        .from('documents')
        .uploadToSignedUrl(started.path, started.upload_token, selected, { contentType: type })
      if (upload.error) throw new Error('Upload failed: ' + upload.error.message)

      const finish = await fetch('/api/documents/upload/finish', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          path: started.path,
          originalName: selected.name,
          clientId,
          documentType: 'bank_statement',
          notes: 'Uploaded from Bank statement import.',
        }),
      })
      const finished = await finish.json()
      if (!finish.ok || !finished.ok) throw new Error(finished.error || 'The statement uploaded but could not be saved.')
      setDocumentId(finished.documentId)
      await extractStatement(finished.documentId, accessToken)
    } catch (uploadError) {
      setBusy(null)
      setError(uploadError instanceof Error ? uploadError.message : 'Could not upload the statement.')
    }
  }

  async function extractStatement(id = documentId, token?: string) {
    if (!id) return
    setError('')
    setBusy('extracting')
    try {
      const accessToken = token ?? await getAccessToken()
      const response = await fetch('/api/bank/read', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ documentId: id, action: 'preview' }),
      })
      const result = await response.json()
      if (!response.ok || !result.ok) throw new Error(result.error || 'AI could not read this statement.')
      const preview = result.preview as Preview
      setBankName(preview.bank_name ?? '')
      setStatementStart(preview.statement_start ?? '')
      setStatementEnd(preview.statement_end ?? '')
      setOpeningBalance(preview.opening_balance === null ? '' : String(preview.opening_balance))
      setClosingBalance(preview.closing_balance === null ? '' : String(preview.closing_balance))
      const sortedTransactions = orderChronological(preview.transactions)
      setTransactions(
        sortedTransactions.map((transaction) => ({
          txn_date: transaction.txn_date,
          description: transaction.description,
          amount: String(transaction.amount),
          balance: transaction.balance === null ? '' : String(transaction.balance),
        }))
      )
      setSkipped(preview.skipped)
      setPotentialDuplicates(preview.potential_duplicates)
      setDuplicateSignature(JSON.stringify(sortedTransactions))
      setSourceNote(preview.note ?? '')
      setBusy(null)
    } catch (extractError) {
      setBusy(null)
      setError(extractError instanceof Error ? extractError.message : 'AI could not read this statement.')
    }
  }

  function updateTransaction(index: number, field: keyof EditableTxn, value: string) {
    setTransactions((current) =>
      current.map((transaction, rowIndex) =>
        rowIndex === index ? { ...transaction, [field]: value } : transaction
      )
    )
  }

  async function confirmImport() {
    if (!documentId || transactions.length === 0) {
      setError('Extract a statement before importing.')
      return
    }
    if (validTransactions.invalid > 0 || validTransactions.rows.length !== transactions.length) {
      setError(`Correct the ${validTransactions.invalid} transaction row(s) with invalid dates or amounts before importing.`)
      return
    }
    if (!balancesValid) {
      setError('Opening and closing balances must be valid numbers or left blank.')
      return
    }
    if (statementStart && statementEnd && statementStart > statementEnd) {
      setError('The statement end date must be on or after the start date.')
      return
    }

    setError('')
    setBusy('saving')
    try {
      const accessToken = await getAccessToken()
      const response = await fetch('/api/bank/read/confirm', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          documentId,
          bank_name: bankName,
          account_label: accountLabel,
          statement_start: statementStart || null,
          statement_end: statementEnd || null,
          opening_balance: parsedOpening,
          closing_balance: parsedClosing,
          note: sourceNote,
          transactions: validTransactions.rows,
        }),
      })
      const result = await response.json()
      if (!response.ok || !result.ok) throw new Error(result.error || 'The statement could not be imported.')
      const reconciliation = result.reconciles === true
        ? ' The statement balances.'
        : result.reconciles === false
          ? ' The statement has a balance discrepancy; review the import.'
          : ' The statement could not be balance-checked.'
      const duplicateMessage = result.duplicates > 0 ? ` ${result.duplicates} possible duplicate transaction(s) were skipped.` : ''
      onDone(`Imported ${result.rows} transactions.${duplicateMessage}${reconciliation}`)
    } catch (saveError) {
      setBusy(null)
      setError(saveError instanceof Error ? saveError.message : 'The statement could not be imported.')
    }
  }

  const busyLabel = busy === 'uploading' ? 'Uploading statement…' : busy === 'extracting' ? 'Reading statement with AI…' : 'Saving transactions…'

  return (
    <div className="bank-ai-import">
      {!documentId && (
        <label
          className="bank-upload-dropzone"
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault()
            if (busy) return
            void selectFile(event.dataTransfer.files?.[0])
          }}
        >
          <input
            type="file"
            accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
            onChange={(event) => {
              const selected = event.target.files?.[0]
              event.target.value = ''
              void selectFile(selected)
            }}
            disabled={busy !== null}
          />
          <span className="bank-upload-icon"><Upload size={20} /></span>
          <strong>Choose a bank statement</strong>
          <small>Drop a PDF, JPG or PNG here, or browse files · Up to 15 MB</small>
          <span className="bank-upload-browse">Browse files</span>
        </label>
      )}

      {busy && (
        <div className="bank-ai-progress" role="status">
          <LoaderCircle size={17} className="bank-spinner" />
          <span>{busyLabel}</span>
        </div>
      )}
      {error && <p className="bank-ai-error" role="alert"><AlertTriangle size={15} />{error}</p>}

      {documentId && !busy && transactions.length === 0 && (
        <button type="button" className="bank-ai-retry" onClick={() => void extractStatement()} disabled={busy !== null}>
          <RefreshCw size={14} /> Try extraction again
        </button>
      )}

      {documentId && !busy && transactions.length > 0 && (
        <div className="bank-ai-review">
          <div className="bank-ai-review-heading">
            <div>
              <span className="bank-ai-review-icon"><Sparkles size={16} /></span>
              <div><strong>Review extracted information</strong><small>Check every value against the original before importing.</small></div>
            </div>
            <button type="button" className="bank-ai-retry" onClick={() => void extractStatement()} disabled={busy !== null}>
              <RefreshCw size={14} /> Extract again
            </button>
          </div>
          <div className="bank-ai-caution">
            <AlertTriangle size={16} />
            <span>AI extraction is a draft, not a verified statement. You can edit the details and transactions below. No transactions are saved until you confirm.</span>
          </div>

          <div className="bank-ai-review-layout">
            <div className="bank-original-preview">
              <div className="bank-subpanel-heading"><FileText size={15} /><strong>Original statement</strong></div>
              {fileUrl && fileType === 'application/pdf' ? (
                <iframe title="Uploaded bank statement preview" src={fileUrl} />
              ) : fileUrl && fileType.startsWith('image/') ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={fileUrl} alt="Uploaded bank statement" />
              ) : (
                <div className="bank-preview-unavailable">Original preview is unavailable. Re-upload the file to view it here.</div>
              )}
              {file && <small className="bank-original-filename">{file.name}</small>}
            </div>

            <div className="bank-ai-fields">
              <div className="bank-ai-meta-grid">
                <label>Bank name<input value={bankName} onChange={(event) => setBankName(event.target.value)} /></label>
                <label className="bank-ai-account-label">Account label (optional)<input value={accountLabel} onChange={(event) => setAccountLabel(event.target.value)} placeholder="e.g. Main business account" /></label>
                <label>Statement start<input type="date" value={statementStart} onChange={(event) => setStatementStart(event.target.value)} /></label>
                <label>Statement end<input type="date" value={statementEnd} onChange={(event) => setStatementEnd(event.target.value)} /></label>
                <label>Opening balance<input inputMode="decimal" value={openingBalance} onChange={(event) => setOpeningBalance(event.target.value)} placeholder="Not provided" /></label>
                <label>Closing balance<input inputMode="decimal" value={closingBalance} onChange={(event) => setClosingBalance(event.target.value)} placeholder="Not provided" /></label>
              </div>

              {!balancesValid && <div className="bank-ai-note warning"><AlertTriangle size={15} /><span>Enter valid opening and closing balances, or leave them blank.</span></div>}
              {statementStart && statementEnd && statementStart > statementEnd && (
                <div className="bank-ai-note warning"><AlertTriangle size={15} /><span>Statement end date must be on or after the start date.</span></div>
              )}
              {sourceNote && <div className="bank-ai-note"><AlertTriangle size={15} /><span>{sourceNote}</span></div>}
              {skipped > 0 && (
                <div className="bank-ai-note warning">
                  <AlertTriangle size={15} />
                  <span>{skipped} line(s) could not be read and are excluded from this draft. Check them against the statement before importing.</span>
                </div>
              )}
              {summary && (
                <div className={'bank-ai-reconciliation ' + (summary.reconciles === true ? 'balanced' : summary.reconciles === false ? 'discrepancy' : 'unverified')}>
                  <div><span>Credits</span><strong>{money(credits)}</strong></div>
                  <div><span>Debits</span><strong>{money(Math.abs(debits))}</strong></div>
                  <div><span>Net movement</span><strong>{money(summary.sum)}</strong></div>
                  <div><span>Expected close</span><strong>{money(summary.opening !== null ? summary.opening + summary.sum : null)}</strong></div>
                  <p>{summary.reconciles === true ? 'The balances reconcile.' : summary.reconciles === false ? explain(summary) : 'Unable to verify: opening or closing balance is missing.'}</p>
                </div>
              )}
              <p className="bank-ai-duplicate-note">
                Potential duplicates{' '}
                {duplicateSignature === JSON.stringify(validTransactions.rows)
                  ? potentialDuplicates
                  : 'will be checked when saved after edits'}
              </p>
            </div>
          </div>

          <div className="bank-ai-transaction-heading">
            <div><strong>Extracted transactions</strong><small>{transactions.length.toLocaleString()} rows · Signed amounts: negative is money out, positive is money in.</small></div>
            <span className={validTransactions.invalid ? 'needs-review' : 'reviewed-count'}>
              {validTransactions.invalid ? `${validTransactions.invalid} need correction` : <><Check size={13} /> Ready to review</>}
            </span>
          </div>
          <div className="bank-ai-transaction-table-wrap">
            <table className="bank-ai-transaction-table">
              <thead><tr><th>Date</th><th>Description</th><th>Amount</th><th>Running balance</th></tr></thead>
              <tbody>
                {transactions.map((transaction, index) => (
                  <tr key={`${index}-${transaction.txn_date}`}>
                    <td><input aria-label={`Transaction ${index + 1} date`} type="date" value={transaction.txn_date} onChange={(event) => updateTransaction(index, 'txn_date', event.target.value)} /></td>
                    <td><input aria-label={`Transaction ${index + 1} description`} value={transaction.description} onChange={(event) => updateTransaction(index, 'description', event.target.value)} /></td>
                    <td><input aria-label={`Transaction ${index + 1} amount`} inputMode="decimal" value={transaction.amount} onChange={(event) => updateTransaction(index, 'amount', event.target.value)} /></td>
                    <td><input aria-label={`Transaction ${index + 1} running balance`} inputMode="decimal" value={transaction.balance} onChange={(event) => updateTransaction(index, 'balance', event.target.value)} placeholder="—" /></td>
                  </tr>
                ))}
                {transactions.length === 0 && <tr><td colSpan={4} className="bank-ai-no-rows">No transactions were extracted. Try a clearer statement or CSV export.</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="bank-ai-confirm-bar">
            <span>{transactions.length.toLocaleString()} transaction(s) will be checked for duplicates when saved.</span>
            <button type="button" className="bank-primary-button" onClick={() => void confirmImport()} disabled={busy !== null || transactions.length === 0 || validTransactions.invalid > 0 || !balancesValid || (!!statementStart && !!statementEnd && statementStart > statementEnd)}>
              <Upload size={15} /> Confirm and import
            </button>
          </div>
        </div>
      )}
      {!documentId && file && !busy && (
        <button type="button" className="bank-ai-retry" onClick={() => void selectFile(file)}>
          <RefreshCw size={14} /> Retry upload
        </button>
      )}
    </div>
  )
}

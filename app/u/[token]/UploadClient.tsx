'use client'
import { DragEvent, useCallback, useEffect, useMemo, useState } from 'react'
import { useParams } from 'next/navigation'
import {
  ArrowUpFromLine,
  Check,
  CheckCircle2,
  CircleAlert,
  FileCheck2,
  FileText,
  LockKeyhole,
  ShieldCheck,
  Upload,
} from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { prepareFile } from '@/lib/prepareUpload'

type Item = { id: string; label: string; status: string }
type PeriodData = { id: string; start_date: string; end_date: string; items: Item[] }
type Data = {
  practice: { name: string; brand_color: string | null }
  client: { name: string }
  periods: PeriodData[]
}

const ACCEPTED_FILES = 'application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp,.heic,.heif'
const formatDate = (value: string) =>
  new Date(`${value.slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
const formatSize = (size: number) =>
  size >= 1024 * 1024 ? `${(size / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(size / 1024))} KB`

export default function UploadClient() {
  const { token } = useParams<{ token: string }>()
  const [data, setData] = useState<Data | null>(null)
  const [invalid, setInvalid] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [stage, setStage] = useState('')
  const [currentFile, setCurrentFile] = useState<File | null>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [dragging, setDragging] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/upload/${token}`)
      if (response.status === 404) {
        setInvalid(true)
        setUnavailable(false)
        return
      }
      if (response.status === 429 || response.status === 503) {
        setUnavailable(true)
        return
      }
      if (!response.ok) {
        setUnavailable(true)
        return
      }
      setInvalid(false)
      setUnavailable(false)
      setData(await response.json() as Data)
    } catch {
      setUnavailable(true)
    }
  }, [token])

  useEffect(() => {
    const timer = window.setTimeout(() => { void load() }, 0)
    return () => window.clearTimeout(timer)
  }, [load])

  async function upload(file: File, itemId: string | null, key: string) {
    setError('')
    setMessage('')
    setBusy(key)
    setCurrentFile(file)
    try {
      setStage('Preparing file')
      const ready = await prepareFile(file)
      setCurrentFile(ready)

      setStage('Uploading securely')
      const start = await fetch(`/api/upload/${token}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: ready.name, size: ready.size, type: ready.type, checklist_item_id: itemId }),
      })
      const startJson = await start.json().catch(() => ({}))
      if (!start.ok || !startJson.ok) throw new Error(startJson.error ?? 'Could not start the upload. Please try again.')

      const uploaded = await supabase.storage
        .from('documents')
        .uploadToSignedUrl(startJson.path, startJson.upload_token, ready, { contentType: ready.type })
      if (uploaded.error) throw new Error('The upload did not complete. Check your connection and try again.')

      setStage('Verifying document')
      const finish = await fetch(`/api/upload/${token}/finish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: startJson.session_id }),
      })
      const finishJson = await finish.json().catch(() => ({}))
      if (!finish.ok || !finishJson.ok) throw new Error(finishJson.error ?? 'Could not verify the upload. Please try again.')

      setMessage(`${ready.name} received successfully.`)
      await load()
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : 'Something went wrong. Please try again.')
    } finally {
      setStage('')
      setBusy(null)
      setCurrentFile(null)
    }
  }

  function dropFile(event: DragEvent<HTMLElement>, itemId: string | null, key: string) {
    event.preventDefault()
    setDragging(null)
    if (busy) return
    const file = event.dataTransfer.files?.[0]
    if (file) void upload(file, itemId, key)
  }

  const color = /^#[\da-f]{3,8}$/i.test(data?.practice.brand_color ?? '')
    ? data?.practice.brand_color as string
    : '#5426A8'
  const allItems = useMemo(() => data?.periods.flatMap((period) => period.items) ?? [], [data])
  const applicableItems = allItems.filter((item) => item.status !== 'not_applicable')
  const receivedCount = applicableItems.filter((item) => item.status === 'received').length
  const remainingCount = applicableItems.filter((item) => item.status === 'pending').length
  const notApplicableCount = allItems.length - applicableItems.length
  const progress = applicableItems.length ? Math.round((receivedCount / applicableItems.length) * 100) : 0

  if (invalid) {
    return (
      <main className="client-upload-page">
        <section className="client-upload-state">
          <span className="client-upload-state-icon"><LockKeyhole size={22} /></span>
          <p className="client-upload-brand">RAEEZ BOOKKEEPING</p>
          <h1>This upload link is no longer active</h1>
          <p>Please contact your accountant to request a new link.</p>
        </section>
      </main>
    )
  }
  if (unavailable && !data) {
    return (
      <main className="client-upload-page">
        <section className="client-upload-state">
          <span className="client-upload-state-icon warning"><CircleAlert size={22} /></span>
          <p className="client-upload-brand">RAEEZ BOOKKEEPING</p>
          <h1>We can’t load your upload page right now</h1>
          <p>Please wait a few minutes, then try again.</p>
          <button type="button" className="client-upload-button" onClick={() => void load()}>Try again</button>
        </section>
      </main>
    )
  }
  if (!data) {
    return <main className="client-upload-page"><div className="client-upload-loading" role="status">Preparing your secure upload page…</div></main>
  }

  const outstandingNames = Array.from(new Set(allItems.filter((item) => item.status === 'pending').map((item) => item.label)))
  const complete = remainingCount === 0

  return (
    <main className="client-upload-page" style={{ '--client-brand': color } as React.CSSProperties}>
      <header className="client-upload-header">
        <div className="client-upload-header-inner">
          <div className="client-upload-wordmark"><span><FileCheck2 size={17} /></span><strong>Raeez Bookkeeping</strong></div>
          <div className="client-upload-secure"><ShieldCheck size={14} />Secure document collection</div>
        </div>
      </header>

      <section className="client-upload-main">
        <div className="client-upload-intro">
          <p className="client-upload-eyebrow">{data.practice.name}</p>
          <h1>Welcome, {data.client.name}</h1>
          <p>Your accountant has requested a few documents to complete your bookkeeping. Upload them below—no account or workspace sign-in is needed.</p>
          {data.periods.length > 0 && (
            <div className="client-upload-period-pills">
              {data.periods.map((period) => <span key={period.id}>{formatDate(period.start_date)} – {formatDate(period.end_date)}</span>)}
            </div>
          )}
        </div>

        <section className="client-upload-progress" aria-label="Document submission progress">
          <div className="client-upload-progress-heading">
            <div><span className="client-upload-progress-icon"><ArrowUpFromLine size={17} /></span><div><h2>Your progress</h2><p>{complete ? 'All requested documents have been received.' : `${remainingCount} document${remainingCount === 1 ? '' : 's'} still needed`}</p></div></div>
            <strong>{progress}%</strong>
          </div>
          <div className="client-upload-progress-track" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${progress}%` }} /></div>
          <div className="client-upload-progress-counts"><span><strong>{applicableItems.length}</strong> requested</span><span><strong>{receivedCount}</strong> received</span><span><strong>{remainingCount}</strong> remaining</span>{notApplicableCount > 0 && <span><strong>{notApplicableCount}</strong> not applicable</span>}</div>
          {!complete && outstandingNames.length > 0 && <p className="client-upload-still-needed"><strong>Still needed:</strong> {outstandingNames.join(', ')}</p>}
        </section>

        {(message || error) && <div className={`client-upload-notice ${error ? 'error' : 'success'}`} role={error ? 'alert' : 'status'}>{error ? <CircleAlert size={16} /> : <CheckCircle2 size={16} />}<span>{error || message}</span></div>}

        {data.periods.length === 0 ? (
          <section className="client-upload-empty"><span><CheckCircle2 size={20} /></span><h2>Nothing is outstanding right now</h2><p>Thank you. Your accountant will let you know if anything else is needed.</p></section>
        ) : (
          <section className="client-upload-checklists" aria-label="Requested documents">
            <div className="client-upload-section-heading"><div><p>DOCUMENT CHECKLIST</p><h2>Requested documents</h2></div><span>{receivedCount} of {applicableItems.length} received</span></div>
            {data.periods.map((period) => (
              <section className="client-upload-period-card" key={period.id}>
                <header><span className="client-upload-period-icon"><FileText size={16} /></span><div><h3>Reporting period</h3><p>{formatDate(period.start_date)} – {formatDate(period.end_date)}</p></div></header>
                {period.items.length === 0 ? <p className="client-upload-no-items">No document requests are listed for this period.</p> : (
                  <div className="client-upload-item-list">
                    {period.items.map((item) => {
                      const received = item.status === 'received'
                      const notApplicable = item.status === 'not_applicable'
                      const isBusy = busy === item.id
                      return (
                        <article
                          key={item.id}
                          className={`client-upload-item ${dragging === item.id ? 'dragging' : ''}`}
                          onDragOver={(event) => { event.preventDefault(); if (!busy && !notApplicable) setDragging(item.id) }}
                          onDragLeave={() => setDragging((current) => current === item.id ? null : current)}
                          onDrop={(event) => dropFile(event, item.id, item.id)}
                        >
                          <span className={`client-upload-item-icon ${received ? 'received' : notApplicable ? 'na' : ''}`}>{received ? <Check size={16} /> : <FileText size={16} />}</span>
                          <div className="client-upload-item-copy"><strong>{item.label}</strong><span className={`client-upload-item-status ${received ? 'received' : notApplicable ? 'na' : ''}`}>{received ? 'Received' : notApplicable ? 'Not applicable' : 'Awaiting upload'}</span>
                            {isBusy && <div className="client-upload-file-progress"><span className="client-upload-progress-indeterminate" /><span>{stage}{currentFile ? ` · ${currentFile.name} · ${formatSize(currentFile.size)}` : ''}</span></div>}
                          </div>
                          {!notApplicable && (
                            <label className={`client-upload-button secondary ${isBusy ? 'disabled' : ''}`} tabIndex={isBusy ? -1 : 0}>
                              <Upload size={15} />{isBusy ? 'Uploading…' : received ? 'Upload another' : 'Choose file'}
                              <input type="file" accept={ACCEPTED_FILES} disabled={busy !== null} onChange={(event) => { const file = event.target.files?.[0]; if (file) void upload(file, item.id, item.id); event.target.value = '' }} />
                            </label>
                          )}
                        </article>
                      )
                    })}
                  </div>
                )}
              </section>
            ))}
          </section>
        )}

        <section
          className={`client-upload-additional ${dragging === 'additional' ? 'dragging' : ''}`}
          onDragOver={(event) => { event.preventDefault(); if (!busy) setDragging('additional') }}
          onDragLeave={() => setDragging((current) => current === 'additional' ? null : current)}
          onDrop={(event) => dropFile(event, null, 'additional')}
        >
          <span className="client-upload-additional-icon"><Upload size={17} /></span>
          <div><h2>Need to send something else?</h2><p>Upload any additional bookkeeping documents your accountant may need.</p><small>PDF, JPG, PNG or WebP · Up to 15 MB</small>
            {busy === 'additional' && <div className="client-upload-file-progress"><span className="client-upload-progress-indeterminate" /><span>{stage}{currentFile ? ` · ${currentFile.name} · ${formatSize(currentFile.size)}` : ''}</span></div>}
          </div>
          <label className={`client-upload-button ${busy === 'additional' ? 'disabled' : ''}`} tabIndex={busy ? -1 : 0}><Upload size={15} />{busy === 'additional' ? 'Uploading…' : 'Upload a file'}<input type="file" accept={ACCEPTED_FILES} disabled={busy !== null} onChange={(event) => { const file = event.target.files?.[0]; if (file) void upload(file, null, 'additional'); event.target.value = '' }} /></label>
        </section>

        {complete && data.periods.length > 0 && <div className="client-upload-complete"><CheckCircle2 size={17} /><span><strong>Everything has been received.</strong> Thank you for sending your documents.</span></div>}

        <footer className="client-upload-footer"><ShieldCheck size={14} /><span>Your files are securely submitted to {data.practice.name} and are only visible to your accounting practice.</span></footer>
      </section>
    </main>
  )
}

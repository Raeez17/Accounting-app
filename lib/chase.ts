// SERVER ONLY. Builds and sends reminders. The scheduler reuses this file.
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { sendEmail } from '@/lib/email'

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const fmt = (d: string) =>
  new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })

// Bank transactions do not store a currency, so amounts are shown as rand
const money = (n: number) => {
  const [i, d] = Math.abs(n).toFixed(2).split('.')
  return 'R' + i.replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + '.' + d
}

function periodLabel(start: string, end: string) {
  if (start.slice(0, 7) === end.slice(0, 7)) {
    return new Date(start + 'T00:00:00Z').toLocaleDateString('en-GB', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    })
  }
  return `${fmt(start)} to ${fmt(end)}`
}

async function pageAll<R>(make: (from: number, to: number) => any): Promise<R[]> {
  const out: R[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await make(from, from + 999)
    if (error) throw new Error(error.message)
    out.push(...((data as R[]) ?? []))
    if (!data || data.length < 1000) break
  }
  return out
}

export type OwedPayment = { id: string; date: string; description: string; amount: number }

// Payments out of the client's bank account that have no supporting document
export async function getOutstandingPayments(clientId: string, practiceId: string): Promise<OwedPayment[]> {
  const { data: s } = await supabaseAdmin
    .from('reminder_settings')
    .select('include_payments, min_payment, payment_lookback_days')
    .eq('practice_id', practiceId)
    .maybeSingle()
  if (s && s.include_payments === false) return []

  const minAmount = Math.max(Number(s?.min_payment ?? 50), 0.01)
  const lookback = Number(s?.payment_lookback_days ?? 90)

  // Matching must have been run, and only transactions imported before that run count
  const { data: run } = await supabaseAdmin
    .from('recon_runs')
    .select('ran_at')
    .eq('client_id', clientId)
    .maybeSingle()
  if (!run) return []

  const since = new Date(Date.now() - lookback * 86400000).toISOString().slice(0, 10)

  const txns = await pageAll<any>((f, t) =>
    supabaseAdmin
      .from('bank_transactions')
      .select('id, txn_date, description, amount, bank_imports(reconciles)')
      .eq('client_id', clientId)
      .lte('amount', -minAmount)
      .gte('txn_date', since)
      .lte('created_at', run.ran_at)
      .order('txn_date')
      .order('id')
      .range(f, t)
  )
  if (txns.length === 0) return []

  const handled = new Set(
    (
      await pageAll<any>((f, t) =>
        supabaseAdmin
          .from('txn_matches')
          .select('transaction_id')
          .eq('client_id', clientId)
          .order('transaction_id')
          .range(f, t)
      )
    ).map((m) => m.transaction_id)
  )

  return txns
    .filter((x) => {
      const imp = Array.isArray(x.bank_imports) ? x.bank_imports[0] : x.bank_imports
      return !handled.has(x.id) && imp?.reconciles !== false
    })
    .map((x) => ({
      id: x.id,
      date: x.txn_date,
      description: String(x.description ?? '').replace(/\s+/g, ' ').trim().slice(0, 60),
      amount: Number(x.amount),
    }))
}

export type Built = {
  ok: true
  clientId: string
  practiceId: string
  clientName: string
  to: string | null
  subject: string
  text: string
  html: string
  missingCount: number
  paymentCount: number
  practiceName: string
}
export type Failed = { ok: false; error: string }

export async function buildReminder(
  clientId: string,
  appUrl: string,
  createLink: boolean
): Promise<Built | Failed> {
  const { data: client } = await supabaseAdmin
    .from('clients')
    .select('id, practice_id, name, contact_name, email')
    .eq('id', clientId)
    .maybeSingle()
  if (!client) return { ok: false, error: 'Client not found.' }

  const { data: practice } = await supabaseAdmin
    .from('practices')
    .select('name')
    .eq('id', client.practice_id)
    .single()
  const practiceName = practice?.name ?? 'Your accountant'

  const { data: periods } = await supabaseAdmin
    .from('periods')
    .select('start_date, end_date, due_date, checklist_items(label, status)')
    .eq('client_id', clientId)
    .eq('status', 'open')
    .order('start_date')

  let total = 0
  let received = 0
  let missingCount = 0
  let earliestDue: string | null = null
  const sections: { label: string; items: string[] }[] = []

  for (const p of (periods as any[]) ?? []) {
    const items = (p.checklist_items ?? []).filter((i: any) => i.status !== 'not_applicable')
    total += items.length
    received += items.filter((i: any) => i.status !== 'pending').length
    const pending = items.filter((i: any) => i.status === 'pending')
    if (pending.length === 0) continue
    missingCount += pending.length
    sections.push({
      label: periodLabel(p.start_date, p.end_date),
      items: pending.map((i: any) => i.label),
    })
    if (p.due_date && (!earliestDue || p.due_date < earliestDue)) earliestDue = p.due_date
  }

  let payments: OwedPayment[] = []
  try {
    payments = await getOutstandingPayments(clientId, client.practice_id)
  } catch (e: any) {
    console.error('chase: payments lookup error ->', e?.message)
  }
  const shown = payments.slice(0, 15)
  const extra = payments.length - shown.length

  if (missingCount === 0 && payments.length === 0) {
    return { ok: false, error: 'Nothing is outstanding for this client.' }
  }

  // Upload link: reuse the active one. Only create a new one when actually sending.
  let linkUrl = `${appUrl}/u/(a link is created when you send)`
  const { data: link } = await supabaseAdmin
    .from('upload_links')
    .select('token')
    .eq('client_id', clientId)
    .eq('revoked', false)
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (link) {
    linkUrl = `${appUrl}/u/${link.token}`
  } else if (createLink) {
    const expires = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
    const { data: created, error } = await supabaseAdmin
      .from('upload_links')
      .insert({ practice_id: client.practice_id, client_id: clientId, expires_at: expires })
      .select('token')
      .single()
    if (error || !created) return { ok: false, error: 'Could not create an upload link.' }
    linkUrl = `${appUrl}/u/${created.token}`
  }

  const greet = client.contact_name?.trim().split(/\s+/)[0] || client.name

  const lines: string[] = []
  lines.push(`Hi ${greet},`, '')
  lines.push(`This is a friendly reminder from ${practiceName}.`, '')

  if (sections.length > 0) {
    lines.push('We still need these documents:', '')
    for (const s of sections) {
      lines.push(`For ${s.label}:`)
      for (const it of s.items) lines.push(`  - ${it}`)
      lines.push('')
    }
  }

  if (shown.length > 0) {
    lines.push('We also cannot find a slip or invoice for these payments from your bank account:', '')
    for (const p of shown) {
      lines.push(`  - ${money(p.amount)} on ${fmt(p.date)}${p.description ? ` (${p.description})` : ''}`)
    }
    if (extra > 0) lines.push(`  - ...and ${extra} more`)
    lines.push(
      '',
      'A photo of the slip or the invoice for each one is perfect. If a payment was not for the business, just reply and let us know.',
      ''
    )
  }

  if (total > 0 && received > 0) {
    lines.push(`You have sent ${received} of ${total} checklist items so far, thank you.`, '')
  }
  lines.push('You can upload everything here (no login needed):', linkUrl, '')
  lines.push(
    earliestDue
      ? `A clear photo from your phone is fine. Please send them by ${fmt(earliestDue)} if you can.`
      : 'A clear photo from your phone is fine.'
  )
  lines.push('', 'Thank you,', practiceName)

  const text = lines.join('\n')
  const html =
    '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5">' +
    lines
      .map((l) =>
        esc(l)
          .replace(/^ {2}- /, '&bull; ')
          .replace(/(https?:\/\/[^\s]+)/g, '<a href="$1">$1</a>')
      )
      .join('<br>') +
    '</div>'

  const subject =
    sections.length > 0
      ? `Documents needed: ${sections.map((s) => s.label).join(', ')}`
      : 'Slips and invoices needed for some payments'

  return {
    ok: true,
    clientId,
    practiceId: client.practice_id,
    clientName: client.name,
    to: client.email,
    subject,
    text,
    html,
    missingCount,
    paymentCount: payments.length,
    practiceName,
  }
}

export async function sendReminder(
  clientId: string,
  kind: string,
  appUrl: string
): Promise<{ ok: boolean; status?: string; to?: string | null; error?: string }> {
  const b = await buildReminder(clientId, appUrl, true)
  if (!b.ok) return { ok: false, error: b.error }

  const { data: settings } = await supabaseAdmin
    .from('reminder_settings')
    .select('reply_to')
    .eq('practice_id', b.practiceId)
    .maybeSingle()

  let status: 'sent' | 'failed' | 'preview' = 'preview'
  let error: string | null = null
  let providerId: string | null = null

  if (!b.to) {
    status = 'failed'
    error = 'No email address on file. Copy the message and send it another way.'
  } else {
    try {
      const r = await sendEmail({
        to: b.to,
        subject: b.subject,
        text: b.text,
        html: b.html,
        fromName: b.practiceName,
        replyTo: settings?.reply_to,
      })
      status = r.status
      providerId = r.id ?? null
    } catch (e: any) {
      status = 'failed'
      error = e?.message ?? 'Sending failed.'
      console.error('chase: send error ->', error)
    }
  }

  await supabaseAdmin.from('messages').insert({
    practice_id: b.practiceId,
    client_id: b.clientId,
    kind,
    channel: 'email',
    to_address: b.to,
    subject: b.subject,
    body: b.text,
    status,
    error,
    provider_id: providerId,
  })

  return { ok: status !== 'failed', status, to: b.to, error: error ?? undefined }
}
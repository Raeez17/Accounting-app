// SERVER ONLY. Decides who to chase today, and does it.
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { sendReminder, getOutstandingPayments } from '@/lib/chase'
import { sendEmail } from '@/lib/email'

export type Action = { client: string; kind: string; detail: string }

type Opts = {
  practiceId?: string
  dryRun: boolean
  respectEnabled: boolean
  appUrl: string
}

const DEFAULTS = { first_after_days: 3, second_after_days: 6, escalate_after_days: 9 }
const DAY = 24 * 60 * 60 * 1000

const daysSince = (isoDate: string, today: string) =>
  Math.floor((Date.parse(today + 'T00:00:00Z') - Date.parse(isoDate + 'T00:00:00Z')) / DAY)

const monthLabel = (start: string) =>
  new Date(start + 'T00:00:00Z').toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export async function runScheduler(opts: Opts) {
  const today = new Date().toISOString().slice(0, 10)
  const actions: Action[] = []

  const practiceIds: string[] = []
  const settingsBy: Record<string, any> = {}

  if (opts.practiceId) {
    practiceIds.push(opts.practiceId)
    const { data } = await supabaseAdmin
      .from('reminder_settings')
      .select('*')
      .eq('practice_id', opts.practiceId)
      .maybeSingle()
    if (data) settingsBy[opts.practiceId] = data
  } else {
    const { data } = await supabaseAdmin.from('reminder_settings').select('*').eq('enabled', true)
    for (const s of data ?? []) {
      practiceIds.push(s.practice_id)
      settingsBy[s.practice_id] = s
    }
  }

  for (const pid of practiceIds) {
    if (opts.respectEnabled && !settingsBy[pid]?.enabled) continue
    const settings = { ...DEFAULTS, ...(settingsBy[pid] ?? {}) }
    await processPractice(pid, settings, today, opts, actions)
  }

  return { ok: true, today, dryRun: opts.dryRun, actions }
}

async function addMarks(pid: string, rows: { period_id: string; kind: string }[]) {
  if (rows.length === 0) return
  await supabaseAdmin
    .from('reminder_marks')
    .upsert(
      rows.map((r) => ({ ...r, practice_id: pid })),
      { onConflict: 'period_id,kind', ignoreDuplicates: true }
    )
}

async function addAlert(pid: string, clientId: string, periodId: string, kind: string, message: string) {
  await supabaseAdmin
    .from('alerts')
    .upsert(
      { practice_id: pid, client_id: clientId, period_id: periodId, kind, message },
      { onConflict: 'period_id,kind', ignoreDuplicates: true }
    )
}

async function sendThankYou(
  pid: string,
  c: any,
  practiceName: string,
  replyTo: string | null,
  labels: string[]
): Promise<'sent' | 'preview' | 'failed' | 'skipped'> {
  if (!c.email) return 'skipped'

  const greet = c.contact_name?.trim().split(/\s+/)[0] || c.name
  const joined = labels.join(' and ')
  const text = `Hi ${greet},\n\nThank you, we now have everything we need for ${joined}.\n\nKind regards,\n${practiceName}`
  const html =
    '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5">' +
    esc(text).replace(/\n/g, '<br>') +
    '</div>'
  const subject = `All received: ${labels.join(', ')}`

  let status: 'sent' | 'preview' | 'failed' = 'preview'
  let error: string | null = null
  let providerId: string | null = null
  try {
    const r = await sendEmail({
      to: c.email,
      subject,
      text,
      html,
      fromName: practiceName,
      replyTo,
    })
    status = r.status
    providerId = r.id ?? null
  } catch (e: any) {
    status = 'failed'
    error = e?.message ?? 'Sending failed.'
    console.error('scheduler: thank-you error ->', error)
  }

  await supabaseAdmin.from('messages').insert({
    practice_id: pid,
    client_id: c.id,
    kind: 'complete',
    channel: 'email',
    to_address: c.email,
    subject,
    body: text,
    status,
    error,
    provider_id: providerId,
  })
  return status
}

async function processPractice(
  pid: string,
  settings: any,
  today: string,
  opts: Opts,
  actions: Action[]
) {
  const { data: practice } = await supabaseAdmin.from('practices').select('name').eq('id', pid).single()
  const practiceName = practice?.name ?? 'Your accountant'

  const { data: clients } = await supabaseAdmin
    .from('clients')
    .select(
      'id, name, contact_name, email, chasing_paused, periods(id, start_date, end_date, status, checklist_items(status))'
    )
    .eq('practice_id', pid)
    .eq('active', true)

  const { data: markRows } = await supabaseAdmin
    .from('reminder_marks')
    .select('period_id, kind')
    .eq('practice_id', pid)
  const marks: Record<string, Set<string>> = {}
  for (const m of markRows ?? []) {
    if (!marks[m.period_id]) marks[m.period_id] = new Set()
    marks[m.period_id].add(m.kind)
  }

  // Never message the same client twice in one day
  const since = new Date(Date.now() - 20 * 60 * 60 * 1000).toISOString()
  const { data: recent } = await supabaseAdmin
    .from('messages')
    .select('client_id')
    .eq('practice_id', pid)
    .gte('created_at', since)
    .in('status', ['sent', 'preview'])
  const recentSet = new Set((recent ?? []).map((r: any) => r.client_id))

  for (const c of (clients as any[]) ?? []) {
    const periods = (c.periods ?? [])
      .filter((p: any) => p.status === 'open')
      .map((p: any) => {
        const items = (p.checklist_items ?? []).filter((i: any) => i.status !== 'not_applicable')
        return {
          id: p.id as string,
          start: p.start_date as string,
          total: items.length,
          pending: items.filter((i: any) => i.status === 'pending').length,
          days: daysSince(p.end_date, today),
          marks: marks[p.id] ?? new Set<string>(),
        }
      })

    // 1. Thank-you: a client who was chased and has now sent everything
    const finished = periods.filter(
      (p: any) =>
        p.total > 0 &&
        p.pending === 0 &&
        (p.marks.has('first') || p.marks.has('second')) &&
        !p.marks.has('complete')
    )
    let owedCount = 0
    if (finished.length > 0) {
      try {
        owedCount = (await getOutstandingPayments(c.id, pid)).length
      } catch (e: any) {
        console.error('scheduler: payments lookup error ->', e?.message)
      }
    }
    if (finished.length > 0 && owedCount > 0) {
      actions.push({
        client: c.name,
        kind: 'skipped',
        detail: `Checklist is complete, but ${owedCount} payment${owedCount === 1 ? '' : 's'} still have no document. No thank-you sent.`,
      })
    } else if (finished.length > 0) {
      if (opts.dryRun) {
        actions.push({ client: c.name, kind: 'thanks', detail: 'Would send a thank-you (everything received).' })
      } else {
        const status = await sendThankYou(
          pid,
          c,
          practiceName,
          settings.reply_to ?? null,
          finished.map((p: any) => monthLabel(p.start))
        )
        if (status !== 'failed') {
          await addMarks(pid, finished.map((p: any) => ({ period_id: p.id, kind: 'complete' })))
        }
        actions.push({
          client: c.name,
          kind: 'thanks',
          detail:
            status === 'sent'
              ? 'Thank-you sent.'
              : status === 'preview'
              ? 'Thank-you written (preview mode, nothing emailed).'
              : status === 'skipped'
              ? 'Everything received (no email address, no thank-you sent).'
              : 'Thank-you failed. Check the message log.',
        })
      }
    }

    // 2. Chasing: only periods that ended long enough ago and still have gaps
    const late = periods.filter((p: any) => p.pending > 0 && p.days >= settings.first_after_days)
    if (late.length === 0) continue

    if (c.chasing_paused) {
      actions.push({ client: c.name, kind: 'skipped', detail: 'Reminders are paused for this client.' })
      continue
    }

    // 2a. Alert staff when a client has stayed silent for too long
    const toEscalate = late.filter(
      (p: any) => p.days >= settings.escalate_after_days && !p.marks.has('escalated')
    )
    for (const p of toEscalate) {
      const msg = `${c.name} still has ${p.pending} document${p.pending === 1 ? '' : 's'} outstanding for ${monthLabel(p.start)}, ${p.days} days after the period ended. Consider phoning them.`
      actions.push({ client: c.name, kind: 'alert', detail: msg })
      if (!opts.dryRun) {
        await addAlert(pid, c.id, p.id, 'silent', msg)
        await addMarks(pid, [{ period_id: p.id, kind: 'escalated' }])
      }
    }

    // 2b. Which reminder stage is due for each late period?
    const needed = late
      .map((p: any) => {
        let stage: 'first' | 'second' | null = null
        if (p.days >= settings.second_after_days && !p.marks.has('second')) stage = 'second'
        else if (!p.marks.has('first') && !p.marks.has('second')) stage = 'first'
        return { p, stage }
      })
      .filter((x: any) => x.stage)
    if (needed.length === 0) continue

    const kind = needed.some((x: any) => x.stage === 'second') ? 'second' : 'first'
    const markRowsToAdd: { period_id: string; kind: string }[] = []
    for (const x of needed) {
      if (x.stage === 'second') {
        markRowsToAdd.push({ period_id: x.p.id, kind: 'second' })
        if (!x.p.marks.has('first')) markRowsToAdd.push({ period_id: x.p.id, kind: 'first' })
      } else {
        markRowsToAdd.push({ period_id: x.p.id, kind: 'first' })
      }
    }

    if (!c.email) {
      const msg = `${c.name} has no email address, so the ${kind} reminder could not be sent. Contact them another way.`
      actions.push({ client: c.name, kind: 'alert', detail: msg })
      if (!opts.dryRun) {
        for (const x of needed) await addAlert(pid, c.id, x.p.id, 'no_email', msg)
        await addMarks(pid, markRowsToAdd)
      }
      continue
    }

    if (recentSet.has(c.id)) {
      actions.push({
        client: c.name,
        kind: 'skipped',
        detail: 'Already messaged in the last 20 hours. Will try again tomorrow.',
      })
      continue
    }

    if (opts.dryRun) {
      actions.push({ client: c.name, kind: 'reminder', detail: `Would send the ${kind} reminder to ${c.email}.` })
      continue
    }

    const r = await sendReminder(c.id, kind, opts.appUrl)
    if (r.ok) {
      await addMarks(pid, markRowsToAdd)
      recentSet.add(c.id)
      actions.push({
        client: c.name,
        kind: 'reminder',
        detail:
          r.status === 'sent'
            ? `${kind} reminder sent.`
            : `${kind} reminder written (preview mode, nothing emailed).`,
      })
    } else {
      // Not marked, so it tries again on the next run
      actions.push({ client: c.name, kind: 'error', detail: r.error ?? 'Could not send.' })
    }
  }
}
import { NextResponse } from 'next/server'
import { randomUUID } from 'crypto'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { getLink } from '@/lib/uploadLink'
import { check, blocked, clientIp } from '@/lib/rateLimit'
import { ALLOWED_TYPES, EXT, MAX_UPLOAD_BYTES } from '@/lib/uploadRules'

type Ctx = { params: Promise<{ token: string }> }

const fail = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status })

// Step 1: check everything, then hand back a one-time address to upload to
export async function POST(req: Request, { params }: Ctx) {
  const { token } = await params

  const ipLimit = blocked(await check('ip:' + clientIp(req), 120, 600))
  if (ipLimit) return ipLimit

  const link = await getLink(token)
  if (!link) return fail('This link is invalid or has expired.', 404)

  const hourly = blocked(await check('link:' + link.id, 60, 3600))
  if (hourly) return hourly
  const daily = blocked(await check('linkday:' + link.id, 200, 86400))
  if (daily) return daily

  const body = await req.json().catch(() => null)
  const name = typeof body?.name === 'string' ? body.name.replace(/[\u0000-\u001f<>]/g, '').slice(0, 200) : ''
  const size = Number(body?.size)
  const type = typeof body?.type === 'string' ? body.type : ''
  const itemId = typeof body?.checklist_item_id === 'string' ? body.checklist_item_id : null

  if (!name || !Number.isFinite(size) || size <= 0) return fail('Missing file details.')
  if (size > MAX_UPLOAD_BYTES) return fail('Files must be smaller than 15 MB.')
  if (!ALLOWED_TYPES.includes(type)) return fail('Please send a PDF or a photo (JPG or PNG).')

  let periodId: string | null = null
  let checklistItemId: string | null = null

  if (itemId) {
    // The item must belong to THIS client, so a link can never touch another client's data
    const { data: item } = await supabaseAdmin
      .from('checklist_items')
      .select('id, period_id')
      .eq('id', itemId)
      .eq('client_id', link.client_id)
      .eq('practice_id', link.practice_id)
      .maybeSingle()
    if (!item) return fail('Unknown checklist item.')
    if (link.period_id && item.period_id !== link.period_id) return fail('This item is not part of the linked reporting period.')
    periodId = item.period_id
    checklistItemId = item.id
  } else if (link.period_id) {
    const { data: period } = await supabaseAdmin
      .from('periods')
      .select('id')
      .eq('id', link.period_id)
      .eq('client_id', link.client_id)
      .eq('practice_id', link.practice_id)
      .maybeSingle()
    if (!period) return fail('The reporting period is no longer available.')
    periodId = period.id
  } else {
    const { data: p } = await supabaseAdmin
      .from('periods')
      .select('id')
      .eq('client_id', link.client_id)
      .eq('status', 'open')
      .order('start_date', { ascending: false })
      .limit(1)
      .maybeSingle()
    periodId = p?.id ?? null
  }

  const path = `${link.practice_id}/${link.client_id}/${periodId ?? 'general'}/${randomUUID()}.${EXT[type]}`

  const signed = await supabaseAdmin.storage.from('documents').createSignedUploadUrl(path)
  if (signed.error || !signed.data) {
    console.error('upload: signed url error ->', signed.error?.message)
    return fail('Could not start the upload. Please try again.', 500)
  }

  const ins = await supabaseAdmin
    .from('upload_sessions')
    .insert({
      practice_id: link.practice_id,
      client_id: link.client_id,
      link_id: link.id,
      checklist_item_id: checklistItemId,
      period_id: periodId,
      path,
      original_name: name,
      declared_type: type,
      declared_size: Math.round(size),
    })
    .select('id')
    .single()
  if (ins.error || !ins.data) {
    console.error('upload: session error ->', ins.error?.message)
    return fail('Could not start the upload. Please try again.', 500)
  }

  return NextResponse.json({ ok: true, session_id: ins.data.id, path, upload_token: signed.data.token })
}
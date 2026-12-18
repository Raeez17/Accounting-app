import { randomUUID } from 'crypto'
import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { MAX_UPLOAD_BYTES } from '@/lib/uploadRules'

const fail = (error: string, status = 400) =>
  NextResponse.json({ ok: false, error }, { status })

export async function POST(req: Request) {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
  if (!token) return fail('Not signed in.', 401)

  const userClient = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false },
    }
  )

  const body = await req.json().catch(() => null)
  const name = typeof body?.name === 'string'
    ? body.name.replace(/[\u0000-\u001f<>]/g, '').slice(0, 200)
    : ''
  const size = Number(body?.size)
  const declaredType = typeof body?.type === 'string' ? body.type : ''
  const clientId = typeof body?.clientId === 'string' ? body.clientId : ''
  const periodId = typeof body?.periodId === 'string' ? body.periodId : null
  const checklistItemId = typeof body?.checklistItemId === 'string' ? body.checklistItemId : null

  if (!name || !Number.isFinite(size) || size <= 0) return fail('Missing file details.')
  if (size > MAX_UPLOAD_BYTES) return fail('Files must be smaller than 15 MB.')
  if (!['application/pdf', 'image/jpeg', 'image/png'].includes(declaredType)) {
    return fail('Please choose a PDF, JPG or PNG file.')
  }
  if (!clientId) return fail('Choose a client.')

  const { data: auth } = await userClient.auth.getUser()
  if (!auth.user) return fail('Not signed in.', 401)
  const { data: membership } = await userClient
    .from('practice_members')
    .select('practice_id, role')
    .eq('user_id', auth.user.id)
    .limit(1)
    .maybeSingle()
  if (!membership || !['owner', 'manager', 'reviewer'].includes(membership.role)) {
    return fail('You do not have permission to upload documents.', 403)
  }

  const practiceId = membership.practice_id
  const client = await supabaseAdmin
    .from('clients')
    .select('id')
    .eq('id', clientId)
    .eq('practice_id', practiceId)
    .maybeSingle()
  if (client.error || !client.data) return fail('The selected client is not available.', 404)

  let verifiedPeriodId: string | null = null
  if (periodId) {
    const period = await supabaseAdmin
      .from('periods')
      .select('id')
      .eq('id', periodId)
      .eq('client_id', clientId)
      .maybeSingle()
    if (period.error || !period.data) return fail('The selected reporting period is not available.', 404)
    verifiedPeriodId = period.data.id
  }

  if (checklistItemId) {
    let itemQuery = supabaseAdmin
      .from('checklist_items')
      .select('id')
      .eq('id', checklistItemId)
      .eq('client_id', clientId)
      .eq('practice_id', practiceId)
    if (verifiedPeriodId) itemQuery = itemQuery.eq('period_id', verifiedPeriodId)
    const item = await itemQuery.maybeSingle()
    if (item.error || !item.data) return fail('The selected checklist item is not available.', 404)
  }

  const extension = declaredType === 'application/pdf'
    ? 'pdf'
    : declaredType === 'image/png'
      ? 'png'
      : 'jpg'
  const path = `${practiceId}/${clientId}/${verifiedPeriodId ?? 'general'}/${randomUUID()}.${extension}`
  const signed = await supabaseAdmin.storage.from('documents').createSignedUploadUrl(path)
  if (signed.error || !signed.data) {
    console.error('internal document upload: signed url error ->', signed.error?.message)
    return fail('Could not start the upload. Please try again.', 500)
  }

  return NextResponse.json({
    ok: true,
    path,
    upload_token: signed.data.token,
  })
}

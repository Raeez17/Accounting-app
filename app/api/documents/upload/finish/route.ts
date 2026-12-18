import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { ALLOWED_TYPES, MAX_UPLOAD_BYTES, sniff } from '@/lib/uploadRules'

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

  const body = await req.json().catch(() => null)
  const path = typeof body?.path === 'string' ? body.path : ''
  const originalName = typeof body?.originalName === 'string'
    ? body.originalName.replace(/[\u0000-\u001f<>]/g, '').slice(0, 200)
    : ''
  const clientId = typeof body?.clientId === 'string' ? body.clientId : ''
  const periodId = typeof body?.periodId === 'string' ? body.periodId : null
  const checklistItemId = typeof body?.checklistItemId === 'string' ? body.checklistItemId : null
  const documentType = typeof body?.documentType === 'string' ? body.documentType : 'other'
  const notes = typeof body?.notes === 'string' ? body.notes.trim().slice(0, 1000) : ''

  if (!path || !originalName || !clientId) return fail('Missing upload details.')
  if (!path.startsWith(`${membership.practice_id}/${clientId}/`)) {
    return fail('This storage path is not associated with the selected client.', 403)
  }

  const client = await supabaseAdmin
    .from('clients')
    .select('id')
    .eq('id', clientId)
    .eq('practice_id', membership.practice_id)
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
      .eq('practice_id', membership.practice_id)
    if (verifiedPeriodId) itemQuery = itemQuery.eq('period_id', verifiedPeriodId)
    const item = await itemQuery.maybeSingle()
    if (item.error || !item.data) return fail('The selected checklist item is not available.', 404)
  }

  const existing = await supabaseAdmin
    .from('documents')
    .select('id')
    .eq('storage_path', path)
    .maybeSingle()
  if (existing.data) {
    return NextResponse.json({ ok: true, documentId: existing.data.id, duplicate: true })
  }

  const download = await supabaseAdmin.storage.from('documents').download(path)
  if (download.error || !download.data) {
    return fail('The file did not arrive. Please try again.', 404)
  }
  const bytes = new Uint8Array(await download.data.arrayBuffer())
  if (bytes.length === 0 || bytes.length > MAX_UPLOAD_BYTES) {
    await supabaseAdmin.storage.from('documents').remove([path])
    return fail('Files must be smaller than 15 MB.')
  }
  const detected = sniff(bytes)
  if (detected === 'image/heic') {
    await supabaseAdmin.storage.from('documents').remove([path])
    return fail('HEIC photos are not supported. Please send a JPG or PDF.')
  }
  if (!detected || !ALLOWED_TYPES.includes(detected) || detected === 'image/webp') {
    await supabaseAdmin.storage.from('documents').remove([path])
    return fail('That file is not supported. Please send a PDF, JPG or PNG.')
  }

  const document = await supabaseAdmin
    .from('documents')
    .insert({
      practice_id: membership.practice_id,
      client_id: clientId,
      period_id: verifiedPeriodId,
      checklist_item_id: checklistItemId,
      storage_path: path,
      original_name: originalName,
      mime_type: detected,
      size_bytes: bytes.length,
      source: 'internal',
    })
    .select('id')
    .single()
  if (document.error || !document.data) {
    await supabaseAdmin.storage.from('documents').remove([path])
    console.error('internal document upload: insert error ->', document.error?.message)
    return fail('Could not save the document. Please try again.', 500)
  }

  if (checklistItemId) {
    await supabaseAdmin
      .from('checklist_items')
      .update({ status: 'received' })
      .eq('id', checklistItemId)
  }

  await supabaseAdmin.from('audit_log').insert({
    practice_id: membership.practice_id,
    user_id: auth.user.id,
    action: 'upload',
    entity: 'document',
    entity_id: document.data.id,
    details: {
      source: 'internal',
      document_type: documentType,
      notes: notes || null,
    },
  })

  return NextResponse.json({ ok: true, documentId: document.data.id, duplicate: false })
}

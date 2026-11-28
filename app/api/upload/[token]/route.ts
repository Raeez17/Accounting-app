import { NextResponse } from 'next/server'
import { randomUUID } from 'crypto'
import { supabaseAdmin } from '@/lib/supabaseAdmin'

type Ctx = { params: Promise<{ token: string }> }

const MAX_BYTES = 4 * 1024 * 1024
const ALLOWED = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]

async function getLink(token: string) {
  if (!/^[a-f0-9]{64}$/.test(token)) {
    console.error('upload: token format is wrong')
    return null
  }
  const { data, error } = await supabaseAdmin
    .from('upload_links')
    .select('id, practice_id, client_id, expires_at, revoked')
    .eq('token', token)
    .maybeSingle()

  if (error) {
    console.error('upload: database error ->', error.message)
    return null
  }
  if (!data) {
    console.error('upload: no link matches this token')
    return null
  }
  if (data.revoked) {
    console.error('upload: link was revoked')
    return null
  }
  if (new Date(data.expires_at) < new Date()) {
    console.error('upload: link has expired')
    return null
  }
  return data
}

// What the client sees: practice branding and what is still outstanding
export async function GET(_req: Request, { params }: Ctx) {
  const { token } = await params
  const link = await getLink(token)
  if (!link) return NextResponse.json({ error: 'invalid' }, { status: 404 })

  const [practice, client, periods] = await Promise.all([
    supabaseAdmin.from('practices').select('name, brand_color').eq('id', link.practice_id).single(),
    supabaseAdmin.from('clients').select('name').eq('id', link.client_id).single(),
    supabaseAdmin
      .from('periods')
      .select('id, start_date, end_date, checklist_items(id, label, status)')
      .eq('client_id', link.client_id)
      .eq('status', 'open')
      .order('start_date'),
  ])

  return NextResponse.json({
    practice: practice.data,
    client: client.data,
    periods: (periods.data ?? []).map((p: any) => ({
      id: p.id,
      start_date: p.start_date,
      end_date: p.end_date,
      items: p.checklist_items ?? [],
    })),
  })
}

// Receive a file
export async function POST(req: Request, { params }: Ctx) {
  const { token } = await params
  const link = await getLink(token)
  if (!link) return NextResponse.json({ error: 'This link is invalid or has expired.' }, { status: 404 })

  const form = await req.formData()
  const file = form.get('file')
  const itemId = form.get('checklist_item_id')

  if (!(file instanceof File)) {
    return NextResponse.json({ error: 'No file received.' }, { status: 400 })
  }
  if (file.size === 0 || file.size > MAX_BYTES) {
    return NextResponse.json({ error: 'Files must be smaller than 4 MB.' }, { status: 400 })
  }
  if (!ALLOWED.includes(file.type)) {
    return NextResponse.json({ error: 'Please send a PDF or a photo (JPG or PNG).' }, { status: 400 })
  }

  let periodId: string | null = null
  let checklistItemId: string | null = null

  if (typeof itemId === 'string' && itemId) {
    // The item must belong to THIS client, so a link can never touch another client's data
    const { data: item } = await supabaseAdmin
      .from('checklist_items')
      .select('id, period_id')
      .eq('id', itemId)
      .eq('client_id', link.client_id)
      .maybeSingle()
    if (!item) return NextResponse.json({ error: 'Unknown checklist item.' }, { status: 400 })
    periodId = item.period_id
    checklistItemId = item.id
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

  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-80)
  const path = `${link.practice_id}/${link.client_id}/${periodId ?? 'general'}/${randomUUID()}-${safeName}`

  const bytes = Buffer.from(await file.arrayBuffer())
  const up = await supabaseAdmin.storage
    .from('documents')
    .upload(path, bytes, { contentType: file.type })
  if (up.error) {
    console.error('upload: storage error ->', up.error.message)
    return NextResponse.json({ error: 'Upload failed. Please try again.' }, { status: 500 })
  }

  const ins = await supabaseAdmin.from('documents').insert({
    practice_id: link.practice_id,
    client_id: link.client_id,
    period_id: periodId,
    checklist_item_id: checklistItemId,
    storage_path: path,
    original_name: file.name,
    mime_type: file.type,
    size_bytes: file.size,
    source: 'upload_link',
  })
  if (ins.error) {
    console.error('upload: insert error ->', ins.error.message)
    await supabaseAdmin.storage.from('documents').remove([path])
    return NextResponse.json({ error: 'Could not save the document. Please try again.' }, { status: 500 })
  }

  if (checklistItemId) {
    await supabaseAdmin.from('checklist_items').update({ status: 'received' }).eq('id', checklistItemId)
  }

  return NextResponse.json({ ok: true })
}
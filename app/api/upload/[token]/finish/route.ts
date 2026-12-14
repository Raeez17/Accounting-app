import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { getLink } from '@/lib/uploadLink'
import { check, blocked, clientIp } from '@/lib/rateLimit'
import { ALLOWED_TYPES, MAX_UPLOAD_BYTES, sniff } from '@/lib/uploadRules'

type Ctx = { params: Promise<{ token: string }> }

const fail = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status })

// Step 3: look at what actually arrived, and only then record it
export async function POST(req: Request, { params }: Ctx) {
  const { token } = await params

  const ipLimit = blocked(await check('ip:' + clientIp(req), 120, 600))
  if (ipLimit) return ipLimit

  const link = await getLink(token)
  if (!link) return fail('This link is invalid or has expired.', 404)

  const body = await req.json().catch(() => null)
  const sessionId = typeof body?.session_id === 'string' ? body.session_id : ''
  if (!/^[0-9a-f-]{36}$/.test(sessionId)) return fail('Missing upload details.')

  // Claim the session so two quick clicks cannot finish it twice
  const claim = await supabaseAdmin
    .from('upload_sessions')
    .update({ status: 'working' })
    .eq('id', sessionId)
    .eq('link_id', link.id)
    .eq('status', 'pending')
    .select('*')
    .maybeSingle()
  if (claim.error || !claim.data) return fail('This upload was not found, or it has already been finished.', 404)
  const s = claim.data

  const release = () => supabaseAdmin.from('upload_sessions').update({ status: 'pending' }).eq('id', s.id)
  const reject = async (message: string) => {
    await supabaseAdmin.storage.from('documents').remove([s.path])
    await supabaseAdmin.from('upload_sessions').update({ status: 'rejected' }).eq('id', s.id)
    return fail(message)
  }

  const dl = await supabaseAdmin.storage.from('documents').download(s.path)
  if (dl.error || !dl.data) {
    await release()
    return fail('The file did not arrive. Please try again.')
  }

  const bytes = new Uint8Array(await dl.data.arrayBuffer())
  if (bytes.length === 0 || bytes.length > MAX_UPLOAD_BYTES) return reject('Files must be smaller than 15 MB.')

  const detected = sniff(bytes)
  if (detected === 'image/heic') {
    return reject('HEIC photos cannot be used here. Please send a JPG or a PDF.')
  }
  if (!detected || !ALLOWED_TYPES.includes(detected)) {
    return reject('That file does not look like a PDF or a photo. Please send a PDF, JPG or PNG.')
  }

  const doc = await supabaseAdmin
    .from('documents')
    .insert({
      practice_id: s.practice_id,
      client_id: s.client_id,
      period_id: s.period_id,
      checklist_item_id: s.checklist_item_id,
      storage_path: s.path,
      original_name: s.original_name,
      mime_type: detected, // what the file really is, not what the browser said
      size_bytes: bytes.length,
      source: 'upload_link',
    })
    .select('id')
    .single()
  if (doc.error) {
    console.error('upload: insert error ->', doc.error.message)
    await release()
    return fail('Could not save the document. Please try again.', 500)
  }

  await supabaseAdmin.from('upload_sessions').update({ status: 'done' }).eq('id', s.id)
  if (s.checklist_item_id) {
    await supabaseAdmin.from('checklist_items').update({ status: 'received' }).eq('id', s.checklist_item_id)
  }
  return NextResponse.json({ ok: true })
}
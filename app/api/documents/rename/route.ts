import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { supabaseAdmin } from '@/lib/supabaseAdmin'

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
    return fail('You do not have permission to rename documents.', 403)
  }

  const body = await req.json().catch(() => null)
  const documentId = typeof body?.documentId === 'string' ? body.documentId : ''
  const originalName = typeof body?.name === 'string'
    ? body.name.replace(/[\u0000-\u001f<>:"/\\|?*]/g, '').trim().slice(0, 200)
    : ''
  if (!documentId || !originalName) return fail('Enter a filename.')

  const document = await supabaseAdmin
    .from('documents')
    .select('id, practice_id, storage_path, original_name')
    .eq('id', documentId)
    .eq('practice_id', membership.practice_id)
    .maybeSingle()
  if (document.error) {
    console.error('document rename: lookup error ->', document.error.message)
    return fail('Could not load this document.', 500)
  }
  if (!document.data) return fail('Document not found.', 404)

  const storageName = document.data.storage_path.split('/').pop() ?? ''
  const extensionStart = storageName.lastIndexOf('.')
  const extension = extensionStart > 0 ? storageName.slice(extensionStart) : ''
  if (extension && !originalName.toLowerCase().endsWith(extension.toLowerCase())) {
    return fail('The file extension cannot be changed.')
  }

  const updated = await supabaseAdmin
    .from('documents')
    .update({ original_name: originalName })
    .eq('id', documentId)
    .eq('practice_id', membership.practice_id)
    .select('id, original_name')
    .single()
  if (updated.error || !updated.data) {
    console.error('document rename: update error ->', updated.error?.message)
    return fail('Could not rename this document.', 500)
  }

  const audit = await supabaseAdmin.from('audit_log').insert({
    practice_id: membership.practice_id,
    user_id: auth.user.id,
    action: 'rename',
    entity: 'document',
    entity_id: documentId,
    details: {
      previous_name: document.data.original_name,
      new_name: updated.data.original_name,
    },
  })
  if (audit.error) console.error('document rename: audit log error ->', audit.error.message)

  return NextResponse.json({ ok: true, originalName: updated.data.original_name })
}

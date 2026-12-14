import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { extractDocument } from '@/lib/extract'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { check, blocked } from '@/lib/rateLimit'

export const maxDuration = 60

export async function POST(req: Request) {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
  if (!token) return NextResponse.json({ ok: false, error: 'Not signed in.' }, { status: 401 })

  const body = await req.json().catch(() => null)
  const documentId = body?.documentId
  if (typeof documentId !== 'string') {
    return NextResponse.json({ ok: false, error: 'Missing document.' }, { status: 400 })
  }

  // Look the document up as the logged-in user. Row-level security only returns
  // it if this user belongs to the document's practice.
  const userClient = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false },
    }
  )
  const { data: doc } = await userClient
    .from('documents')
    .select('id, practice_id')
    .eq('id', documentId)
    .maybeSingle()
  if (!doc) return NextResponse.json({ ok: false, error: 'Document not found.' }, { status: 404 })
  const { data: role } = await userClient.rpc('my_role', { p_practice: doc.practice_id })
  if (!['owner', 'manager', 'reviewer'].includes(String(role))) {
    return NextResponse.json({ ok: false, error: 'Your role does not allow this.' }, { status: 403 })
  }
  const rl = blocked(await check('ai:' + doc.practice_id, 120, 3600))
  if (rl) return rl

  // Daily safety cap per practice
  const limit = Number(process.env.AI_DAILY_LIMIT || 200)
  const startOfDay = new Date()
  startOfDay.setUTCHours(0, 0, 0, 0)
  const { count } = await supabaseAdmin
    .from('extracted_items')
    .select('id', { count: 'exact', head: true })
    .eq('practice_id', doc.practice_id)
    .eq('source', 'ai')
    .gte('extracted_at', startOfDay.toISOString())
  if ((count ?? 0) >= limit) {
    return NextResponse.json({ ok: false, error: 'Daily AI reading limit reached. Try again tomorrow.' }, { status: 429 })
  }

  const result = await extractDocument(documentId)
  return NextResponse.json(result)
}
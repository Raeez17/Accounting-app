import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { buildReminder, sendReminder } from '@/lib/chase'

export async function POST(req: Request) {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
  if (!token) return NextResponse.json({ ok: false, error: 'Not signed in.' }, { status: 401 })

  const body = await req.json().catch(() => null)
  const clientId = body?.clientId
  if (typeof clientId !== 'string') {
    return NextResponse.json({ ok: false, error: 'Missing client.' }, { status: 400 })
  }

  // Check as the logged-in user. Row-level security only returns the client
  // if this user belongs to that client's practice.
  const userClient = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false },
    }
  )
  const { data: client } = await userClient.from('clients').select('id, practice_id').eq('id', clientId).maybeSingle()
  if (!client) return NextResponse.json({ ok: false, error: 'Client not found.' }, { status: 404 })

  const appUrl = process.env.APP_URL || new URL(req.url).origin

  if (body?.dryRun) {
    const b = await buildReminder(clientId, appUrl, false)
    if (!b.ok) return NextResponse.json(b)
    return NextResponse.json({
      ok: true,
      message: { to: b.to, subject: b.subject, body: b.text, missingCount: b.missingCount },
    })
  }
  const { data: role } = await userClient.rpc('my_role', { p_practice: client.practice_id })
  if (!['owner', 'manager'].includes(String(role))) {
    return NextResponse.json({ ok: false, error: 'Your role does not allow sending reminders.' }, { status: 403 })
  }
  const result = await sendReminder(clientId, 'manual', appUrl)
  return NextResponse.json(result)
}
import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { runScheduler } from '@/lib/scheduler'

export const maxDuration = 60

export async function POST(req: Request) {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
  if (!token) return NextResponse.json({ ok: false, error: 'Not signed in.' }, { status: 401 })

  const body = await req.json().catch(() => ({}))

  // Look up the user's own practice with their own login, so row-level
  // security decides which practice they are allowed to run this for.
  const userClient = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false },
    }
  )
  const { data: member } = await userClient
    .from('practice_members')
    .select('practice_id')
    .limit(1)
    .maybeSingle()
  if (!member) return NextResponse.json({ ok: false, error: 'No practice found.' }, { status: 403 })
  if (body?.dryRun === false) {
    const { data: role } = await userClient.rpc('my_role', { p_practice: member.practice_id })
    if (!['owner', 'manager'].includes(String(role))) {
      return NextResponse.json({ ok: false, error: 'Your role does not allow running the chasing.' }, { status: 403 })
    }
  }

  const appUrl = process.env.APP_URL || new URL(req.url).origin
  const result = await runScheduler({
    practiceId: member.practice_id,
    dryRun: body?.dryRun !== false,
    respectEnabled: false,
    appUrl,
  })
  return NextResponse.json(result)
}
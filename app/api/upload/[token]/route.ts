import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { getLink } from '@/lib/uploadLink'
import { check, blocked, clientIp } from '@/lib/rateLimit'

type Ctx = { params: Promise<{ token: string }> }
type PublicPeriod = {
  id: string
  start_date: string
  end_date: string
  checklist_items: { id: string; label: string; status: string }[] | null
}

// What the client sees: practice branding and what is still outstanding
export async function GET(req: Request, { params }: Ctx) {
  const { token } = await params

  const rl = blocked(await check('ip:' + clientIp(req), 120, 600))
  if (rl) return rl

  const link = await getLink(token)
  if (!link) return NextResponse.json({ error: 'invalid' }, { status: 404 })

  let periodsQuery = supabaseAdmin
    .from('periods')
    .select('id, start_date, end_date, checklist_items(id, label, status)')
    .eq('client_id', link.client_id)
    .order('start_date')
  if (link.period_id) periodsQuery = periodsQuery.eq('id', link.period_id)
  else periodsQuery = periodsQuery.eq('status', 'open')

  const [practice, client, periods] = await Promise.all([
    supabaseAdmin.from('practices').select('name, brand_color').eq('id', link.practice_id).single(),
    supabaseAdmin.from('clients').select('name').eq('id', link.client_id).single(),
    periodsQuery,
  ])

  return NextResponse.json({
    practice: practice.data,
    client: client.data,
    periods: ((periods.data ?? []) as PublicPeriod[]).map((p) => ({
      id: p.id,
      start_date: p.start_date,
      end_date: p.end_date,
      items: p.checklist_items ?? [],
    })),
  })
}
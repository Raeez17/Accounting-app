import { NextResponse } from 'next/server'
import { runScheduler } from '@/lib/scheduler'

export const maxDuration = 60

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 })
  }
  const appUrl = process.env.APP_URL || new URL(req.url).origin
  const result = await runScheduler({ dryRun: false, respectEnabled: true, appUrl })
  return NextResponse.json(result)
}
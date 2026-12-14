// SERVER ONLY.
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabaseAdmin'

export type Verdict = 'ok' | 'limited' | 'error'

export function clientIp(req: Request): string {
  const forwarded = req.headers.get('x-forwarded-for') ?? ''
  return forwarded.split(',')[0].trim() || req.headers.get('x-real-ip') || 'unknown'
}

export async function check(key: string, limit: number, windowSeconds: number): Promise<Verdict> {
  const { data, error } = await supabaseAdmin.rpc('rate_check', {
    p_key: key,
    p_limit: limit,
    p_window: windowSeconds,
  })
  if (error) {
    console.error('rate: error ->', error.message)
    return 'error' // fail closed: if the limiter is broken, do not let the request through
  }
  return data === true ? 'ok' : 'limited'
}

export function blocked(v: Verdict): NextResponse | null {
  if (v === 'limited') {
    return NextResponse.json(
      { ok: false, error: 'Too many requests. Please wait a few minutes and try again.' },
      { status: 429, headers: { 'Retry-After': '300' } }
    )
  }
  if (v === 'error') {
    return NextResponse.json(
      { ok: false, error: 'The service is not available right now. Please try again shortly.' },
      { status: 503 }
    )
  }
  return null
}
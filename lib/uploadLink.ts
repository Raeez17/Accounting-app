// SERVER ONLY.
import { supabaseAdmin } from '@/lib/supabaseAdmin'

export async function getLink(token: string) {
  if (!/^[a-f0-9]{64}$/.test(token)) return null

  const scoped = await supabaseAdmin
    .from('upload_links')
    .select('id, practice_id, client_id, period_id, expires_at, revoked')
    .eq('token', token)
    .maybeSingle()
  let data = scoped.data
  const missingPeriodField = Boolean(
    scoped.error &&
    scoped.error.message.includes('period_id') &&
    (scoped.error.code === '42703' || scoped.error.code === 'PGRST204')
  )
  if (missingPeriodField) {
    console.warn('upload: period-scoped link migration is not applied; resolving legacy client-wide link')
    const legacy = await supabaseAdmin
      .from('upload_links')
      .select('id, practice_id, client_id, expires_at, revoked')
      .eq('token', token)
      .maybeSingle()
    if (legacy.error) {
      console.error('upload: database error ->', legacy.error.message)
      return null
    }
    data = legacy.data ? { ...legacy.data, period_id: null } : null
  } else if (scoped.error) {
    console.error('upload: database error ->', scoped.error.message)
    return null
  }
  if (!data || data.revoked || new Date(data.expires_at) < new Date()) return null

  // A deactivated client's link stops working
  const { data: client } = await supabaseAdmin
    .from('clients')
    .select('active')
    .eq('id', data.client_id)
    .maybeSingle()
  if (!client?.active) return null

  return data
}
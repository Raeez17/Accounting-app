// SERVER ONLY.
import { supabaseAdmin } from '@/lib/supabaseAdmin'

export async function getLink(token: string) {
  if (!/^[a-f0-9]{64}$/.test(token)) return null

  const { data, error } = await supabaseAdmin
    .from('upload_links')
    .select('id, practice_id, client_id, expires_at, revoked')
    .eq('token', token)
    .maybeSingle()
  if (error) {
    console.error('upload: database error ->', error.message)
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
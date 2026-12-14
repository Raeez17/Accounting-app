// SERVER ONLY. Removes files that were uploaded but never finished.
import { supabaseAdmin } from '@/lib/supabaseAdmin'

export async function cleanupUploads(): Promise<{ removed: number }> {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()

  const { data: stale } = await supabaseAdmin
    .from('upload_sessions')
    .select('id, path')
    .in('status', ['pending', 'working', 'rejected'])
    .lt('created_at', cutoff)
    .limit(200)

  let removed = 0
  for (const s of stale ?? []) {
    // Never remove a file that a document record points to
    const { count } = await supabaseAdmin
      .from('documents')
      .select('id', { count: 'exact', head: true })
      .eq('storage_path', s.path)

    if ((count ?? 0) === 0) {
      const r = await supabaseAdmin.storage.from('documents').remove([s.path])
      if (r.error) continue // try again tomorrow
      removed++
    }
    await supabaseAdmin.from('upload_sessions').delete().eq('id', s.id)
  }

  // Finished sessions are only bookkeeping
  await supabaseAdmin.from('upload_sessions').delete().eq('status', 'done').lt('created_at', cutoff)
  return { removed }
}
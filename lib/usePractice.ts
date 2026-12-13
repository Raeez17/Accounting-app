'use client'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'

export type PracticeInfo = {
  id: string
  name: string
  role: string
  email: string
}

export function usePractice() {
  const router = useRouter()
  const [practice, setPractice] = useState<PracticeInfo | null>(null)

  useEffect(() => {
    async function load() {
      const { data: s } = await supabase.auth.getSession()
      if (!s.session) {
        router.replace('/login')
        return
      }

      // Two-step verification is set up but not completed in this session
      const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
      if (aal && aal.nextLevel === 'aal2' && aal.currentLevel !== 'aal2') {
        router.replace('/mfa')
        return
      }

      const { data, error } = await supabase
        .from('practice_members')
        .select('practice_id, role, practices(name)')
        .eq('user_id', s.session.user.id)
        .limit(1)

      if (error || !data || data.length === 0) {
        router.replace('/onboarding')
        return
      }
      const row: any = data[0]
      const p = Array.isArray(row.practices) ? row.practices[0] : row.practices
      setPractice({
        id: row.practice_id,
        name: p?.name ?? '',
        role: row.role,
        email: s.session.user.email ?? '',
      })
    }
    load()
  }, [router])

  return practice
}
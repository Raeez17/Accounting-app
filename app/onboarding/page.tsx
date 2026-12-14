'use client'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'

export default function OnboardingPage() {
  const router = useRouter()
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    async function check() {
      const { data } = await supabase.auth.getSession()
      if (!data.session) {
        router.replace('/login')
        return
      }
      const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
      if (aal && aal.nextLevel === 'aal2' && aal.currentLevel !== 'aal2') {
        router.replace('/mfa')
        return
      }
      // Someone arriving from an invitation should join that practice, not create a new one
      if (sessionStorage.getItem('invite_code')) {
        router.replace('/join')
        return
      }
      // Someone who already belongs to a practice does not need to create another
      const { data: m } = await supabase
        .from('practice_members')
        .select('practice_id')
        .eq('user_id', data.session.user.id)
        .limit(1)
      if (m && m.length > 0) router.replace('/dashboard')
    }
    check()
  }, [router])

  async function handleCreate() {
    if (!name.trim()) {
      setError('Please enter your practice name.')
      return
    }
    setError('')
    setLoading(true)
    const { error } = await supabase.rpc('create_practice', { p_name: name.trim() })
    setLoading(false)
    if (error) {
      setError(error.message)
      return
    }
    router.replace('/dashboard')
  }

  return (
    <main className="min-h-screen flex items-center justify-center bg-gray-50 p-6">
      <div className="w-full max-w-sm bg-white rounded-xl shadow p-8 space-y-4">
        <h1 className="text-2xl font-semibold">Set up your practice</h1>
        <p className="text-sm text-gray-600">
          This is the name your clients will see on reminders and upload links.
        </p>
        <input
          className="w-full border rounded-lg p-2"
          placeholder="e.g. Smith & Co Bookkeeping"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        {error && <p className="text-red-600 text-sm">{error}</p>}
        <button
          onClick={handleCreate}
          disabled={loading}
          className="w-full bg-blue-600 text-white rounded-lg p-2 disabled:opacity-50"
        >
          {loading ? 'Creating...' : 'Create practice'}
        </button>
      </div>
    </main>
  )
}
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
    <main className="auth-page">
      <section className="auth-card" aria-labelledby="auth-title">
        <div className="auth-brand">
          <span className="auth-brand-mark" aria-hidden="true">A</span>
          <span>Accura</span>
        </div>
        <div className="auth-heading">
          <p>GET STARTED</p>
          <h1 id="auth-title">Set up your practice</h1>
          <span>
            Enter your accounting practice's name. Your clients will see it on document requests and reminders.
          </span>
        </div>
        <label className="auth-field">
          <span>Practice name</span>
          <input
            autoComplete="organization"
            required
            placeholder="e.g. Smith & Co Accountants"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        {error && <p className="auth-feedback error" role="alert">{error}</p>}
        <button
          type="button"
          onClick={handleCreate}
          disabled={loading}
          className="auth-primary-button"
        >
          {loading ? 'Creating…' : 'Create practice'}
        </button>
      </section>
    </main>
  )
}
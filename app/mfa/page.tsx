'use client'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'

export default function MfaPage() {
  const router = useRouter()
  const [factorId, setFactorId] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    async function init() {
      const { data: s } = await supabase.auth.getSession()
      if (!s.session) {
        router.replace('/login')
        return
      }
      const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
      if (!aal || aal.nextLevel !== 'aal2' || aal.currentLevel === 'aal2') {
        router.replace('/dashboard')
        return
      }
      const { data, error } = await supabase.auth.mfa.listFactors()
      const factor = data?.totp?.[0]
      if (error || !factor) {
        setError('Could not find your authenticator. Please sign out and try again.')
        return
      }
      setFactorId(factor.id)
    }
    init()
  }, [router])

  async function verify() {
    if (!/^\d{6}$/.test(code.trim())) {
      setError('Enter the 6 digit code from your authenticator app.')
      return
    }
    setBusy(true)
    setError('')
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: code.trim() })
    setBusy(false)
    if (error) {
      setError('That code was not accepted. Check the code and try again.')
      setCode('')
      return
    }
    router.replace('/dashboard')
  }

  async function signOut() {
    await supabase.auth.signOut()
    router.replace('/login')
  }

  return (
    <main className="auth-page">
      <section className="auth-card" aria-labelledby="auth-title">
        <div className="auth-brand">
          <span className="auth-brand-mark" aria-hidden="true">R</span>
          <span>Raeez Bookkeeping</span>
        </div>
        <div className="auth-heading">
          <p>ACCOUNT SECURITY</p>
          <h1 id="auth-title">Two-step verification</h1>
          <span>Open your authenticator app and enter the 6 digit code for this account.</span>
        </div>
        <label className="auth-field">
          <span>Authentication code</span>
          <input
            className="auth-code-input"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="000000"
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))}
            onKeyDown={(event) => event.key === 'Enter' && verify()}
          />
        </label>
        {error && <p className="auth-feedback error" role="alert">{error}</p>}
        <button
          type="button"
          onClick={verify}
          disabled={busy || !factorId}
          className="auth-primary-button"
        >
          {busy ? 'Checking…' : 'Continue'}
        </button>
        <button type="button" onClick={signOut} className="auth-secondary-button">Sign out</button>
      </section>
    </main>
  )
}
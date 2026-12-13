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
    <main className="min-h-screen flex items-center justify-center bg-gray-50 p-6">
      <div className="w-full max-w-sm bg-white rounded-xl shadow p-8 space-y-4">
        <h1 className="text-2xl font-semibold">Two-step verification</h1>
        <p className="text-sm text-gray-600">
          Open your authenticator app and enter the 6 digit code for this account.
        </p>
        <input
          className="w-full border rounded-lg p-2 tracking-widest text-center text-lg"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          placeholder="123456"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
          onKeyDown={(e) => e.key === 'Enter' && verify()}
        />
        {error && <p className="text-red-600 text-sm">{error}</p>}
        <button
          onClick={verify}
          disabled={busy || !factorId}
          className="w-full bg-blue-600 text-white rounded-lg p-2 disabled:opacity-50"
        >
          {busy ? 'Checking...' : 'Continue'}
        </button>
        <button onClick={signOut} className="w-full text-sm text-blue-600">
          Sign out
        </button>
      </div>
    </main>
  )
}
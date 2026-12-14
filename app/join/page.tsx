'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'

export default function JoinPage() {
  const router = useRouter()
  const [code, setCode] = useState('')
  const [state, setState] = useState<'loading' | 'nocode' | 'signedout' | 'ready'>('loading')
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    async function init() {
      // The secret sits after the # so it is never sent to a server. Keep it for this tab only.
      const fromLink = new URLSearchParams(window.location.hash.replace(/^#/, '')).get('code')
      if (fromLink) {
        sessionStorage.setItem('invite_code', fromLink)
        window.history.replaceState(null, '', window.location.pathname)
      }
      const c = fromLink ?? sessionStorage.getItem('invite_code') ?? ''
      if (!/^[a-f0-9]{64}$/.test(c)) {
        sessionStorage.removeItem('invite_code')
        setState('nocode')
        return
      }
      setCode(c)

      const { data: s } = await supabase.auth.getSession()
      if (!s.session) {
        setState('signedout')
        return
      }
      const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
      if (aal && aal.nextLevel === 'aal2' && aal.currentLevel !== 'aal2') {
        router.replace('/mfa')
        return
      }
      setEmail(s.session.user.email ?? '')
      setState('ready')
    }
    init()
  }, [router])

  async function accept() {
    setBusy(true)
    setError('')
    const { error } = await supabase.rpc('accept_invite', { p_token: code })
    setBusy(false)
    if (error) {
      setError(error.message)
      return
    }
    sessionStorage.removeItem('invite_code')
    router.replace('/dashboard')
  }

  async function switchAccount() {
    await supabase.auth.signOut()
    setState('signedout')
  }

  const box = 'min-h-screen flex items-center justify-center bg-gray-50 p-6'
  const card = 'w-full max-w-sm bg-white rounded-xl shadow p-8 space-y-4'

  if (state === 'loading') return <main className={box}><p>Loading...</p></main>

  if (state === 'nocode') {
    return (
      <main className={box}>
        <div className={card}>
          <h1 className="text-xl font-semibold">Invitation not found</h1>
          <p className="text-sm text-gray-600">
            This link is missing or damaged. Ask the practice owner to send you a new one.
          </p>
        </div>
      </main>
    )
  }

  if (state === 'signedout') {
    return (
      <main className={box}>
        <div className={card}>
          <h1 className="text-xl font-semibold">You have been invited</h1>
          <p className="text-sm text-gray-600">
            Sign in, or create an account, using <span className="font-medium">the email address this invitation was sent to</span>.
            You will come back here automatically.
          </p>
          <Link href="/login" className="block text-center w-full bg-blue-600 text-white rounded-lg p-2">
            Sign in or create an account
          </Link>
        </div>
      </main>
    )
  }

  return (
    <main className={box}>
      <div className={card}>
        <h1 className="text-xl font-semibold">Join the practice</h1>
        <p className="text-sm text-gray-600">
          You are signed in as <span className="font-medium">{email}</span>. The invitation only works for the email address
          it was sent to.
        </p>
        {error && <p className="text-red-600 text-sm">{error}</p>}
        <button
          onClick={accept}
          disabled={busy}
          className="w-full bg-blue-600 text-white rounded-lg p-2 disabled:opacity-50"
        >
          {busy ? 'Joining...' : 'Accept invitation'}
        </button>
        <button onClick={switchAccount} className="w-full text-sm text-blue-600">
          Use a different account
        </button>
      </div>
    </main>
  )
}
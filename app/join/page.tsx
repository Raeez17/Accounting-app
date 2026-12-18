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

  const box = 'auth-page'
  const card = 'auth-card'

  if (state === 'loading') return <main className={box}><section className={`${card} auth-card-loading`}><div className="auth-brand"><span className="auth-brand-mark" aria-hidden="true">R</span><span>Raeez Bookkeeping</span></div><p>Checking your invitation…</p></section></main>

  if (state === 'nocode') {
    return (
      <main className={box}>
        <div className={card}>
          <div className="auth-brand"><span className="auth-brand-mark" aria-hidden="true">R</span><span>Raeez Bookkeeping</span></div>
          <div className="auth-heading">
            <p>INVITATION</p>
            <h1>Invitation not found</h1>
          </div>
          <p className="auth-copy">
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
          <div className="auth-brand"><span className="auth-brand-mark" aria-hidden="true">R</span><span>Raeez Bookkeeping</span></div>
          <div className="auth-heading">
            <p>PRACTICE INVITATION</p>
            <h1>You have been invited</h1>
          </div>
          <p className="auth-copy">
            Sign in, or create an account, using <span className="font-medium">the email address this invitation was sent to</span>.
            You will come back here automatically.
          </p>
          <Link href="/login" className="auth-primary-link">
            Sign in or create an account
          </Link>
        </div>
      </main>
    )
  }

  return (
    <main className={box}>
      <div className={card}>
        <div className="auth-brand"><span className="auth-brand-mark" aria-hidden="true">R</span><span>Raeez Bookkeeping</span></div>
        <div className="auth-heading">
          <p>PRACTICE INVITATION</p>
          <h1>Join the practice</h1>
        </div>
        <p className="auth-copy">
          You are signed in as <span className="font-medium">{email}</span>. The invitation only works for the email address
          it was sent to.
        </p>
        {error && <p className="auth-feedback error" role="alert">{error}</p>}
        <button
          type="button"
          onClick={accept}
          disabled={busy}
          className="auth-primary-button"
        >
          {busy ? 'Joining…' : 'Accept invitation'}
        </button>
        <button type="button" onClick={switchAccount} className="auth-secondary-button">
          Use a different account
        </button>
      </div>
    </main>
  )
}
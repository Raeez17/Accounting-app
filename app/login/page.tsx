'use client'
import { FormEvent, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'

export default function LoginPage() {
  const router = useRouter()
  const [mode, setMode] = useState<'login' | 'signup'>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setLoading(true)
    const { data, error } =
      mode === 'login'
        ? await supabase.auth.signInWithPassword({ email, password })
        : await supabase.auth.signUp({ email, password })
    setLoading(false)
    if (error) {
      setError(error.message)
      return
    }
    if (!data.session) {
      setError('Check your email to confirm your account, then log in.')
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
          <p>YOUR PRACTICE WORKSPACE</p>
          <h1 id="auth-title">{mode === 'login' ? 'Log in' : 'Create your account'}</h1>
          <span>
            {mode === 'login'
              ? 'Sign in to access your accounting workspace.'
              : 'Create your account to get started with Accura.'}
          </span>
        </div>
        <form className="auth-form" onSubmit={handleSubmit}>
          <label className="auth-field">
            <span>Email address</span>
            <input
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@practice.co.za"
            />
          </label>
          <label className="auth-field">
            <span>Password</span>
            <input
              type="password"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              minLength={mode === 'signup' ? 6 : undefined}
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder={mode === 'signup' ? 'At least 6 characters' : 'Enter your password'}
            />
          </label>
          {error && <p className="auth-feedback error" role="alert">{error}</p>}
          <button type="submit" disabled={loading} className="auth-primary-button">
            {loading ? 'Please wait…' : mode === 'login' ? 'Log in' : 'Create account'}
          </button>
        </form>
        <div className="auth-switch">
          <span>{mode === 'login' ? 'New to Accura?' : 'Already have an account?'}</span>
          <button
            type="button"
            onClick={() => {
              setError('')
              setMode(mode === 'login' ? 'signup' : 'login')
            }}
          >
            {mode === 'login' ? 'Create an account' : 'Log in'}
          </button>
        </div>
      </section>
    </main>
  )
}
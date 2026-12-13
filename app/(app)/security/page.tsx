'use client'
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'

type Factor = { id: string; friendly_name?: string | null; status: string; factor_type: string }

const ROLE: Record<string, string> = {
  owner: 'Owner',
  manager: 'Manager',
  reviewer: 'Reviewer',
  read_only: 'Read-only',
}

export default function SecurityPage() {
  const practice = usePractice()
  const [factors, setFactors] = useState<Factor[]>([])
  const [enrol, setEnrol] = useState<{ id: string; qr: string; secret: string } | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const load = useCallback(async () => {
    const { data, error } = await supabase.auth.mfa.listFactors()
    if (error) {
      setError(error.message)
      return
    }
    const all = (data?.all ?? []) as unknown as Factor[]
    setFactors(all.filter((f) => f.factor_type === 'totp'))
  }, [])

  useEffect(() => {
    if (practice) load()
  }, [practice, load])

  const verified = factors.filter((f) => f.status === 'verified')

  async function start() {
    setError('')
    setMessage('')
    setBusy(true)
    // Clear half-finished attempts first, so the name is free
    for (const f of factors.filter((x) => x.status === 'unverified')) {
      await supabase.auth.mfa.unenroll({ factorId: f.id })
    }
    const { data, error } = await supabase.auth.mfa.enroll({
      factorType: 'totp',
      friendlyName: 'Authenticator ' + Date.now(),
    })
    setBusy(false)
    if (error || !data) {
      setError(error?.message ?? 'Could not start the setup.')
      return
    }
    setEnrol({ id: data.id, qr: data.totp.qr_code, secret: data.totp.secret })
    setCode('')
  }

  async function confirmCode() {
    if (!enrol) return
    if (!/^\d{6}$/.test(code.trim())) {
      setError('Enter the 6 digit code shown in your authenticator app.')
      return
    }
    setBusy(true)
    setError('')
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: enrol.id, code: code.trim() })
    setBusy(false)
    if (error) {
      setError('That code was not accepted. Check the code and try again.')
      setCode('')
      return
    }
    setEnrol(null)
    setCode('')
    setMessage('Two-step verification is now on. You will be asked for a code each time you sign in.')
    load()
  }

  async function cancel() {
    if (enrol) await supabase.auth.mfa.unenroll({ factorId: enrol.id })
    setEnrol(null)
    setCode('')
    load()
  }

  async function remove(f: Factor) {
    if (!confirm('Turn off two-step verification for this account? Anyone with your password could then sign in.')) return
    setError('')
    const { error } = await supabase.auth.mfa.unenroll({ factorId: f.id })
    if (error) {
      setError(error.message)
      return
    }
    setMessage('Two-step verification turned off.')
    load()
  }

  if (!practice) return <p className="p-10">Loading...</p>

  return (
    <main className="max-w-2xl mx-auto p-8 space-y-6">
      <h1 className="text-xl font-semibold">Security</h1>
      {message && <p className="text-green-700 text-sm">{message}</p>}
      {error && <p className="text-red-600 text-sm">{error}</p>}

      <div className="bg-white rounded-xl shadow p-6 text-sm space-y-1">
        <p><span className="text-gray-500">Signed in as</span> {practice.email}</p>
        <p><span className="text-gray-500">Role in {practice.name}</span> {ROLE[practice.role] ?? practice.role}</p>
      </div>

      <div className="bg-white rounded-xl shadow p-6 space-y-4">
        <h2 className="font-semibold">Two-step verification</h2>
        <p className="text-sm text-gray-600">
          Adds a 6 digit code from an app on your phone (Google Authenticator, Microsoft Authenticator, Authy, or similar) to
          every sign-in, so a stolen password is not enough.
        </p>

        {verified.length > 0 && !enrol && (
          <div className="space-y-3">
            <p className="text-sm text-green-700">Two-step verification is <span className="font-medium">on</span> for this account.</p>
            {verified.map((f) => (
              <div key={f.id} className="flex items-center justify-between border rounded-lg p-3 text-sm">
                <span>{f.friendly_name || 'Authenticator app'}</span>
                <button onClick={() => remove(f)} className="text-red-600">Turn off</button>
              </div>
            ))}
          </div>
        )}

        {verified.length === 0 && !enrol && (
          <div className="space-y-3">
            <p className="text-sm text-amber-700">Two-step verification is <span className="font-medium">off</span>.</p>
            <button
              onClick={start}
              disabled={busy}
              className="bg-blue-600 text-white rounded-lg px-4 py-2 text-sm disabled:opacity-50"
            >
              {busy ? 'Starting...' : 'Turn on two-step verification'}
            </button>
          </div>
        )}

        {enrol && (
          <div className="space-y-4">
            <ol className="list-decimal ml-5 text-sm space-y-1">
              <li>Open your authenticator app and add a new account.</li>
              <li>Scan this code, or type the setup key in by hand.</li>
              <li>Enter the 6 digit code the app shows.</li>
            </ol>
            <img src={enrol.qr} alt="QR code for your authenticator app" className="w-44 h-44 border rounded-lg" />
            <p className="text-xs text-gray-600">
              Setup key: <span className="font-mono break-all">{enrol.secret}</span>
              <br />
              Store this key somewhere safe, such as a password manager. If you lose your phone, it is the only way to set the
              app up again.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <input
                className="border rounded-lg p-2 w-36 tracking-widest text-center"
                inputMode="numeric"
                maxLength={6}
                placeholder="123456"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              />
              <button
                onClick={confirmCode}
                disabled={busy}
                className="bg-blue-600 text-white rounded-lg px-4 py-2 text-sm disabled:opacity-50"
              >
                Confirm
              </button>
              <button onClick={cancel} className="text-sm text-gray-600">Cancel</button>
            </div>
          </div>
        )}
      </div>

      <div className="bg-white rounded-xl shadow p-6 text-sm text-gray-600 space-y-2">
        <h2 className="font-semibold text-gray-900">If you lose your phone</h2>
        <p>
          Someone who administers the platform has to remove your authenticator for you, and you can then sign in with your
          password and set up a new one. There is no self-service recovery yet, so keep the setup key safe.
        </p>
      </div>
    </main>
  )
}
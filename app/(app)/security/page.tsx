'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Image from 'next/image'
import {
  ArrowRight,
  BadgeCheck,
  Building2,
  Check,
  CheckCircle2,
  CircleAlert,
  Copy,
  KeyRound,
  LoaderCircle,
  LockKeyhole,
  Mail,
  ShieldCheck,
  ShieldOff,
  Smartphone,
  UserRound,
  X,
} from 'lucide-react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'
import { ROLE_LABEL } from '@/lib/roles'

type Factor = { id: string; friendly_name?: string | null; status: string; factor_type: string }
type SetupStep = 'intro' | 'setup' | 'verify' | 'success'
type AccountIdentity = { name: string | null; email: string; emailVerified: boolean }

function authFailure(error: { status?: number }, fallback: string) {
  return error.status === 401
    ? 'Your sign-in session has expired. Sign in again to manage security settings.'
    : fallback
}

function displayName(metadata: Record<string, unknown> | undefined) {
  if (!metadata) return null
  for (const key of ['full_name', 'name', 'display_name']) {
    const value = metadata[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return null
}

export default function SecurityPage() {
  const practice = usePractice()
  const router = useRouter()
  const [identity, setIdentity] = useState<AccountIdentity | null>(null)
  const [factors, setFactors] = useState<Factor[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [setupStep, setSetupStep] = useState<SetupStep | null>(null)
  const [enrol, setEnrol] = useState<{ id: string; qr: string; secret: string } | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [confirmDisable, setConfirmDisable] = useState(false)

  const refreshSecurity = useCallback(async () => {
    if (!practice) return null
    setLoading(true)
    setLoadError('')

    try {
      const [userResult, factorResult] = await Promise.all([
        supabase.auth.getUser(),
        supabase.auth.mfa.listFactors(),
      ])

      if (userResult.error || !userResult.data.user) {
        setIdentity(null)
        setFactors([])
        if (userResult.error?.status === 401 || !userResult.data.user) router.replace('/login')
        setLoadError('Could not verify the signed-in account. Sign in again and retry.')
        return null
      }

      if (factorResult.error) {
        setIdentity(null)
        setFactors([])
        if (factorResult.error.status === 401) router.replace('/login')
        setLoadError(authFailure(factorResult.error, 'Could not verify two-step verification status. Retry in a moment.'))
        return null
      }

      const user = userResult.data.user
      const nextFactors = ((factorResult.data?.all ?? []) as Factor[])
        .filter((factor) => factor.factor_type === 'totp')
      setIdentity({
        name: displayName(user.user_metadata),
        email: user.email ?? practice.email,
        emailVerified: Boolean(user.email_confirmed_at),
      })
      setFactors(nextFactors)
      return nextFactors
    } catch {
      setIdentity(null)
      setFactors([])
      setLoadError('Could not load security information. Check your connection and retry.')
      return null
    } finally {
      setLoading(false)
    }
  }, [practice, router])

  useEffect(() => {
    if (!practice) return
    const timer = window.setTimeout(() => void refreshSecurity(), 0)
    return () => window.clearTimeout(timer)
  }, [practice, refreshSecurity])

  const verifiedFactors = useMemo(
    () => factors.filter((factor) => factor.status === 'verified'),
    [factors]
  )
  const pendingFactors = useMemo(
    () => factors.filter((factor) => factor.status === 'unverified'),
    [factors]
  )
  const isEnabled = verifiedFactors.length > 0

  function clearSetup() {
    setSetupStep(null)
    setEnrol(null)
    setCode('')
    setCopied(false)
    setError('')
  }

  async function beginEnrollment() {
    if (busy) return
    setBusy(true)
    setError('')
    setMessage('')

    try {
      for (const factor of pendingFactors) {
        const { error: cleanupError } = await supabase.auth.mfa.unenroll({ factorId: factor.id })
        if (cleanupError) {
          setBusy(false)
          setError(authFailure(cleanupError, 'Could not clear an unfinished authenticator setup. Refresh the status and try again.'))
          await refreshSecurity()
          return
        }
      }

      const { data, error: enrollError } = await supabase.auth.mfa.enroll({
        factorType: 'totp',
        friendlyName: 'Authenticator app',
      })
      if (enrollError || !data?.totp?.qr_code || !data.totp.secret) {
        let cleanupFailed = false
        if (data?.id) {
          const { error: cleanupError } = await supabase.auth.mfa.unenroll({ factorId: data.id })
          cleanupFailed = Boolean(cleanupError)
        }
        setBusy(false)
        setError(enrollError
          ? authFailure(enrollError, 'Could not start authenticator setup. Please try again.')
          : cleanupFailed
            ? 'The setup could not be generated or fully cancelled. Refresh your security status before trying again.'
            : 'The authenticator setup could not be generated. Please try again.')
        await refreshSecurity()
        return
      }

      setEnrol({ id: data.id, qr: data.totp.qr_code, secret: data.totp.secret })
      setSetupStep('setup')
      setCode('')
      setCopied(false)
    } catch {
      setError('Could not start authenticator setup. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  async function copySetupKey() {
    if (!enrol) return
    try {
      await navigator.clipboard.writeText(enrol.secret)
      setCopied(true)
      setError('')
    } catch {
      setCopied(false)
      setError('Could not copy the setup key. You can select and copy it manually.')
    }
  }

  async function verifyEnrollment() {
    if (!enrol || busy) return
    const verificationCode = code.trim()
    if (!/^\d{6}$/.test(verificationCode)) {
      setError('Enter the six-digit code from your authenticator app.')
      return
    }

    setBusy(true)
    setError('')
    try {
      const { error: verifyError } = await supabase.auth.mfa.challengeAndVerify({
        factorId: enrol.id,
        code: verificationCode,
      })
      setCode('')
      if (verifyError) {
        setError(authFailure(verifyError, 'That code was not accepted. Check the code in your authenticator app and try again.'))
        return
      }

      setEnrol(null)
      setCopied(false)
      setSetupStep(null)
      const latestFactors = await refreshSecurity()
      if (!latestFactors?.some((factor) => factor.id === enrol.id && factor.status === 'verified')) {
        setError(latestFactors
          ? 'The code was accepted, but the verified status could not be confirmed. Refresh the page before continuing.'
          : 'The code was accepted, but your security status could not be refreshed. Retry the status check before continuing.')
        return
      }
      setSetupStep('success')
    } catch {
      setCode('')
      setError('Could not verify the code. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  async function cancelEnrollment() {
    if (busy) return
    if (!enrol) {
      clearSetup()
      return
    }

    setBusy(true)
    setError('')
    try {
      const { error: cancelError } = await supabase.auth.mfa.unenroll({ factorId: enrol.id })
      if (cancelError) {
        await refreshSecurity()
        setError(authFailure(cancelError, 'Could not cancel this setup. The unverified authenticator may still be listed; refresh and try again.'))
        return
      }
      clearSetup()
      setMessage('Authenticator setup cancelled. Two-step verification remains unchanged.')
      await refreshSecurity()
    } catch {
      setError('Could not cancel this setup. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  function closeSetup() {
    if (busy) return
    if (setupStep === 'intro' || setupStep === 'success') {
      clearSetup()
      return
    }
    void cancelEnrollment()
  }

  async function disableTwoStep() {
    if (busy || verifiedFactors.length === 0) return
    setBusy(true)
    setError('')
    setMessage('')

    try {
      const { data: assurance, error: assuranceError } =
        await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
      if (assuranceError) {
        setError(authFailure(assuranceError, 'Could not verify your current sign-in level. Refresh and try again.'))
        return
      }
      if (!assurance || assurance.currentLevel !== 'aal2') {
        setError('For your protection, sign in again and complete an authenticator challenge before disabling two-step verification.')
        return
      }

      for (const factor of verifiedFactors) {
        const { error: unenrollError } = await supabase.auth.mfa.unenroll({ factorId: factor.id })
        if (unenrollError) {
          await refreshSecurity()
          setError(authFailure(unenrollError, 'Could not disable all authenticators. Your status has been refreshed; any remaining factor is still active.'))
          return
        }
      }

      const latestFactors = await refreshSecurity()
      if (!latestFactors) {
        setError('The authenticator was removed, but the current security status could not be confirmed. Refresh the page to check it.')
        return
      }
      if (latestFactors.some((factor) => factor.status === 'verified')) {
        setError('Some verified authenticators remain active. Review the current status and try again.')
        return
      }

      setConfirmDisable(false)
      setMessage('Two-step verification is now disabled.')
    } catch {
      await refreshSecurity()
      setError('Could not disable two-step verification. Refresh the status and try again.')
    } finally {
      setBusy(false)
    }
  }

  if (!practice) return <main className="security-loading">Loading account security…</main>

  return (
    <main className="security-page">
      <header className="security-header">
        <div className="security-header-icon"><ShieldCheck size={21} /></div>
        <div>
          <p className="security-eyebrow">ACCOUNT / SECURITY</p>
          <h1>Security</h1>
          <p>Manage your account security and protect access to your bookkeeping workspace.</p>
        </div>
      </header>

      {message && (
        <div className="security-alert success" role="status">
          <CheckCircle2 size={17} />
          <span>{message}</span>
        </div>
      )}
      {error && !setupStep && (
        <div className="security-alert error" role="alert">
          <CircleAlert size={17} />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <section className="security-loading-card" aria-live="polite">
          <LoaderCircle size={19} className="security-spinner" />
          <span>Checking your account security…</span>
        </section>
      ) : loadError ? (
        <section className="security-unavailable">
          <CircleAlert size={20} />
          <div>
            <h2>Security status unavailable</h2>
            <p>{loadError}</p>
            <button type="button" className="security-secondary-button" onClick={() => void refreshSecurity()}>
              Retry
            </button>
          </div>
        </section>
      ) : (
        <>
          <section className="security-section">
            <div className="security-section-heading">
              <div>
                <p className="security-eyebrow">YOUR WORKSPACE</p>
                <h2>Account information</h2>
                <p>Your signed-in account and its role in this practice.</p>
              </div>
            </div>
            <div className="security-account-card">
              <div className="security-account-primary">
                <span className="security-account-avatar">
                  {identity?.name ? identity.name.slice(0, 1).toUpperCase() : <UserRound size={19} />}
                </span>
                <div>
                  <span className="security-field-label">Signed-in account</span>
                  <strong>{identity?.name || identity?.email || practice.email}</strong>
                  {identity?.email && identity.name && <span className="security-account-email">{identity.email}</span>}
                </div>
              </div>
              <div className="security-account-details">
                <div className="security-detail">
                  <span className="security-detail-icon"><Mail size={16} /></span>
                  <div><span className="security-field-label">Email address</span><strong>{identity?.email || practice.email}</strong></div>
                  {identity?.emailVerified && <span className="security-verified-label"><BadgeCheck size={14} /> Verified</span>}
                </div>
                <div className="security-detail">
                  <span className="security-detail-icon"><Building2 size={16} /></span>
                  <div><span className="security-field-label">Practice / workspace</span><strong>{practice.name || 'Practice'}</strong></div>
                </div>
                <div className="security-detail">
                  <span className="security-detail-icon"><UserRound size={16} /></span>
                  <div><span className="security-field-label">Practice role</span><strong>{ROLE_LABEL[practice.role] ?? practice.role}</strong></div>
                  <span className="security-role-note">Access level</span>
                </div>
              </div>
            </div>
          </section>

          <section className="security-section">
            <div className="security-section-heading">
              <div>
                <p className="security-eyebrow">SIGN-IN PROTECTION</p>
                <h2>Two-step verification</h2>
                <p>Add an extra layer of protection by requiring a verification code from your authenticator app when signing in.</p>
              </div>
            </div>
            <div className="security-status-card">
              <div className="security-status-top">
                <span className={`security-status-icon ${isEnabled ? 'enabled' : 'disabled'}`}>
                  {isEnabled ? <ShieldCheck size={21} /> : <LockKeyhole size={21} />}
                </span>
                <div className="security-status-copy">
                  <div className="security-status-title">
                    <h3>Authenticator verification</h3>
                    <span className={`security-status-pill ${isEnabled ? 'enabled' : 'disabled'}`}>
                      <i />{isEnabled ? 'Enabled' : 'Disabled'}
                    </span>
                  </div>
                  <p>
                    {isEnabled
                      ? 'An authenticator code is required to complete sign-in to this account.'
                      : 'Your account currently uses its existing sign-in protection without an authenticator code.'}
                  </p>
                  {isEnabled && verifiedFactors.length > 0 && (
                    <div className="security-authenticators">
                      {verifiedFactors.map((factor) => (
                        <span key={factor.id}><Smartphone size={14} />{factor.friendly_name || 'Authenticator app'}</span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              <div className="security-status-action">
                {isEnabled ? (
                  <button type="button" className="security-danger-quiet-button" onClick={() => {
                    setError('')
                    setConfirmDisable(true)
                  }}>
                    <ShieldOff size={15} /> Disable two-step verification
                  </button>
                ) : (
                  <button type="button" className="security-primary-button" onClick={() => {
                    setError('')
                    setMessage('')
                    setSetupStep('intro')
                  }}>
                    <ShieldCheck size={16} /> Enable two-step verification
                  </button>
                )}
              </div>
            </div>
          </section>

          <aside className="security-recovery-note">
            <KeyRound size={17} />
            <p><strong>Recovery reminder</strong> There is currently no self-service recovery if you lose access to your authenticator. Keep your setup key somewhere secure.</p>
          </aside>
        </>
      )}

      {setupStep && (
        <div className="security-overlay" onMouseDown={(event) => {
          if (event.target === event.currentTarget && (setupStep === 'intro' || setupStep === 'success')) clearSetup()
        }}>
          <section
            className="security-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="security-setup-title"
            tabIndex={-1}
            onKeyDown={(event) => {
              if (event.key === 'Escape') closeSetup()
            }}
          >
            <header className="security-dialog-header">
              <div className="security-dialog-heading-icon"><ShieldCheck size={19} /></div>
              <div>
                <p className="security-eyebrow">TWO-STEP VERIFICATION</p>
                <h2 id="security-setup-title">
                  {setupStep === 'intro' && 'Protect your account'}
                  {setupStep === 'setup' && 'Connect your authenticator'}
                  {setupStep === 'verify' && 'Verify your setup'}
                  {setupStep === 'success' && 'Two-step verification is on'}
                </h2>
              </div>
              <button type="button" className="security-close-button" aria-label="Close setup" onClick={closeSetup} disabled={busy}>
                <X size={18} />
              </button>
            </header>

            {setupStep !== 'success' && (
              <div className="security-step-indicator" aria-label="Setup progress">
                {(['intro', 'setup', 'verify'] as const).map((step, index) => {
                  const stepIndex = (['intro', 'setup', 'verify'] as const).indexOf(setupStep as 'intro' | 'setup' | 'verify')
                  return (
                    <span key={step} className={index <= stepIndex ? 'active' : ''}>
                      <i>{index + 1}</i>{['Introduction', 'Authenticator', 'Verification'][index]}
                    </span>
                  )
                })}
              </div>
            )}

            {error && (
              <div className="security-dialog-alert" role="alert">
                <CircleAlert size={16} /><span>{error}</span>
              </div>
            )}

            <div className="security-dialog-content">
              {setupStep === 'intro' && (
                <div className="security-intro-step">
                  <span className="security-step-art"><Smartphone size={28} /><LockKeyhole size={16} /></span>
                  <h3>Use an authenticator app at sign-in</h3>
                  <p>Set up an authenticator app to generate verification codes when you sign in. Google Authenticator, Microsoft Authenticator, and other TOTP apps are supported.</p>
                  <div className="security-flow-note"><CheckCircle2 size={16} /><span>You’ll scan a QR code or enter a setup key, then verify it with a six-digit code.</span></div>
                </div>
              )}

              {setupStep === 'setup' && enrol && (
                <div className="security-enrol-step">
                  <p className="security-instruction">Add this account to your authenticator app by scanning the QR code. If you can’t scan it, enter the setup key manually.</p>
                  <div className="security-qr-wrap">
                    <Image src={enrol.qr} alt="Authenticator setup QR code" width={170} height={170} unoptimized />
                    <span>Scan with your authenticator app</span>
                  </div>
                  <div className="security-manual-key">
                    <div>
                      <span className="security-field-label">Manual setup key</span>
                      <code>{enrol.secret}</code>
                    </div>
                    <button type="button" className="security-copy-button" onClick={() => void copySetupKey()}>
                      {copied ? <Check size={15} /> : <Copy size={15} />}
                      {copied ? 'Copied' : 'Copy key'}
                    </button>
                  </div>
                  <aside className="security-recovery-warning" role="note">
                    <KeyRound size={17} />
                    <div>
                      <strong>Keep your setup key safe</strong>
                      <p>If you lose access to your authenticator app, there is currently no self-service recovery option. Keep your setup key in a secure location before completing setup.</p>
                    </div>
                  </aside>
                </div>
              )}

              {setupStep === 'verify' && (
                <div className="security-verify-step">
                  <span className="security-verify-icon"><Smartphone size={22} /></span>
                  <p>Enter the current six-digit code shown for this account in your authenticator app.</p>
                  <label htmlFor="security-verification-code">Authenticator code</label>
                  <input
                    id="security-verification-code"
                    className="security-code-input"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    placeholder="000000"
                    value={code}
                    onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') void verifyEnrollment()
                    }}
                    autoFocus
                    disabled={busy}
                  />
                  <span className="security-code-hint">Codes refresh every 30 seconds. Check that your phone’s time is set automatically.</span>
                </div>
              )}

              {setupStep === 'success' && (
                <div className="security-success-step">
                  <span className="security-success-icon"><CheckCircle2 size={27} /></span>
                  <h3>Two-step verification is now enabled.</h3>
                  <p>Your authenticator app will be required when signing in to this account.</p>
                </div>
              )}
            </div>

            <footer className="security-dialog-footer">
              {setupStep === 'intro' && (
                <>
                  <button type="button" className="security-secondary-button" onClick={closeSetup} disabled={busy}>Cancel</button>
                  <button type="button" className="security-primary-button" onClick={() => void beginEnrollment()} disabled={busy}>
                    {busy ? <LoaderCircle size={15} className="security-spinner" /> : <ArrowRight size={15} />}
                    {busy ? 'Preparing…' : 'Continue'}
                  </button>
                </>
              )}
              {setupStep === 'setup' && (
                <>
                  <button type="button" className="security-secondary-button" onClick={() => void cancelEnrollment()} disabled={busy}>Cancel setup</button>
                  <button type="button" className="security-primary-button" onClick={() => {
                    setError('')
                    setSetupStep('verify')
                  }} disabled={busy || !enrol}>
                    Continue to verification <ArrowRight size={15} />
                  </button>
                </>
              )}
              {setupStep === 'verify' && (
                <>
                  <button type="button" className="security-secondary-button" onClick={() => void cancelEnrollment()} disabled={busy}>Cancel setup</button>
                  <button type="button" className="security-primary-button" onClick={() => void verifyEnrollment()} disabled={busy || code.length !== 6}>
                    {busy ? <LoaderCircle size={15} className="security-spinner" /> : <Check size={15} />}
                    {busy ? 'Verifying…' : 'Verify and enable'}
                  </button>
                </>
              )}
              {setupStep === 'success' && (
                <button type="button" className="security-primary-button" onClick={clearSetup}>
                  Done <Check size={15} />
                </button>
              )}
            </footer>
          </section>
        </div>
      )}

      {confirmDisable && (
        <div className="security-overlay" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !busy) setConfirmDisable(false)
        }}>
          <section className="security-dialog security-disable-dialog" role="dialog" aria-modal="true" aria-labelledby="security-disable-title">
            <header className="security-dialog-header">
              <div className="security-dialog-heading-icon warning"><ShieldOff size={19} /></div>
              <div>
                <p className="security-eyebrow">ACCOUNT PROTECTION</p>
                <h2 id="security-disable-title">Disable two-step verification?</h2>
              </div>
              <button type="button" className="security-close-button" aria-label="Close confirmation" onClick={() => setConfirmDisable(false)} disabled={busy}>
                <X size={18} />
              </button>
            </header>
            <div className="security-disable-copy">
              <p>Disabling two-step verification reduces the additional protection on your account. You will no longer need an authenticator code when signing in.</p>
              <p>Your current session must have completed an authenticator challenge before this change can be made.</p>
            </div>
            {error && <div className="security-dialog-alert" role="alert"><CircleAlert size={16} /><span>{error}</span></div>}
            <footer className="security-dialog-footer">
              <button type="button" className="security-secondary-button" onClick={() => setConfirmDisable(false)} disabled={busy}>Keep enabled</button>
              <button type="button" className="security-danger-button" onClick={() => void disableTwoStep()} disabled={busy}>
                {busy ? <LoaderCircle size={15} className="security-spinner" /> : <ShieldOff size={15} />}
                {busy ? 'Disabling…' : 'Disable two-step verification'}
              </button>
            </footer>
          </section>
        </div>
      )}
    </main>
  )
}

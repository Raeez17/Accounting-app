'use client'

import { useCallback, useEffect, useState, type FormEvent } from 'react'
import {
  AlertCircle,
  ArrowUpRight,
  Building2,
  CalendarDays,
  Check,
  CheckCircle2,
  ClipboardCheck,
  CircleAlert,
  Copy,
  Link2,
  LoaderCircle,
  Mail,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'
import { ROLE_LABEL, canManage, isOwner } from '@/lib/roles'

type Member = { uid: string; email: string; role: string; joined_at: string }
type Invite = {
  id: string
  email: string
  role: string
  created_at: string
  expires_at: string
  accepted_at: string | null
  revoked: boolean
}
type ConfirmAction = { kind: 'remove'; member: Member } | { kind: 'cancel'; invite: Invite }

const ROLES = [
  { value: 'manager', help: 'Manage clients, templates, upload links, chasing, and the audit log.' },
  { value: 'reviewer', help: 'Review documents, reconcile, categorise, and use the AI reader.' },
  { value: 'read_only', help: 'View practice information without making changes.' },
]

function formattedDate(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? '—'
    : new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' }).format(date)
}

export default function TeamPage() {
  const practice = usePractice()
  const [members, setMembers] = useState<Member[]>([])
  const [invites, setInvites] = useState<Invite[]>([])
  const [email, setEmail] = useState('')
  const [role, setRole] = useState('reviewer')
  const [link, setLink] = useState('')
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [now, setNow] = useState(0)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null)
  const [dialogError, setDialogError] = useState('')

  const load = useCallback(async (silent = false) => {
    if (!practice || !canManage(practice.role)) {
      if (!silent) setLoading(false)
      return
    }
    if (silent) setRefreshing(true)
    else {
      setLoading(true)
      setError('')
      setMembers([])
      setInvites([])
      setLink('')
      setConfirmAction(null)
    }

    try {
      const memberResult = await supabase.rpc('list_team', { p_practice: practice.id })
      if (memberResult.error) {
        setError(`Could not load team members: ${memberResult.error.message}`)
        return
      }
      setMembers((memberResult.data as Member[]) ?? [])

      if (isOwner(practice.role)) {
        const inviteResult = await supabase
          .from('practice_invites')
          .select('id, email, role, created_at, expires_at, accepted_at, revoked')
          .order('created_at', { ascending: false })
          .limit(50)
        if (inviteResult.error) {
          setInvites([])
          setError(`Team members loaded, but invitations could not be loaded: ${inviteResult.error.message}`)
        } else {
          setInvites((inviteResult.data as Invite[]) ?? [])
        }
      } else {
        setInvites([])
      }
    } catch {
      setError('Could not load team information. Check your connection and retry.')
    } finally {
      if (silent) setRefreshing(false)
      else setLoading(false)
    }
  }, [practice])

  useEffect(() => {
    if (!practice) return
    const timer = window.setTimeout(() => void load(), 0)
    return () => window.clearTimeout(timer)
  }, [practice, load])

  useEffect(() => {
    const timer = window.setTimeout(() => setNow(Date.now()), 0)
    return () => window.clearTimeout(timer)
  }, [])

  async function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!practice || busyAction || !email.trim()) return
    setError('')
    setMessage('')
    setLink('')
    setBusyAction('invite')
    try {
      const { data, error: inviteError } = await supabase.rpc('create_invite', {
        p_practice: practice.id,
        p_email: email.trim(),
        p_role: role,
      })
      if (inviteError || !data) {
        setError(inviteError?.message ?? 'Could not create the invitation.')
        return
      }
      setLink(`${window.location.origin}/join#code=${data}`)
      setEmail('')
      setMessage(`Invitation created for ${email.trim()}.`)
      await load(true)
    } catch {
      setError('Could not create the invitation. Check your connection and try again.')
    } finally {
      setBusyAction(null)
    }
  }

  async function copyInviteLink() {
    try {
      await navigator.clipboard.writeText(link)
      setMessage('Invitation link copied. Send it privately to the invited person.')
      setError('')
    } catch {
      setError('Could not copy the invitation link. Select and copy it manually.')
    }
  }

  async function changeRole(member: Member, nextRole: string) {
    if (!practice || nextRole === member.role || busyAction) return
    setError('')
    setMessage('')
    setBusyAction(`role:${member.uid}`)
    try {
      const { error: roleError } = await supabase.rpc('change_role', {
        p_practice: practice.id,
        p_user: member.uid,
        p_role: nextRole,
      })
      if (roleError) {
        setError(roleError.message)
        return
      }
      setMessage(`${member.email} is now ${ROLE_LABEL[nextRole] ?? nextRole}.`)
      await load(true)
    } catch {
      setError('Could not update this role. Check your connection and try again.')
    } finally {
      setBusyAction(null)
    }
  }

  async function applyConfirmedAction() {
    if (!practice || !confirmAction || busyAction) return
    setDialogError('')
    setBusyAction('confirm')
    try {
      const result = confirmAction.kind === 'remove'
        ? await supabase.rpc('remove_member', {
          p_practice: practice.id,
          p_user: confirmAction.member.uid,
        })
        : await supabase.rpc('revoke_invite', { p_invite: confirmAction.invite.id })

      if (result.error) {
        setDialogError(result.error.message)
        return
      }

      setConfirmAction(null)
      setMessage(confirmAction.kind === 'remove'
        ? `${confirmAction.member.email} was removed from the practice.`
        : 'Invitation cancelled.')
      setError('')
      await load(true)
    } catch {
      setDialogError('The action could not be completed. Check your connection and try again.')
    } finally {
      setBusyAction(null)
    }
  }

  const inviteStatus = (inviteItem: Invite) => {
    if (inviteItem.accepted_at) return 'Accepted'
    if (inviteItem.revoked) return 'Cancelled'
    if (now > Date.parse(inviteItem.expires_at)) return 'Expired'
    return 'Pending'
  }

  if (!practice) return <main className="team-loading">Loading team access…</main>
  if (!canManage(practice.role)) {
    return (
      <main className="team-page">
        <section className="team-access-denied">
          <span><ShieldCheck size={20} /></span>
          <h1>Team access</h1>
          <p>Only practice owners and managers can view team membership.</p>
        </section>
      </main>
    )
  }

  const owner = isOwner(practice.role)
  const pendingInvites = invites.filter((inviteItem) => inviteStatus(inviteItem) === 'Pending').length
  const managers = members.filter((member) => member.role === 'owner' || member.role === 'manager').length
  const reviewers = members.filter((member) => member.role === 'reviewer').length
  const readOnly = members.filter((member) => member.role === 'read_only').length

  return (
    <main className="team-page">
      <header className="team-header">
        <div className="team-title">
          <p className="team-eyebrow">PRACTICE ACCESS</p>
          <h1>Team</h1>
          <p>Manage who can access your practice and what they can do.</p>
        </div>
        <div className="team-header-actions">
          <span className="team-practice-badge"><Building2 size={14} />{practice.name || 'Your practice'}</span>
          <button type="button" className="team-secondary-button" onClick={() => void load(true)} disabled={refreshing || loading}>
            {refreshing ? <LoaderCircle size={15} className="team-spinner" /> : <RefreshCw size={15} />}
            Refresh
          </button>
        </div>
      </header>

      {message && (
        <div className="team-alert success" role="status">
          <CheckCircle2 size={16} /><span>{message}</span>
          {link && <button type="button" onClick={() => { setLink(''); setMessage('') }} aria-label="Hide invitation link"><X size={15} /></button>}
        </div>
      )}
      {error && <div className="team-alert error" role="alert"><CircleAlert size={16} /><span>{error}</span></div>}

      {loading ? (
        <div className="team-loading-card" aria-live="polite">
          <LoaderCircle size={18} className="team-spinner" /><span>Loading practice team…</span>
        </div>
      ) : (
        <>
          <section className="team-overview" aria-label="Team overview">
            <article className="team-overview-card">
              <span className="team-overview-icon purple"><Users size={17} /></span>
              <div><p>Team members</p><strong>{members.length}</strong><small>With practice access</small></div>
            </article>
            <article className="team-overview-card">
              <span className="team-overview-icon lavender"><ShieldCheck size={17} /></span>
              <div><p>Owners & managers</p><strong>{managers}</strong><small>Can manage practice work</small></div>
            </article>
            <article className="team-overview-card">
              <span className="team-overview-icon blue"><Check size={17} /></span>
              <div><p>Reviewers</p><strong>{reviewers}</strong><small>Can review and process work</small></div>
            </article>
            <article className="team-overview-card">
              <span className="team-overview-icon neutral"><ClipboardCheck size={17} /></span>
              <div><p>{owner ? 'Pending invitations' : 'Read-only members'}</p><strong>{owner ? pendingInvites : readOnly}</strong><small>{owner ? 'Awaiting acceptance' : 'View-only access'}</small></div>
            </article>
          </section>

          {owner && (
            <section className="team-panel team-invite-panel">
              <div className="team-panel-heading">
                <span className="team-panel-icon"><UserPlus size={18} /></span>
                <div>
                  <p className="team-eyebrow">GROW YOUR PRACTICE</p>
                  <h2>Invite a teammate</h2>
                  <p>Create a secure, single-use invitation for a team member.</p>
                </div>
              </div>
              <form className="team-invite-form" onSubmit={(event) => void invite(event)}>
                <div className="team-form-field team-email-field">
                  <label htmlFor="team-invite-email">Email address</label>
                  <div className="team-input-with-icon"><Mail size={15} /><input id="team-invite-email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@practice.com" /></div>
                </div>
                <div className="team-form-field">
                  <label htmlFor="team-invite-role">Practice role</label>
                  <select id="team-invite-role" value={role} onChange={(event) => setRole(event.target.value)}>
                    {ROLES.map((option) => <option key={option.value} value={option.value}>{ROLE_LABEL[option.value]}</option>)}
                  </select>
                </div>
                <button type="submit" className="team-primary-button" disabled={busyAction !== null || !email.trim()}>
                  {busyAction === 'invite' ? <LoaderCircle size={15} className="team-spinner" /> : <UserPlus size={15} />}
                  {busyAction === 'invite' ? 'Creating invite…' : 'Create invitation'}
                </button>
                <p className="team-role-help">{ROLES.find((option) => option.value === role)?.help}</p>
              </form>

              {link && (
                <div className="team-invite-created">
                  <div className="team-invite-created-title"><CheckCircle2 size={16} /><strong>Invitation created</strong><span>Shown only once</span></div>
                  <p>Send this link privately to the invited person. It is single-use, tied to the email address entered, and expires in 7 days.</p>
                  <div className="team-invite-link">
                    <Link2 size={15} /><code>{link}</code>
                    <button type="button" onClick={() => void copyInviteLink()}><Copy size={14} />Copy link</button>
                  </div>
                </div>
              )}
            </section>
          )}

          <section className="team-panel">
            <div className="team-list-heading">
              <div>
                <p className="team-eyebrow">ACCESS ROSTER</p>
                <h2>People <span>{members.length}</span></h2>
                <p>Team members and their current practice permissions.</p>
              </div>
              {owner && <span className="team-permission-note"><ShieldCheck size={14} />Only owners can change roles</span>}
            </div>
            {members.length === 0 ? (
              <div className="team-empty">
                <span><Users size={20} /></span><strong>No team members found</strong><p>Team access will appear here once a member joins the practice.</p>
              </div>
            ) : (
              <div className="team-table-wrap">
                <table className="team-table">
                  <thead><tr><th>Team member</th><th>Practice role</th><th>Date joined</th><th><span className="team-sr-only">Actions</span></th></tr></thead>
                  <tbody>
                    {members.map((member) => {
                      const self = member.email.toLowerCase() === practice.email.toLowerCase()
                      const locked = member.role === 'owner' || self || !owner
                      return (
                        <tr key={member.uid}>
                          <td>
                            <div className="team-member">
                              <span className="team-member-avatar">{member.email.trim().charAt(0).toUpperCase() || 'U'}</span>
                              <div><strong>{member.email}</strong>{self && <span className="team-you-badge">You</span>}</div>
                            </div>
                          </td>
                          <td>
                            {locked ? (
                              <span className={`team-role-badge ${member.role}`}>{ROLE_LABEL[member.role] ?? member.role}</span>
                            ) : (
                              <select
                                aria-label={`Role for ${member.email}`}
                                className="team-role-select"
                                value={member.role}
                                disabled={busyAction !== null}
                                onChange={(event) => void changeRole(member, event.target.value)}
                              >
                                {ROLES.map((option) => <option key={option.value} value={option.value}>{ROLE_LABEL[option.value]}</option>)}
                              </select>
                            )}
                          </td>
                          <td><span className="team-date"><CalendarDays size={14} />{formattedDate(member.joined_at)}</span></td>
                          <td className="team-actions-cell">
                            {!locked && (
                              <button
                                type="button"
                                className="team-remove-button"
                                aria-label={`Remove ${member.email}`}
                                disabled={busyAction !== null}
                                onClick={() => {
                                  setDialogError('')
                                  setConfirmAction({ kind: 'remove', member })
                                }}
                              >
                                <Trash2 size={15} /><span>Remove</span>
                              </button>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {owner && (
            <section className="team-panel team-invitations-panel">
              <div className="team-list-heading">
                <div>
                  <p className="team-eyebrow">INVITATION HISTORY</p>
                  <h2>Invitations <span>{invites.length}</span></h2>
                  <p>Review pending, accepted, expired, and cancelled invitations.</p>
                </div>
                <span className="team-invite-summary"><Mail size={14} />{pendingInvites} pending</span>
              </div>
              {invites.length === 0 ? (
                <div className="team-empty compact">
                  <span><Mail size={19} /></span><strong>No invitations yet</strong><p>Invitations you create will be listed here.</p>
                </div>
              ) : (
                <div className="team-table-wrap">
                  <table className="team-table team-invites-table">
                    <thead><tr><th>Email</th><th>Role</th><th>Status</th><th>Expires</th><th><span className="team-sr-only">Actions</span></th></tr></thead>
                    <tbody>
                      {invites.map((inviteItem) => {
                        const status = inviteStatus(inviteItem)
                        return (
                          <tr key={inviteItem.id}>
                            <td><div className="team-invite-email"><Mail size={14} />{inviteItem.email}</div></td>
                            <td><span className={`team-role-badge ${inviteItem.role}`}>{ROLE_LABEL[inviteItem.role] ?? inviteItem.role}</span></td>
                            <td><span className={`team-invite-status ${status.toLowerCase()}`}><i />{status}</span></td>
                            <td><span className="team-date"><CalendarDays size={14} />{formattedDate(inviteItem.expires_at)}</span></td>
                            <td className="team-actions-cell">
                              {status === 'Pending' && (
                                <button
                                  type="button"
                                  className="team-remove-button"
                                  disabled={busyAction !== null}
                                  onClick={() => {
                                    setDialogError('')
                                    setConfirmAction({ kind: 'cancel', invite: inviteItem })
                                  }}
                                >
                                  <X size={15} /><span>Cancel</span>
                                </button>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
        </>
      )}

      {confirmAction && (
        <div className="team-overlay" onMouseDown={(event) => {
          if (event.target === event.currentTarget && busyAction !== 'confirm') setConfirmAction(null)
        }}>
          <section
            className="team-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="team-confirm-title"
            tabIndex={-1}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && busyAction !== 'confirm') setConfirmAction(null)
            }}
          >
            <header className="team-dialog-header">
              <span className="team-dialog-icon"><AlertCircle size={18} /></span>
              <div>
                <p className="team-eyebrow">CONFIRM CHANGE</p>
                <h2 id="team-confirm-title">{confirmAction.kind === 'remove' ? 'Remove team member?' : 'Cancel invitation?'}</h2>
              </div>
              <button type="button" className="team-close-button" aria-label="Close dialog" disabled={busyAction === 'confirm'} onClick={() => setConfirmAction(null)}><X size={17} /></button>
            </header>
            <div className="team-dialog-copy">
              {confirmAction.kind === 'remove'
                ? <p><strong>{confirmAction.member.email}</strong> will lose access to this practice immediately. Existing practice records will not be deleted.</p>
                : <p>The invitation for <strong>{confirmAction.invite.email}</strong> will no longer be valid.</p>}
            </div>
            {dialogError && <div className="team-alert error in-dialog" role="alert"><CircleAlert size={15} /><span>{dialogError}</span></div>}
            <footer className="team-dialog-footer">
              <button type="button" className="team-secondary-button" disabled={busyAction === 'confirm'} onClick={() => setConfirmAction(null)}>Go back</button>
              <button type="button" className="team-danger-button" disabled={busyAction === 'confirm'} onClick={() => void applyConfirmedAction()}>
                {busyAction === 'confirm' ? <LoaderCircle size={15} className="team-spinner" /> : confirmAction.kind === 'remove' ? <Trash2 size={15} /> : <X size={15} />}
                {busyAction === 'confirm' ? 'Applying…' : confirmAction.kind === 'remove' ? 'Remove member' : 'Cancel invitation'}
                {busyAction !== 'confirm' && <ArrowUpRight size={14} />}
              </button>
            </footer>
          </section>
        </div>
      )}
    </main>
  )
}

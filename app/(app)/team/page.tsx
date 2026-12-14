'use client'
import { useCallback, useEffect, useState } from 'react'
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

const ROLES = [
  { v: 'manager', help: 'Everything a reviewer can do, plus clients, templates, upload links, chasing, and the audit log.' },
  { v: 'reviewer', help: 'Reviews and approves documents, categorises, reconciles, imports statements, and uses the AI reader.' },
  { v: 'read_only', help: 'Can look at everything but change nothing.' },
]

export default function TeamPage() {
  const practice = usePractice()
  const [members, setMembers] = useState<Member[]>([])
  const [invites, setInvites] = useState<Invite[]>([])
  const [email, setEmail] = useState('')
  const [role, setRole] = useState('reviewer')
  const [link, setLink] = useState('')
  const [now, setNow] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  useEffect(() => {
    setNow(Date.now())
  }, [])

  const load = useCallback(async () => {
    if (!practice || !canManage(practice.role)) return
    const m = await supabase.rpc('list_team', { p_practice: practice.id })
    if (m.error) {
      setError(m.error.message)
      return
    }
    setMembers((m.data as Member[]) ?? [])
    if (isOwner(practice.role)) {
      const i = await supabase
        .from('practice_invites')
        .select('id, email, role, created_at, expires_at, accepted_at, revoked')
        .order('created_at', { ascending: false })
        .limit(50)
      if (i.error) setError(i.error.message)
      else setInvites((i.data as Invite[]) ?? [])
    }
  }, [practice])

  useEffect(() => {
    load()
  }, [load])

  async function invite() {
    if (!practice) return
    setError('')
    setMessage('')
    setLink('')
    setBusy(true)
    const { data, error } = await supabase.rpc('create_invite', {
      p_practice: practice.id,
      p_email: email,
      p_role: role,
    })
    setBusy(false)
    if (error || !data) {
      setError(error?.message ?? 'Could not create the invitation.')
      return
    }
    setLink(`${window.location.origin}/join#code=${data}`)
    setEmail('')
    load()
  }

  async function copy() {
    await navigator.clipboard.writeText(link)
    setMessage('Link copied.')
  }

  async function changeRole(m: Member, newRole: string) {
    if (!practice || newRole === m.role) return
    setError('')
    setMessage('')
    const { error } = await supabase.rpc('change_role', { p_practice: practice.id, p_user: m.uid, p_role: newRole })
    if (error) setError(error.message)
    else setMessage(`${m.email} is now ${ROLE_LABEL[newRole]}.`)
    load()
  }

  async function remove(m: Member) {
    if (!practice) return
    if (!confirm(`Remove ${m.email} from the practice? They lose access immediately.`)) return
    setError('')
    setMessage('')
    const { error } = await supabase.rpc('remove_member', { p_practice: practice.id, p_user: m.uid })
    if (error) setError(error.message)
    else setMessage(`${m.email} was removed.`)
    load()
  }

  async function cancelInvite(i: Invite) {
    if (!confirm(`Cancel the invitation for ${i.email}?`)) return
    setError('')
    setMessage('')
    const { error } = await supabase.rpc('revoke_invite', { p_invite: i.id })
    if (error) setError(error.message)
    else setMessage('Invitation cancelled.')
    load()
  }

  if (!practice) return <p className="p-10">Loading...</p>
  if (!canManage(practice.role)) {
    return <main className="max-w-3xl mx-auto p-8"><p className="text-gray-600">Only owners and managers can see the team.</p></main>
  }

  const owner = isOwner(practice.role)
  const inviteStatus = (i: Invite) =>
    i.accepted_at ? 'Accepted' : i.revoked ? 'Cancelled' : now && now > Date.parse(i.expires_at) ? 'Expired' : 'Pending'
  const input = 'border rounded-lg p-2 bg-white text-sm'

  return (
    <main className="max-w-4xl mx-auto p-8 space-y-6">
      <h1 className="text-xl font-semibold">Team</h1>
      {message && <p className="text-green-700 text-sm">{message}</p>}
      {error && <p className="text-red-600 text-sm">{error}</p>}

      {owner && (
        <div className="bg-white rounded-xl shadow p-6 space-y-4">
          <h2 className="font-semibold">Invite someone</h2>
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="text-xs text-gray-500 block mb-1">Their email address</label>
              <input className={input + ' w-72'} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" />
            </div>
            <div>
              <label className="text-xs text-gray-500 block mb-1">Role</label>
              <select className={input} value={role} onChange={(e) => setRole(e.target.value)}>
                {ROLES.map((r) => (
                  <option key={r.v} value={r.v}>{ROLE_LABEL[r.v]}</option>
                ))}
              </select>
            </div>
            <button onClick={invite} disabled={busy} className="bg-blue-600 text-white rounded-lg px-4 py-2 text-sm disabled:opacity-50">
              {busy ? 'Creating...' : 'Create invitation'}
            </button>
          </div>
          <p className="text-xs text-gray-500">{ROLES.find((r) => r.v === role)?.help}</p>

          {link && (
            <div className="bg-green-50 rounded-lg p-4 space-y-2 text-sm">
              <p className="font-medium text-green-900">Invitation created. This link is shown only once.</p>
              <p className="break-all font-mono text-xs">{link}</p>
              <div className="flex gap-4">
                <button onClick={copy} className="text-blue-600">Copy link</button>
                <button onClick={() => setLink('')} className="text-gray-600">Hide</button>
              </div>
              <p className="text-gray-600">
                Send it only to the person it is for, by a private channel. It works once, only for the email address you
                entered, and expires in 7 days.
              </p>
            </div>
          )}
        </div>
      )}

      <div className="bg-white rounded-xl shadow overflow-x-auto">
        <h2 className="font-semibold p-5 pb-2">People ({members.length})</h2>
        <table className="w-full text-sm">
          <thead className="text-left text-gray-500 border-b">
            <tr><th className="p-3">Email</th><th className="p-3">Role</th><th className="p-3">Joined</th><th className="p-3"></th></tr>
          </thead>
          <tbody>
            {members.map((m) => {
              const self = m.email.toLowerCase() === practice.email.toLowerCase()
              const locked = m.role === 'owner' || self || !owner
              return (
                <tr key={m.uid} className="border-b last:border-0">
                  <td className="p-3">
                    {m.email}
                    {self && <span className="ml-2 text-xs text-gray-400">you</span>}
                  </td>
                  <td className="p-3">
                    {locked ? (
                      ROLE_LABEL[m.role] ?? m.role
                    ) : (
                      <select className={input} value={m.role} onChange={(e) => changeRole(m, e.target.value)}>
                        {ROLES.map((r) => (
                          <option key={r.v} value={r.v}>{ROLE_LABEL[r.v]}</option>
                        ))}
                      </select>
                    )}
                  </td>
                  <td className="p-3">{m.joined_at.slice(0, 10)}</td>
                  <td className="p-3 text-right">
                    {!locked && <button onClick={() => remove(m)} className="text-red-600">Remove</button>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {owner && (
        <div className="bg-white rounded-xl shadow overflow-x-auto">
          <h2 className="font-semibold p-5 pb-2">Invitations</h2>
          <table className="w-full text-sm">
            <thead className="text-left text-gray-500 border-b">
              <tr><th className="p-3">Email</th><th className="p-3">Role</th><th className="p-3">Status</th><th className="p-3">Expires</th><th className="p-3"></th></tr>
            </thead>
            <tbody>
              {invites.length === 0 && (
                <tr><td colSpan={5} className="p-6 text-center text-gray-500">No invitations yet.</td></tr>
              )}
              {invites.map((i) => (
                <tr key={i.id} className="border-b last:border-0">
                  <td className="p-3">{i.email}</td>
                  <td className="p-3">{ROLE_LABEL[i.role] ?? i.role}</td>
                  <td className="p-3">{inviteStatus(i)}</td>
                  <td className="p-3">{i.expires_at.slice(0, 10)}</td>
                  <td className="p-3 text-right">
                    {inviteStatus(i) === 'Pending' && (
                      <button onClick={() => cancelInvite(i)} className="text-red-600">Cancel</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  )
}
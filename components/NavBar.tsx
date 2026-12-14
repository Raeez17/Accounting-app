'use client'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'
import { canManage, canWrite } from '@/lib/roles'

type Level = 'all' | 'write' | 'manage'

const LINKS: { href: string; label: string; level: Level }[] = [
  { href: '/dashboard', label: 'Dashboard', level: 'all' },
  { href: '/clients', label: 'Clients', level: 'all' },
  { href: '/periods', label: 'Checklists', level: 'all' },
  { href: '/review', label: 'Review', level: 'all' },
  { href: '/documents', label: 'Documents', level: 'all' },
  { href: '/bank', label: 'Bank', level: 'all' },
  { href: '/reconcile', label: 'Reconcile', level: 'all' },
  { href: '/categorise', label: 'Categorise', level: 'write' },
  { href: '/anomalies', label: 'Anomalies', level: 'all' },
  { href: '/report', label: 'Report', level: 'all' },
  { href: '/export', label: 'Export', level: 'all' },
  { href: '/chasing', label: 'Chasing', level: 'manage' },
  { href: '/templates', label: 'Templates', level: 'manage' },
  { href: '/categories', label: 'Categories', level: 'manage' },
  { href: '/links', label: 'Upload links', level: 'manage' },
  { href: '/accuracy', label: 'AI accuracy', level: 'write' },
  { href: '/team', label: 'Team', level: 'manage' },
  { href: '/security', label: 'Security', level: 'all' },
]

export default function NavBar() {
  const pathname = usePathname()
  const router = useRouter()
  const practice = usePractice()
  const role = practice?.role

  const visible = LINKS.filter(
    (l) => l.level === 'all' || (l.level === 'write' && canWrite(role)) || (l.level === 'manage' && canManage(role))
  )

  async function signOut() {
    await supabase.auth.signOut()
    router.replace('/login')
  }

  const groups = [
    { label: 'Overview', items: ['Dashboard', 'Clients', 'Checklists', 'Review'] },
    { label: 'Workflows', items: ['Documents', 'Bank', 'Reconcile', 'Categorise', 'Anomalies', 'Report', 'Export'] },
    { label: 'Practice', items: ['Chasing', 'Templates', 'Categories', 'Upload links', 'AI accuracy', 'Team', 'Security'] },
  ]

  return (
    <>
      <aside className="app-sidebar">
        <div className="brand">
          <div className="brand-mark">A</div>
          <div className="min-w-0">
            <p className="brand-name">{practice?.name || 'Practice'}</p>
            <p className="brand-caption">Accounting workspace</p>
          </div>
        </div>

        <nav className="sidebar-nav" aria-label="Main navigation">
          {groups.map((group) => {
            const items = visible.filter((link) => group.items.includes(link.label))
            if (!items.length) return null
            return (
              <div className="nav-group" key={group.label}>
                <p className="nav-group-label">{group.label}</p>
                {items.map((link) => {
                  const active = pathname === link.href || pathname.startsWith(link.href + '/')
                  return (
                    <Link
                      key={link.href}
                      href={link.href}
                      className={'nav-link' + (active ? ' active' : '')}
                    >
                      <span className="nav-dot" />
                      <span>{link.label}</span>
                    </Link>
                  )
                })}
              </div>
            )
          })}
        </nav>

        <div className="sidebar-footer">
          <div className="profile-avatar">{(practice?.name || 'P').slice(0, 1).toUpperCase()}</div>
          <div className="profile-copy">
            <p>{practice?.email || 'Signed in'}</p>
            <span>{role ? role.replace('_', ' ') : 'Account'}</span>
          </div>
          <button onClick={signOut} className="sign-out" aria-label="Sign out" title="Sign out">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <path d="M10 17l5-5-5-5M15 12H3M14 3h5a2 2 0 012 2v14a2 2 0 01-2 2h-5" />
            </svg>
          </button>
        </div>
      </aside>
      {role === 'read_only' && (
        <div className="bg-amber-50 text-amber-900 text-sm px-6 py-2">
          You have read-only access. You can look at everything, but changes are not saved.
        </div>
      )}
    </>
  )
}
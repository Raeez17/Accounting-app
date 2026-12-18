'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'
import { canManage, canWrite } from '@/lib/roles'
import {
  Activity,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  ClipboardCheck,
  FileText,
  Landmark,
  LayoutDashboard,
  Link2,
  ShieldCheck,
  Sparkles,
  Tag,
  Users,
  WalletCards,
  Database,
  Send,
  Download,
  PanelLeftClose,
  PanelLeftOpen,
  LogOut,
  UserRound,
  type LucideIcon,
} from 'lucide-react'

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

const ICONS: Record<string, LucideIcon> = {
  Dashboard: LayoutDashboard,
  Clients: Users,
  Checklists: ClipboardCheck,
  Review: CircleAlert,
  Documents: FileText,
  Bank: Landmark,
  Reconcile: WalletCards,
  Categorise: Tag,
  Anomalies: Activity,
  Report: Database,
  Export: Download,
  Chasing: Send,
  Templates: FileText,
  Categories: Tag,
  'Upload links': Link2,
  'AI accuracy': Sparkles,
  Team: Users,
  Security: ShieldCheck,
}

export default function NavBar() {
  const pathname = usePathname()
  const router = useRouter()
  const practice = usePractice()
  const role = practice?.role
  const [collapsed, setCollapsed] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)

  useEffect(() => {
    setCollapsed(window.localStorage.getItem('sidebar-collapsed') === 'true')
  }, [])

  function toggleSidebar() {
    setCollapsed((value) => {
      window.localStorage.setItem('sidebar-collapsed', String(!value))
      return !value
    })
  }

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
      <aside className={'app-sidebar' + (collapsed ? ' collapsed' : '')}>
        <div className="brand">
          <div className="brand-mark">A</div>
          <div className="brand-copy">
            <p className="brand-name">Accura</p>
            <p className="brand-caption">Accounting & financial intelligence</p>
          </div>
          <button className="sidebar-toggle" onClick={toggleSidebar} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
            {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          </button>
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
                  const Icon = ICONS[link.label] ?? FileText
                  return (
                    <Link
                      key={link.href}
                      href={link.href}
                      className={'nav-link' + (active ? ' active' : '')}
                      title={collapsed ? link.label : undefined}
                    >
                      <Icon className="nav-icon" size={17} strokeWidth={1.8} />
                      <span className="nav-label">{link.label}</span>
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
            <span>{role === 'owner' || role === 'manager' ? 'Owner' : role?.replace('_', ' ') || 'Account'}</span>
          </div>
          <button
            onClick={() => setProfileOpen((value) => !value)}
            className="profile-menu-button"
            aria-label="Open account menu"
            aria-expanded={profileOpen}
          >
            <ChevronDown size={15} />
          </button>
          {profileOpen && (
            <div className="profile-menu">
              <Link href="/team" onClick={() => setProfileOpen(false)}><UserRound size={15} /> Account</Link>
              <button onClick={signOut}><LogOut size={15} /> Sign out</button>
            </div>
          )}
        </div>
      </aside>
      <header className={'topbar' + (collapsed ? ' collapsed' : '')}>
        <div className="topbar-context">
          <span>Workspace</span>
          <ChevronRight size={14} />
          <strong>{pathname === '/dashboard' ? 'Dashboard' : visible.find((link) => pathname.startsWith(link.href))?.label ?? 'Page'}</strong>
        </div>
      </header>
      {role === 'read_only' && (
        <div className="bg-amber-50 text-amber-900 text-sm px-6 py-2">
          You have read-only access. You can look at everything, but changes are not saved.
        </div>
      )}
    </>
  )
}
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

  return (
    <>
      <nav className="bg-white border-b px-6 h-14 flex items-center justify-between gap-6">
        <div className="flex items-center gap-6 overflow-x-auto">
          <span className="font-semibold whitespace-nowrap">{practice?.name ?? ''}</span>
          <div className="flex gap-1">
            {visible.map((l) => {
              const active = pathname === l.href || pathname.startsWith(l.href + '/')
              return (
                <Link
                  key={l.href}
                  href={l.href}
                  className={
                    'px-3 py-1.5 rounded-lg text-sm whitespace-nowrap ' +
                    (active ? 'bg-blue-50 text-blue-700 font-medium' : 'text-gray-600 hover:bg-gray-100')
                  }
                >
                  {l.label}
                </Link>
              )
            })}
          </div>
        </div>
        <button onClick={signOut} className="text-sm text-blue-600 whitespace-nowrap">
          Sign out
        </button>
      </nav>
      {role === 'read_only' && (
        <div className="bg-amber-50 text-amber-900 text-sm px-6 py-2">
          You have read-only access. You can look at everything, but changes are not saved.
        </div>
      )}
    </>
  )
}
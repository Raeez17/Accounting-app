'use client'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'

const LINKS = [
  { href: '/dashboard', label: 'Dashboard' },
  { href: '/clients', label: 'Clients' },
  { href: '/periods', label: 'Checklists' },
  { href: '/review', label: 'Review' },
  { href: '/chasing', label: 'Chasing' },
  { href: '/documents', label: 'Documents' },
  { href: '/bank', label: 'Bank' },
  { href: '/reconcile', label: 'Reconcile' },
  { href: '/templates', label: 'Templates' },
  { href: '/links', label: 'Upload links' },
  { href: '/categorise', label: 'Categorise' },
  { href: '/categories', label: 'Categories' },
  { href: '/report', label: 'Report' },
  { href: '/anomalies', label: 'Anomalies' },
  { href: '/export', label: 'Export' },
  { href: '/accuracy', label: 'AI accuracy' },
  { href: '/security', label: 'Security' },
]

export default function NavBar() {
  const pathname = usePathname()
  const router = useRouter()
  const practice = usePractice()

  async function signOut() {
    await supabase.auth.signOut()
    router.replace('/login')
  }

  return (
    <nav className="bg-white border-b px-6 h-14 flex items-center justify-between gap-6">
      <div className="flex items-center gap-6 overflow-x-auto">
        <span className="font-semibold whitespace-nowrap">{practice?.name ?? ''}</span>
        {practice?.role === 'read_only' && (
          <span className="text-xs bg-gray-100 text-gray-600 rounded-full px-2 py-1 whitespace-nowrap">Read-only access</span>
        )}
        <div className="flex gap-1">
          {LINKS.map((l) => {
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
  )
}
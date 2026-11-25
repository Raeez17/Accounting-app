'use client'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'

export default function DashboardPage() {
  const router = useRouter()
  const [practiceName, setPracticeName] = useState('')
  const [role, setRole] = useState('')
  const [email, setEmail] = useState('')
  const [ready, setReady] = useState(false)

  useEffect(() => {
    async function load() {
      const { data: sessionData } = await supabase.auth.getSession()
      if (!sessionData.session) {
        router.replace('/login')
        return
      }
      setEmail(sessionData.session.user.email ?? '')

      const { data, error } = await supabase
        .from('practice_members')
        .select('role, practices(name)')
        .limit(1)

      if (error || !data || data.length === 0) {
        router.replace('/onboarding')
        return
      }
      const row: any = data[0]
      const p = Array.isArray(row.practices) ? row.practices[0] : row.practices
      setPracticeName(p?.name ?? '')
      setRole(row.role)
      setReady(true)
    }
    load()
  }, [router])

  async function signOut() {
    await supabase.auth.signOut()
    router.replace('/login')
  }

  if (!ready) return <p className="p-10">Loading...</p>

  return (
    <main className="min-h-screen bg-gray-50">
      <header className="bg-white border-b px-8 py-4 flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold">{practiceName}</h1>
          <p className="text-sm text-gray-500">
            {email} · {role}
          </p>
        </div>
        <button onClick={signOut} className="text-sm text-blue-600">
          Sign out
        </button>
      </header>
      <section className="p-8">
        <div className="bg-white rounded-xl shadow p-8 text-gray-600">
          Your dashboard is empty. Tomorrow we'll add clients.
        </div>
      </section>
    </main>
  )
}
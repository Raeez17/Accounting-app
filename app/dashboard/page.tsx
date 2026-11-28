'use client'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'

export default function DashboardPage() {
  const router = useRouter()
  const practice = usePractice()
  const [clientCount, setClientCount] = useState<number | null>(null)

  useEffect(() => {
    if (!practice) return
    supabase
      .from('clients')
      .select('id', { count: 'exact', head: true })
      .eq('active', true)
      .then(({ count }) => setClientCount(count ?? 0))
  }, [practice])

  async function signOut() {
    await supabase.auth.signOut()
    router.replace('/login')
  }

  if (!practice) return <p className="p-10">Loading...</p>

  return (
    <main className="min-h-screen bg-gray-50">
      <header className="bg-white border-b px-8 py-4 flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold">{practice.name}</h1>
          <p className="text-sm text-gray-500">
            {practice.email} · {practice.role}
          </p>
        </div>
        <button onClick={signOut} className="text-sm text-blue-600">
          Sign out
        </button>
      </header>
      <section className="p-8 grid gap-4 sm:grid-cols-3">
        <Link
          href="/clients"
          className="bg-white rounded-xl shadow p-6 hover:shadow-md transition"
        >
          <p className="text-sm text-gray-500">Active clients</p>
          <p className="text-3xl font-semibold mt-1">{clientCount ?? '...'}</p>
          <p className="text-sm text-blue-600 mt-3">Manage clients →</p>
        </Link>
        <Link
          href="/templates"
          className="bg-white rounded-xl shadow p-6 hover:shadow-md transition"
        >
          <p className="text-sm text-gray-500">Checklist templates</p>
          <p className="text-sm text-blue-600 mt-3">Edit templates →</p>
        </Link>
        <Link
          href="/periods"
          className="bg-white rounded-xl shadow p-6 hover:shadow-md transition"
        >
          <p className="text-sm text-gray-500">This month</p>
          <p className="text-sm text-blue-600 mt-3">View checklists →</p>
        </Link>
      </section>
    </main>
  )
}
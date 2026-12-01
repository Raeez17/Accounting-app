'use client'
import Link from 'next/link'
import { usePractice } from '@/lib/usePractice'
import ClientForm from '@/components/ClientForm'

export default function NewClientPage() {
  const practice = usePractice()
  if (!practice) return <p className="p-10">Loading...</p>

  return (
    <main className="max-w-2xl mx-auto p-8 space-y-4">
      <Link href="/clients" className="text-sm text-blue-600">← Clients</Link>
      <h1 className="text-xl font-semibold">Add client</h1>
      <div className="bg-white rounded-xl shadow p-6">
        <ClientForm practiceId={practice.id} />
      </div>
    </main>
  )
}
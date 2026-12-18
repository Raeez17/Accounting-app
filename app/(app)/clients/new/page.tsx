'use client'
import Link from 'next/link'
import { usePractice } from '@/lib/usePractice'
import ClientForm from '@/components/ClientForm'

export default function NewClientPage() {
  const practice = usePractice()
  if (!practice) return <p className="p-10">Loading...</p>

  return (
    <main className="client-form-page">
      <Link href="/clients" className="client-back-link">← Back to clients</Link>
      <div className="client-form-heading">
        <p className="clients-eyebrow">Client management</p>
        <h1>Add client</h1>
        <p>Create a client record and set their bookkeeping preferences.</p>
      </div>
      <div className="client-form-panel">
        <ClientForm practiceId={practice.id} />
      </div>
    </main>
  )
}
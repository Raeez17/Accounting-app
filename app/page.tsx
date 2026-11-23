'use client'
import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'

export default function Home() {
  const [msg, setMsg] = useState('Checking connection...')
  useEffect(() => {
    supabase.from('practices').select('id').then(({ error }) =>
      setMsg(error ? 'Error: ' + error.message : 'Connected to Supabase ✅'))
  }, [])
  return <main style={{ padding: 40 }}><h1>Accounting platform</h1><p>{msg}</p></main>
}
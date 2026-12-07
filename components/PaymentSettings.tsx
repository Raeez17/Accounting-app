'use client'
import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'

export default function PaymentSettings() {
  const practice = usePractice()
  const [include, setInclude] = useState(true)
  const [minPayment, setMinPayment] = useState('50')
  const [lookback, setLookback] = useState('90')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    if (!practice) return
    supabase
      .from('reminder_settings')
      .select('include_payments, min_payment, payment_lookback_days')
      .maybeSingle()
      .then(({ data }) => {
        if (!data) return
        setInclude(data.include_payments)
        setMinPayment(String(data.min_payment))
        setLookback(String(data.payment_lookback_days))
      })
  }, [practice])

  async function save() {
    if (!practice) return
    setError('')
    setMessage('')
    const min = Number(minPayment)
    const days = Math.round(Number(lookback))
    if (!Number.isFinite(min) || min < 0) {
      setError('The minimum amount must be zero or more.')
      return
    }
    if (!Number.isFinite(days) || days < 1 || days > 730) {
      setError('The look-back must be between 1 and 730 days.')
      return
    }
    const { error } = await supabase.from('reminder_settings').upsert(
      {
        practice_id: practice.id,
        include_payments: include,
        min_payment: min,
        payment_lookback_days: days,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'practice_id' }
    )
    if (error) setError(error.message)
    else setMessage('Saved.')
  }

  if (!practice) return null
  const input = 'border rounded-lg p-2 bg-white w-24'

  return (
    <div className="bg-white rounded-xl shadow p-6 space-y-3">
      <h2 className="font-semibold">Chase specific payments</h2>
      <p className="text-sm text-gray-500">
        Reminders can list payments from the client's bank account that have no slip or invoice, based on your last
        reconciliation run. Review the preview before turning on automatic sending.
      </p>
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={include} onChange={(e) => setInclude(e.target.checked)} />
          Include unmatched payments in reminders
        </label>
        <label className="flex items-center gap-2">
          Ignore payments under R
          <input className={input} inputMode="decimal" value={minPayment} onChange={(e) => setMinPayment(e.target.value)} />
        </label>
        <label className="flex items-center gap-2">
          Only look back
          <input className={input} inputMode="numeric" value={lookback} onChange={(e) => setLookback(e.target.value)} />
          days
        </label>
        <button onClick={save} className="bg-blue-600 text-white rounded-lg px-4 py-2">Save</button>
      </div>
      {message && <p className="text-green-700 text-sm">{message}</p>}
      {error && <p className="text-red-600 text-sm">{error}</p>}
    </div>
  )
}
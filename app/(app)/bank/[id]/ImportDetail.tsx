'use client'
import { useCallback, useEffect, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'

const money = (n: number | null) => (n === null || n === undefined ? '' : Number(n).toFixed(2))

export default function ImportDetail() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const practice = usePractice()
  const [imp, setImp] = useState<any>(null)
  const [txns, setTxns] = useState<any[]>([])
  const [error, setError] = useState('')
  const [label, setLabel] = useState('')
  const [labelMsg, setLabelMsg] = useState('')

  const load = useCallback(async () => {
    const i = await supabase
      .from('bank_imports')
      .select('*, clients(name)')
      .eq('id', id)
      .maybeSingle()
    if (i.error || !i.data) {
      setError(i.error?.message ?? 'Import not found.')
      return
    }
    setImp({ ...i.data, client: Array.isArray((i.data as any).clients) ? (i.data as any).clients[0] : (i.data as any).clients })
    setLabel((i.data as any).account_label ?? '')

    const t = await supabase
      .from('bank_transactions')
      .select('id, txn_date, description, amount, balance')
      .eq('import_id', id)
      .order('txn_date')
      .order('created_at')
      .limit(1000)
    setTxns(t.data ?? [])
  }, [id])

  useEffect(() => {
    if (practice) load()
  }, [practice, load])

  async function saveLabel() {
    setLabelMsg('')
    const { error } = await supabase
      .from('bank_imports')
      .update({ account_label: label.trim() || null })
      .eq('id', id)
    if (error) setError(error.message)
    else setLabelMsg('Saved.')
  }

  async function remove() {
    if (!practice) return
    if (!confirm('Delete this import and all its transactions? You can import it again afterwards.')) return
    const { data: u } = await supabase.auth.getUser()
    const { error } = await supabase.from('bank_imports').delete().eq('id', id)
    if (error) {
      setError(error.message)
      return
    }
    await supabase.from('audit_log').insert({
      practice_id: practice.id,
      user_id: u.user?.id ?? null,
      action: 'delete',
      entity: 'bank_import',
      entity_id: id,
    })
    router.push('/bank')
  }

  if (!practice) return <p className="p-10">Loading...</p>
  if (!imp) return <p className="p-10 text-red-600">{error || 'Loading...'}</p>

  return (
    <main className="max-w-5xl mx-auto p-8 space-y-4">
      <Link href="/bank" className="text-sm text-blue-600">← Bank statements</Link>
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">
          {imp.client?.name} · {imp.statement_start} to {imp.statement_end}
        </h1>
        <button onClick={remove} className="text-sm text-red-600">Delete import</button>
      </div>
      {error && <p className="text-red-600 text-sm">{error}</p>}

      <div className="bg-white rounded-xl shadow p-6 text-sm grid sm:grid-cols-4 gap-4">
        <div><span className="text-gray-500">Source</span><br /><span className="uppercase">{imp.source}</span></div>
        <div><span className="text-gray-500">Rows</span><br />{imp.row_count}</div>
        <div><span className="text-gray-500">Opening</span><br />{money(imp.opening_balance) || '-'}</div>
        <div><span className="text-gray-500">Closing</span><br />{money(imp.closing_balance) || '-'}</div>
        {imp.note && (
          <p className={'sm:col-span-4 rounded-lg p-3 ' + (imp.reconciles === false ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-900')}>
            {imp.note}
          </p>
        )}
        {imp.reconciles === true && <p className="sm:col-span-4 text-green-700">The statement adds up.</p>}
      </div>

      <div className="bg-white rounded-xl shadow p-6 flex flex-wrap items-end gap-3 text-sm">
        <div>
          <label className="text-xs text-gray-500 block mb-1">
            Account label (only needed if this client has more than one bank account)
          </label>
          <input
            className="border rounded-lg p-2 bg-white w-72"
            placeholder="e.g. Cheque 1234 or Savings"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
        </div>
        <button onClick={saveLabel} className="bg-blue-600 text-white rounded-lg px-4 py-2">Save</button>
        {labelMsg && <span className="text-green-700">{labelMsg}</span>}
      </div>

      <div className="bg-white rounded-xl shadow overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-gray-500 border-b">
            <tr><th className="p-3">Date</th><th className="p-3">Description</th><th className="p-3">Amount</th><th className="p-3">Balance</th></tr>
          </thead>
          <tbody>
            {txns.map((t) => (
              <tr key={t.id} className="border-b last:border-0">
                <td className="p-3 whitespace-nowrap">{t.txn_date}</td>
                <td className="p-3">{t.description}</td>
                <td className={'p-3 ' + (Number(t.amount) < 0 ? 'text-red-700' : 'text-green-700')}>{Number(t.amount).toFixed(2)}</td>
                <td className="p-3">{money(t.balance)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {txns.length >= 1000 && <p className="text-xs text-gray-400 p-3">Showing the first 1000 rows.</p>}
      </div>
    </main>
  )
}
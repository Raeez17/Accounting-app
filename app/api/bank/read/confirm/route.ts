import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { check, blocked } from '@/lib/rateLimit'
import { Txn, explain, orderChronological, summarise, withKeys } from '@/lib/bank'

type ConfirmBody = {
  documentId?: unknown
  bank_name?: unknown
  account_label?: unknown
  statement_start?: unknown
  statement_end?: unknown
  opening_balance?: unknown
  closing_balance?: unknown
  note?: unknown
  transactions?: unknown
}

const fail = (error: string, status = 400) =>
  NextResponse.json({ ok: false, error }, { status })

function isoDate(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const date = new Date(`${value}T00:00:00.000Z`)
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : value
}

function optionalAmount(value: unknown): number | null | undefined {
  if (value === null || value === undefined || value === '') return null
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  const rounded = Math.round(value * 100) / 100
  return Number.isFinite(rounded) ? rounded : undefined
}

export async function POST(req: Request) {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
  if (!token) return fail('Not signed in.', 401)

  const body = await req.json().catch(() => null) as ConfirmBody | null
  if (!body || typeof body.documentId !== 'string') return fail('Missing statement document.')
  if (!Array.isArray(body.transactions) || body.transactions.length === 0 || body.transactions.length > 20000) {
    return fail('The statement must contain between 1 and 20,000 transactions.')
  }

  const transactions: Txn[] = []
  for (let index = 0; index < body.transactions.length; index++) {
    const row = body.transactions[index] as Record<string, unknown> | null
    const date = isoDate(row?.txn_date)
    const amount = optionalAmount(row?.amount)
    const balance = optionalAmount(row?.balance)
    if (!row || !date || amount === null || amount === undefined || balance === undefined) {
      return fail(`Transaction ${index + 1} has an invalid date or amount. Correct it before importing.`)
    }
    transactions.push({
      txn_date: date,
      description: typeof row.description === 'string' ? row.description.trim().slice(0, 300) : '',
      amount,
      balance,
    })
  }

  const tokenClient = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false },
    }
  )
  const { data: userData, error: authError } = await tokenClient.auth.getUser()
  if (authError || !userData.user) return fail('Not signed in.', 401)

  const { data: document, error: documentError } = await tokenClient
    .from('documents')
    .select('id, practice_id, client_id, original_name, mime_type')
    .eq('id', body.documentId)
    .maybeSingle()
  if (documentError || !document) return fail('Statement document not found.', 404)
  if (!['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(document.mime_type ?? '')) {
    return fail('This document type cannot be imported as a bank statement.')
  }

  const { data: role } = await tokenClient.rpc('my_role', { p_practice: document.practice_id })
  if (!['owner', 'manager', 'reviewer'].includes(String(role))) {
    return fail('Your role does not allow bank statement imports.', 403)
  }

  const rateLimit = blocked(await check('bank-confirm:' + document.practice_id, 30, 3600))
  if (rateLimit) return rateLimit

  const { count: existingImport, error: existingError } = await supabaseAdmin
    .from('bank_imports')
    .select('id', { count: 'exact', head: true })
    .eq('document_id', document.id)
  if (existingError) return fail('Could not check whether this statement was already imported.', 500)
  if (existingError) return fail('Could not check whether this statement was already imported.', 500)
  if ((existingImport ?? 0) > 0) {
    return fail('This statement was already imported. Delete that import before importing it again.', 409)
  }

  const dailyLimit = Number(process.env.AI_DAILY_LIMIT || 200)
  const startOfDay = new Date()
  startOfDay.setUTCHours(0, 0, 0, 0)
  const { count: importedToday, error: dailyError } = await supabaseAdmin
    .from('bank_imports')
    .select('id', { count: 'exact', head: true })
    .eq('practice_id', document.practice_id)
    .eq('source', 'ai')
    .gte('created_at', startOfDay.toISOString())
  if (dailyError) return fail('Could not verify the daily AI import limit.', 500)
  if ((importedToday ?? 0) >= dailyLimit) {
    return fail('Daily AI reading limit reached. Try again tomorrow.', 429)
  }

  const ordered = orderChronological(transactions)
  const dates = ordered.map((transaction) => transaction.txn_date).sort()
  const start = body.statement_start === null || body.statement_start === undefined || body.statement_start === ''
    ? dates[0]
    : isoDate(body.statement_start)
  const end = body.statement_end === null || body.statement_end === undefined || body.statement_end === ''
    ? dates[dates.length - 1]
    : isoDate(body.statement_end)
  if (!start || !end || start > end) return fail('Enter a valid statement period before importing.')

  const opening = optionalAmount(body.opening_balance)
  const closing = optionalAmount(body.closing_balance)
  if (opening === undefined || closing === undefined) {
    return fail('Opening and closing balances must be valid numbers or left blank.')
  }
  const summary = summarise(ordered, opening, closing)
  const notes = [
    typeof body.note === 'string' ? body.note.trim().slice(0, 500) : '',
    explain(summary) ?? '',
  ].filter(Boolean)

  const importResult = await supabaseAdmin
    .from('bank_imports')
    .insert({
      practice_id: document.practice_id,
      client_id: document.client_id,
      document_id: document.id,
      source: 'ai',
      file_name: document.original_name,
      bank_name: typeof body.bank_name === 'string' ? body.bank_name.trim().slice(0, 100) || null : null,
      account_label: typeof body.account_label === 'string' ? body.account_label.trim().slice(0, 100) || null : null,
      statement_start: start,
      statement_end: end,
      opening_balance: summary.opening,
      closing_balance: summary.closing,
      row_count: 0,
      reconciles: summary.reconciles,
      note: notes.length ? notes.join(' ') : null,
      created_by: userData.user.id,
    })
    .select('id')
    .single()
  if (importResult.error || !importResult.data) {
    return fail('Could not save the import: ' + (importResult.error?.message ?? 'Unknown database error.'), 500)
  }

  const keyed = withKeys(ordered)
  let inserted = 0
  for (let index = 0; index < keyed.length; index += 500) {
    const batch = keyed.slice(index, index + 500).map((transaction) => ({
      practice_id: document.practice_id,
      client_id: document.client_id,
      import_id: importResult.data.id,
      ...transaction,
    }))
    const result = await supabaseAdmin
      .from('bank_transactions')
      .upsert(batch, { onConflict: 'client_id,dedupe_key', ignoreDuplicates: true })
      .select('id')
    if (result.error) {
      const cleanup = await supabaseAdmin.from('bank_imports').delete().eq('id', importResult.data.id)
      if (cleanup.error) console.error('bank import cleanup failed:', cleanup.error.message)
      return fail('Could not save the transactions: ' + result.error.message, 500)
    }
    inserted += result.data?.length ?? 0
  }

  if (inserted === 0) {
    const cleanup = await supabaseAdmin.from('bank_imports').delete().eq('id', importResult.data.id)
    if (cleanup.error) console.error('bank import cleanup failed:', cleanup.error.message)
    return fail('Every transaction was already imported for this client.', 409)
  }

  const updateResult = await supabaseAdmin
    .from('bank_imports')
    .update({ row_count: inserted })
    .eq('id', importResult.data.id)
    .select('id')
    .single()
  if (updateResult.error || !updateResult.data) {
    const cleanup = await supabaseAdmin.from('bank_imports').delete().eq('id', importResult.data.id)
    if (cleanup.error) console.error('bank import cleanup failed:', cleanup.error.message)
    return fail('Transactions were saved, but the import summary could not be updated: ' + (updateResult.error?.message ?? 'No import row was returned.'), 500)
  }

  return NextResponse.json({
    ok: true,
    importId: importResult.data.id,
    rows: inserted,
    duplicates: keyed.length - inserted,
    reconciles: summary.reconciles,
    note: notes.length ? notes.join(' ') : null,
  })
}

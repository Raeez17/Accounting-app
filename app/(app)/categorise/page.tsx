'use client'

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  BookOpenCheck,
  Check,
  CheckCheck,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  Clock3,
  Filter,
  LoaderCircle,
  Plus,
  RefreshCw,
  Search,
  Tag,
  X,
} from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'
import { canWrite } from '@/lib/roles'
import { Dir, Kind, Rule, norm, suggest } from '@/lib/categorise'
import { payeeKey } from '@/lib/anomaly'

type Client = { id: string; name: string }
type Category = { id: string; name: string; kind: Kind; active: boolean }
type Transaction = {
  id: string
  txn_date: string
  description: string
  amount: number
  statementReconciles: boolean | null
}
type Assignment = { category_id: string; source: string; rule_id: string | null }
type TransactionRow = {
  id: string
  txn_date: string
  description: string | null
  amount: number | string
  bank_imports: { reconciles: boolean | null } | { reconciles: boolean | null }[] | null
}
type AssignmentRow = { transaction_id: string; category_id: string; source: string; rule_id: string | null }
type PageResult<T> = { data: T[] | null; error: { message: string } | null }
type BulkFailure = { id: string; description: string; error: string }
type BulkResult = { succeeded: Transaction[]; failures: BulkFailure[]; auditError: string }
type RuleDraft = { transaction: Transaction; pattern: string; direction: Dir; categoryId: string }
type FilterStatus = 'all' | 'needs' | 'suggested' | 'categorised'
type BulkMode = 'suggestions' | 'category'

const KIND_LABEL: Record<Kind, string> = {
  income: 'Income',
  expense: 'Expenses',
  other: 'Not income or expense',
}
const DIRECTION_LABEL: Record<Dir, string> = {
  any: 'Money in or out',
  in: 'Money in only',
  out: 'Money out only',
}
const currency = new Intl.NumberFormat('en-ZA', { style: 'currency', currency: 'ZAR' })
const one = <T,>(value: T | T[] | null | undefined): T | null =>
  Array.isArray(value) ? value[0] ?? null : value ?? null

async function fetchAll<T>(make: (from: number, to: number) => PromiseLike<PageResult<T>>): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await make(from, from + 999)
    if (error) throw new Error(error.message)
    rows.push(...(data ?? []))
    if (!data || data.length < 1000) return rows
  }
}

function monthRange(month: string): [string, string] {
  const [year, value] = month.split('-').map(Number)
  const lastDay = new Date(Date.UTC(year, value, 0)).getUTCDate()
  return [`${month}-01`, `${month}-${String(lastDay).padStart(2, '0')}`]
}

function dateLabel(value: string) {
  return new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString('en-ZA', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

function CategoryPicker({
  categories,
  value,
  search,
  onSearch,
  onChange,
  label,
}: {
  categories: Category[]
  value: string
  search: string
  onSearch: (value: string) => void
  onChange: (value: string) => void
  label: string
}) {
  const query = norm(search)
  const options = categories.filter(
    (category) =>
      (category.active || category.id === value) &&
      (category.id === value || !query || norm(category.name).includes(query))
  )

  return (
    <div className="categorise-category-picker">
      <label className="categorise-field-label" htmlFor={`${label}-search`}>Search categories</label>
      <div className="categorise-search-field">
        <Search size={15} aria-hidden="true" />
        <input
          id={`${label}-search`}
          value={search}
          onChange={(event) => onSearch(event.target.value)}
          placeholder="Type a category name"
          autoComplete="off"
        />
      </div>
      <label className="categorise-field-label" htmlFor={`${label}-select`}>Category</label>
      <select
        id={`${label}-select`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">Choose a category</option>
        {(['income', 'expense', 'other'] as Kind[]).map((kind) => {
          const group = options.filter((category) => category.kind === kind)
          if (group.length === 0) return null
          return (
            <optgroup key={kind} label={KIND_LABEL[kind]}>
              {group.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}{category.active ? '' : ' (archived)'}
                </option>
              ))}
            </optgroup>
          )
        })}
      </select>
      {query && options.length === 0 && <small>No active categories match that search.</small>}
    </div>
  )
}

export default function CategorisePage() {
  const practice = usePractice()
  const canEdit = canWrite(practice?.role)
  const [clients, setClients] = useState<Client[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [rules, setRules] = useState<Rule[]>([])
  const [setupLoading, setSetupLoading] = useState(true)
  const [setupError, setSetupError] = useState('')
  const [clientId, setClientId] = useState('')
  const [month, setMonth] = useState('')
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [assignments, setAssignments] = useState<Record<string, Assignment>>({})
  const [dataLoading, setDataLoading] = useState(false)
  const [loadedKey, setLoadedKey] = useState('')
  const [dataError, setDataError] = useState('')
  const [retry, setRetry] = useState(0)
  const [search, setSearch] = useState('')
  const [direction, setDirection] = useState<'all' | 'in' | 'out'>('all')
  const [statusFilter, setStatusFilter] = useState<FilterStatus>('all')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [draftCategories, setDraftCategories] = useState<Record<string, string>>({})
  const [categorySearch, setCategorySearch] = useState<Record<string, string>>({})
  const [savingId, setSavingId] = useState<string | null>(null)
  const [bulkMode, setBulkMode] = useState<BulkMode | null>(null)
  const [bulkCategory, setBulkCategory] = useState('')
  const [bulkCategorySearch, setBulkCategorySearch] = useState('')
  const [bulkBusy, setBulkBusy] = useState(false)
  const [bulkProgress, setBulkProgress] = useState(0)
  const [bulkResult, setBulkResult] = useState<BulkResult | null>(null)
  const [ruleDraft, setRuleDraft] = useState<RuleDraft | null>(null)
  const [ruleBusy, setRuleBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [warning, setWarning] = useState('')

  const queryKey = `${clientId}|${month}`
  const activeCategories = useMemo(() => categories.filter((category) => category.active), [categories])

  useEffect(() => {
    if (!practice) return
    let active = true
    const timer = window.setTimeout(() => {
      void (async () => {
        setSetupLoading(true)
        setSetupError('')
        const [clientResult, categoryResult, ruleResult] = await Promise.all([
          supabase.from('clients').select('id, name').eq('active', true).order('name'),
          supabase.from('categories').select('id, name, kind, active').order('name'),
          supabase
            .from('category_rules')
            .select('id, pattern, direction, category_id')
            .eq('active', true)
            .order('created_at'),
        ])
        if (!active) return
        const issues: string[] = []
        if (clientResult.error) issues.push(`Clients could not be loaded: ${clientResult.error.message}`)
        else setClients((clientResult.data as Client[]) ?? [])
        if (categoryResult.error) issues.push(`Categories could not be loaded: ${categoryResult.error.message}`)
        else setCategories((categoryResult.data as Category[]) ?? [])
        if (ruleResult.error) issues.push(`Category rules could not be loaded: ${ruleResult.error.message}`)
        else setRules((ruleResult.data as Rule[]) ?? [])
        setSetupError(issues.join(' '))
        setSetupLoading(false)
      })().catch((loadError: unknown) => {
        if (!active) return
        setSetupError(loadError instanceof Error ? loadError.message : 'Workspace setup could not be loaded.')
        setSetupLoading(false)
      })
    }, 0)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [practice, retry])

  const reloadTransactions = useCallback(async (active: () => boolean) => {
    if (!clientId) {
      if (active()) {
        setTransactions([])
        setAssignments({})
        setLoadedKey(queryKey)
        setDataLoading(false)
      }
      return
    }
    const transactionsPromise = fetchAll<TransactionRow>((from, to) => {
      let query = supabase
        .from('bank_transactions')
        .select('id, txn_date, description, amount, bank_imports(reconciles)')
        .eq('client_id', clientId)
        .neq('amount', 0)
      if (month) {
        const [fromDate, toDate] = monthRange(month)
        query = query.gte('txn_date', fromDate).lte('txn_date', toDate)
      }
      return query.order('txn_date', { ascending: false }).order('id').range(from, to)
    })
    const assignmentsPromise = fetchAll<AssignmentRow>((from, to) =>
      supabase
        .from('txn_categories')
        .select('transaction_id, category_id, source, rule_id')
        .eq('client_id', clientId)
        .order('transaction_id')
        .range(from, to)
    )
    const [transactionRows, assignmentRows] = await Promise.all([transactionsPromise, assignmentsPromise])
    if (!active()) return
    const nextTransactions: Transaction[] = transactionRows.map((row) => ({
      id: row.id,
      txn_date: row.txn_date,
      description: row.description ?? '',
      amount: Number(row.amount),
      statementReconciles: one(row.bank_imports)?.reconciles ?? null,
    }))
    const nextAssignments: Record<string, Assignment> = {}
    for (const row of assignmentRows) {
      nextAssignments[row.transaction_id] = {
        category_id: row.category_id,
        source: row.source,
        rule_id: row.rule_id,
      }
    }
    setTransactions(nextTransactions)
    setAssignments(nextAssignments)
    setLoadedKey(queryKey)
    setDataError('')
    setDataLoading(false)
  }, [clientId, month, queryKey])

  useEffect(() => {
    let active = true
    const timer = window.setTimeout(() => {
      setDataLoading(true)
      setDataError('')
      setSelectedIds(new Set())
      setExpandedId(null)
      void reloadTransactions(() => active).catch((loadError: unknown) => {
        if (!active) return
        setTransactions([])
        setAssignments({})
        setLoadedKey(queryKey)
        setDataError(loadError instanceof Error ? loadError.message : 'Transactions could not be loaded.')
        setDataLoading(false)
      })
    }, 0)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [reloadTransactions, queryKey, retry])

  const dataReady = !clientId || loadedKey === queryKey
  const isLoading = dataLoading || (Boolean(clientId) && !dataReady)
  const currentTransactions = useMemo(
    () => dataReady ? transactions : [],
    [dataReady, transactions]
  )
  const currentAssignments = useMemo(
    () => dataReady ? assignments : {},
    [dataReady, assignments]
  )
  const categoryName = useMemo(
    () => new Map(categories.map((category) => [category.id, category.name])),
    [categories]
  )
  const activeCategoryIds = useMemo(
    () => new Set(activeCategories.map((category) => category.id)),
    [activeCategories]
  )
  const suggestions = useMemo(() => {
    const result: Record<string, Rule> = {}
    for (const transaction of currentTransactions) {
      if (currentAssignments[transaction.id]) continue
      const rule = suggest(transaction.description, transaction.amount, rules, activeCategoryIds)
      if (rule) result[transaction.id] = rule
    }
    return result
  }, [currentTransactions, currentAssignments, rules, activeCategoryIds])

  const totalCount = currentTransactions.length
  const categorisedCount = currentTransactions.filter((transaction) => currentAssignments[transaction.id]).length
  const awaitingCount = totalCount - categorisedCount
  const suggestedCount = Object.keys(suggestions).length
  const normalizedSearch = norm(search)
  const visibleTransactions = currentTransactions.filter((transaction) => {
    const assignment = currentAssignments[transaction.id]
    const suggestion = suggestions[transaction.id]
    if (direction === 'in' && transaction.amount <= 0) return false
    if (direction === 'out' && transaction.amount >= 0) return false
    if (normalizedSearch && !norm(transaction.description).includes(normalizedSearch)) return false
    if (statusFilter === 'needs' && assignment) return false
    if (statusFilter === 'suggested' && (!suggestion || assignment)) return false
    if (statusFilter === 'categorised' && !assignment) return false
    if (
      categoryFilter &&
      assignment?.category_id !== categoryFilter &&
      suggestion?.category_id !== categoryFilter
    ) return false
    return true
  })
  const selectedTransactions = currentTransactions.filter((transaction) => selectedIds.has(transaction.id))
  const bulkEligible = selectedTransactions.filter((transaction) => {
    if (currentAssignments[transaction.id]) return false
    return bulkMode === 'suggestions' ? Boolean(suggestions[transaction.id]) : true
  })
  const bulkSkipped = selectedTransactions.length - bulkEligible.length
  const allVisibleSelected =
    visibleTransactions.length > 0 && visibleTransactions.every((transaction) => selectedIds.has(transaction.id))

  const hasFilters = Boolean(
    month || direction !== 'all' || statusFilter !== 'all' || categoryFilter || search.trim()
  )

  function changeClient(value: string) {
    setClientId(value)
    setSelectedIds(new Set())
    setExpandedId(null)
    setNotice('')
    setError('')
  }

  function clearFilters() {
    setMonth('')
    setDirection('all')
    setStatusFilter('all')
    setCategoryFilter('')
    setSearch('')
    setSelectedIds(new Set())
  }

  function toggleSelection(id: string) {
    setSelectedIds((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function toggleVisibleSelection() {
    setSelectedIds((previous) => {
      const next = new Set(previous)
      if (allVisibleSelected) visibleTransactions.forEach((transaction) => next.delete(transaction.id))
      else visibleTransactions.forEach((transaction) => next.add(transaction.id))
      return next
    })
  }

  function openTransaction(transaction: Transaction) {
    setExpandedId((current) => current === transaction.id ? null : transaction.id)
    setDraftCategories((current) => ({
      ...current,
      [transaction.id]: current[transaction.id] ?? currentAssignments[transaction.id]?.category_id ?? '',
    }))
    setCategorySearch((current) => ({ ...current, [transaction.id]: '' }))
  }

  async function writeAudit(
    action: string,
    entityId: string | null,
    details: object,
    entity = 'bank_transaction'
  ): Promise<string> {
    if (!practice) return 'Practice context is unavailable.'
    try {
      const { data: userData, error: userError } = await supabase.auth.getUser()
      if (userError) return userError.message
      const { error: auditError } = await supabase.from('audit_log').insert({
        practice_id: practice.id,
        user_id: userData.user?.id ?? null,
        action,
        entity,
        entity_id: entityId,
        details,
      })
      return auditError?.message ?? ''
    } catch (auditError) {
      return auditError instanceof Error ? auditError.message : 'Unknown audit error.'
    }
  }

  async function saveAssignment(
    transaction: Transaction,
    categoryId: string,
    source: 'manual' | 'rule',
    ruleId: string | null
  ) {
    if (!practice || !canEdit) return
    const category = categories.find((item) => item.id === categoryId)
    if (!category || !category.active) {
      setError('Choose an active category before saving.')
      return
    }
    const existing = currentAssignments[transaction.id]
    if (existing?.category_id === categoryId) {
      setNotice('This transaction already has that category.')
      return
    }
    setSavingId(transaction.id)
    setError('')
    setWarning('')
    setNotice('')
    try {
      const { data: userData, error: userError } = await supabase.auth.getUser()
      if (userError) throw new Error(userError.message)
      const fields = {
        category_id: categoryId,
        source,
        rule_id: ruleId,
        decided_by: userData.user?.id ?? null,
      }
      if (existing) {
        const { data, error: updateError } = await supabase
          .from('txn_categories')
          .update(fields)
          .eq('transaction_id', transaction.id)
          .eq('client_id', clientId)
          .eq('category_id', existing.category_id)
          .select('transaction_id')
          .maybeSingle()
        if (updateError) throw new Error(updateError.message)
        if (!data) throw new Error('This category was changed elsewhere. Refresh the transaction and try again.')
      } else {
        const { error: insertError } = await supabase.from('txn_categories').insert({
          transaction_id: transaction.id,
          practice_id: practice.id,
          client_id: clientId,
          ...fields,
        })
        if (insertError) {
          if (insertError.code === '23505') {
            throw new Error('This transaction was categorised elsewhere. Refresh the transaction before editing it.')
          }
          throw new Error(insertError.message)
        }
      }
      setAssignments((current) => ({
        ...current,
        [transaction.id]: { category_id: categoryId, source, rule_id: ruleId },
      }))
      setDraftCategories((current) => ({ ...current, [transaction.id]: categoryId }))
      const auditError = await writeAudit('categorise', transaction.id, {
        category_id: categoryId,
        source,
        previous_category_id: existing?.category_id ?? null,
      })
      setNotice('Category saved and reflected in reports.')
      if (auditError) setWarning(`The category was saved, but its audit entry could not be recorded: ${auditError}`)
      if (!existing) setStatusFilter((current) => current === 'needs' || current === 'suggested' ? 'all' : current)
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'The category could not be saved.')
      setRetry((value) => value + 1)
    } finally {
      setSavingId(null)
    }
  }

  async function clearAssignment(transaction: Transaction) {
    if (!canEdit) return
    const existing = currentAssignments[transaction.id]
    if (!existing || !window.confirm(`Remove the category from "${transaction.description || 'this transaction'}"?`)) return
    setSavingId(transaction.id)
    setError('')
    setNotice('')
    setWarning('')
    try {
      const { data, error: deleteError } = await supabase
        .from('txn_categories')
        .delete()
        .eq('transaction_id', transaction.id)
        .eq('client_id', clientId)
        .eq('category_id', existing.category_id)
        .select('transaction_id')
        .maybeSingle()
      if (deleteError) throw new Error(deleteError.message)
      if (!data) throw new Error('This category was changed elsewhere. Refresh the transaction and try again.')
      setAssignments((current) => {
        const next = { ...current }
        delete next[transaction.id]
        return next
      })
      setDraftCategories((current) => ({ ...current, [transaction.id]: '' }))
      const auditError = await writeAudit('uncategorise', transaction.id, {
        previous_category_id: existing.category_id,
      })
      setNotice('Category removed. The transaction is now available to categorise again.')
      if (auditError) setWarning(`The category was removed, but its audit entry could not be recorded: ${auditError}`)
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : 'The category could not be removed.')
      setRetry((value) => value + 1)
    } finally {
      setSavingId(null)
    }
  }

  function openBulk(mode: BulkMode) {
    setBulkMode(mode)
    setBulkResult(null)
    setBulkProgress(0)
    setBulkCategory(activeCategories[0]?.id ?? '')
    setBulkCategorySearch('')
  }

  function closeBulk() {
    if (bulkBusy) return
    setBulkMode(null)
    setBulkResult(null)
  }

  async function applyBulk() {
    if (!practice || !canEdit || !bulkMode || bulkEligible.length === 0 || bulkBusy) return
    if (bulkMode === 'category' && !activeCategories.some((category) => category.id === bulkCategory)) {
      setError('Choose an active category for this bulk action.')
      return
    }
    setBulkBusy(true)
    setBulkProgress(0)
    setBulkResult(null)
    setError('')
    setNotice('')
    setWarning('')
    let userId: string | null
    try {
      const { data: userData, error: userError } = await supabase.auth.getUser()
      if (userError) throw new Error(userError.message)
      userId = userData.user?.id ?? null
    } catch (authError) {
      setBulkBusy(false)
      const authMessage = authError instanceof Error ? authError.message : 'Could not identify the signed-in user.'
      setBulkResult({
        succeeded: [],
        failures: bulkEligible.map((transaction) => ({
          id: transaction.id,
          description: transaction.description,
          error: authMessage,
        })),
        auditError: '',
      })
      return
    }
    const results: { transaction: Transaction; assignment: Assignment | null; error: string }[] = []
    for (let start = 0; start < bulkEligible.length; start += 8) {
      const batch = bulkEligible.slice(start, start + 8)
      const batchResults = await Promise.all(batch.map(async (transaction) => {
        const rule = bulkMode === 'suggestions' ? suggestions[transaction.id] : null
        const categoryId = bulkMode === 'suggestions' ? rule?.category_id : bulkCategory
        if (!categoryId || !activeCategoryIds.has(categoryId)) {
          return { transaction, assignment: null, error: 'The suggestion is no longer valid.' }
        }
        const source = bulkMode === 'suggestions' ? 'rule' : 'manual'
        try {
          const { error: insertError } = await supabase.from('txn_categories').insert({
            transaction_id: transaction.id,
            practice_id: practice.id,
            client_id: clientId,
            category_id: categoryId,
            source,
            rule_id: rule?.id ?? null,
            decided_by: userId,
          })
          if (insertError) {
            const message = insertError.code === '23505'
              ? 'Already categorised elsewhere; left unchanged.'
              : insertError.message
            return { transaction, assignment: null, error: message }
          }
          return {
            transaction,
            assignment: { category_id: categoryId, source, rule_id: rule?.id ?? null } as Assignment,
            error: '',
          }
        } catch (insertError) {
          return {
            transaction,
            assignment: null,
            error: insertError instanceof Error ? insertError.message : 'The database request failed.',
          }
        }
      }))
      results.push(...batchResults)
      setBulkProgress(Math.min(start + batch.length, bulkEligible.length))
    }
    const succeeded = results.filter(
      (result): result is { transaction: Transaction; assignment: Assignment; error: string } =>
        result.assignment !== null
    )
    const failures: BulkFailure[] = results
      .filter((result) => !result.assignment)
      .map((result) => ({
        id: result.transaction.id,
        description: result.transaction.description,
        error: result.error,
      }))
    if (succeeded.length > 0) {
      setAssignments((current) => {
        const next = { ...current }
        for (const result of succeeded) {
          if (result.assignment) next[result.transaction.id] = result.assignment
        }
        return next
      })
      setSelectedIds(new Set(failures.map((failure) => failure.id)))
    }
    const auditError = succeeded.length
      ? await writeAudit('categorise_bulk', null, {
          client_id: clientId,
          count: succeeded.length,
          failed_count: failures.length,
          category_id: bulkMode === 'category' ? bulkCategory : null,
          source: bulkMode === 'suggestions' ? 'rule' : 'manual',
        })
      : ''
    setBulkResult({
      succeeded: succeeded.map((result) => result.transaction),
      failures,
      auditError,
    })
    if (failures.length > 0) {
      setError(`${failures.length} transaction${failures.length === 1 ? '' : 's'} could not be updated. Successful changes are shown below.`)
    } else if (succeeded.length > 0) {
      setNotice(`Categorised ${succeeded.length} transaction${succeeded.length === 1 ? '' : 's'}.`)
    }
    if (auditError) setWarning(`Changes were saved, but the bulk audit entry could not be recorded: ${auditError}`)
    setBulkBusy(false)
  }

  function openRule(transaction: Transaction) {
    const assigned = currentAssignments[transaction.id]
    const suggestion = suggestions[transaction.id]
    setRuleDraft({
      transaction,
      pattern: payeeKey(transaction.description) || norm(transaction.description).slice(0, 30),
      direction: transaction.amount < 0 ? 'out' : 'in',
      categoryId: assigned?.category_id ?? draftCategories[transaction.id] ?? suggestion?.category_id ?? '',
    })
    setCategorySearch((current) => ({ ...current, rule: '' }))
  }

  const matchingRule = ruleDraft
    ? rules.find((rule) => norm(rule.pattern) === norm(ruleDraft.pattern) && rule.direction === ruleDraft.direction)
    : undefined

  async function saveRule() {
    if (!practice || !canEdit || !ruleDraft || ruleBusy) return
    const pattern = norm(ruleDraft.pattern)
    if (pattern.length < 3 || pattern.length > 60) {
      setError('Rule text must be between 3 and 60 letters or numbers.')
      return
    }
    if (!activeCategoryIds.has(ruleDraft.categoryId)) {
      setError('Choose an active category for the rule.')
      return
    }
    if (matchingRule) {
      setError(
        matchingRule.category_id === ruleDraft.categoryId
          ? 'A rule with this text and direction already exists.'
          : `A rule with this text and direction already suggests ${categoryName.get(matchingRule.category_id) ?? 'another category'}.`
      )
      return
    }
    setRuleBusy(true)
    setError('')
    setNotice('')
    try {
      const { data, error: insertError } = await supabase
        .from('category_rules')
        .insert({
          practice_id: practice.id,
          category_id: ruleDraft.categoryId,
          pattern,
          direction: ruleDraft.direction,
        })
        .select('id, pattern, direction, category_id')
        .single()
      if (insertError) {
        setError(
          insertError.code === '23505'
            ? 'A matching rule already exists. No duplicate was created.'
            : insertError.message
        )
        return
      }
      const createdRule = data as Rule
      setRules((current) => [...current, createdRule])
      const auditError = await writeAudit('category_rule_create', createdRule.id, {
        category_id: createdRule.category_id,
        pattern: createdRule.pattern,
        direction: createdRule.direction,
      }, 'category_rule')
      setRuleDraft(null)
      setNotice('Rule saved. It will suggest a category for matching uncategorised transactions; it will not categorise them automatically.')
      if (auditError) setWarning(`The rule was saved, but its audit entry could not be recorded: ${auditError}`)
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'The rule could not be saved.')
    } finally {
      setRuleBusy(false)
    }
  }

  if (!practice) {
    return <main className="categorise-loading"><LoaderCircle size={18} />Loading your workspace…</main>
  }

  if (!canEdit) {
    return (
      <main className="categorise-page">
        <header className="categorise-page-header">
          <div className="categorise-title">
            <span className="categorise-title-icon"><Tag size={22} /></span>
            <div>
              <p className="categorise-eyebrow">BOOKKEEPING WORKSPACE</p>
              <h1>Categorise</h1>
              <p>Review and assign bookkeeping categories to your client&apos;s bank transactions.</p>
            </div>
          </div>
        </header>
        <section className="categorise-empty-state">
          <span><CircleAlert size={22} /></span>
          <h2>Write access required</h2>
          <p>Your role can view reports, but only a practice owner, manager, or reviewer can categorise transactions.</p>
        </section>
      </main>
    )
  }

  return (
    <main className="categorise-page">
      <header className="categorise-page-header">
        <div className="categorise-title">
          <span className="categorise-title-icon"><Tag size={22} /></span>
          <div>
            <p className="categorise-eyebrow">BOOKKEEPING WORKSPACE</p>
            <h1>Categorise</h1>
            <p>Review and assign bookkeeping categories to your client&apos;s bank transactions.</p>
          </div>
        </div>
        <div className="categorise-period-controls">
          <label className="categorise-field">
            <span>Client</span>
            <select
              value={clientId}
              onChange={(event) => changeClient(event.target.value)}
              disabled={setupLoading}
            >
              <option value="">{setupLoading ? 'Loading clients…' : 'Choose a client'}</option>
              {clients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}
            </select>
          </label>
          <label className="categorise-field">
            <span>Month</span>
            <input
              type="month"
              value={month}
              onChange={(event) => setMonth(event.target.value)}
              disabled={!clientId}
              aria-label="Filter by transaction month"
            />
          </label>
        </div>
      </header>

      {setupError && (
        <div className="categorise-alert error" role="alert">
          <CircleAlert size={17} /><span>{setupError}</span>
          <button type="button" onClick={() => setRetry((value) => value + 1)} aria-label="Retry loading workspace data">
            <RefreshCw size={15} />
          </button>
        </div>
      )}
      {dataError && (
        <div className="categorise-alert error" role="alert">
          <CircleAlert size={17} /><span>{dataError}</span>
          <button type="button" onClick={() => setRetry((value) => value + 1)} aria-label="Retry loading transactions">
            <RefreshCw size={15} />
          </button>
        </div>
      )}
      {error && <div className="categorise-alert error" role="alert"><CircleAlert size={17} /><span>{error}</span></div>}
      {notice && <div className="categorise-alert success" role="status"><CircleCheck size={17} /><span>{notice}</span></div>}
      {warning && <div className="categorise-alert warning" role="status"><CircleAlert size={17} /><span>{warning}</span></div>}

      {!clientId ? (
        <section className="categorise-empty-state">
          <span><BookOpenCheck size={22} /></span>
          <h2>Choose a client to get started</h2>
          <p>Select a client to load its imported bank transactions and category suggestions.</p>
          {!setupLoading && clients.length === 0 && (
            <p className="categorise-empty-help">There are no active clients available in this practice.</p>
          )}
        </section>
      ) : (
        <>
          <section className="categorise-summary-grid" aria-label="Transaction summary">
            <article className="categorise-summary-card">
              <span className="categorise-summary-icon"><BookOpenCheck size={17} /></span>
              <div><p>Total transactions</p><strong>{isLoading ? '—' : totalCount.toLocaleString()}</strong></div>
            </article>
            <article className="categorise-summary-card">
              <span className="categorise-summary-icon pending"><Clock3 size={17} /></span>
              <div><p>Awaiting categorisation</p><strong>{isLoading ? '—' : awaitingCount.toLocaleString()}</strong></div>
            </article>
            <article className="categorise-summary-card">
              <span className="categorise-summary-icon suggested"><Tag size={17} /></span>
              <div><p>Suggested categories</p><strong>{isLoading ? '—' : suggestedCount.toLocaleString()}</strong></div>
            </article>
            <article className="categorise-summary-card">
              <span className="categorise-summary-icon complete"><Check size={17} /></span>
              <div><p>Categorised transactions</p><strong>{isLoading ? '—' : categorisedCount.toLocaleString()}</strong></div>
            </article>
          </section>

          <section className="categorise-filter-panel" aria-label="Transaction filters">
            <div className="categorise-filter-row">
              <label className="categorise-search-field">
                <Search size={16} aria-hidden="true" />
                <input
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search descriptions"
                  aria-label="Search transaction descriptions"
                />
                {search && <button type="button" onClick={() => setSearch('')} aria-label="Clear search"><X size={14} /></button>}
              </label>
              <label className="categorise-filter-control">
                <span>Money flow</span>
                <select value={direction} onChange={(event) => setDirection(event.target.value as 'all' | 'in' | 'out')}>
                  <option value="all">Money in and out</option>
                  <option value="in">Money in</option>
                  <option value="out">Money out</option>
                </select>
              </label>
              <label className="categorise-filter-control">
                <span>Status</span>
                <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as FilterStatus)}>
                  <option value="all">All statuses</option>
                  <option value="needs">Needs categorisation</option>
                  <option value="suggested">Suggestion available</option>
                  <option value="categorised">Categorised</option>
                </select>
              </label>
              <label className="categorise-filter-control">
                <span>Category</span>
                <select value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)}>
                  <option value="">All categories</option>
                  {categories.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}{category.active ? '' : ' (archived)'}
                    </option>
                  ))}
                </select>
              </label>
              {hasFilters && (
                <button type="button" className="categorise-clear-filters" onClick={clearFilters}>
                  <X size={14} />Clear all
                </button>
              )}
            </div>
            {hasFilters && (
              <div className="categorise-active-filters" aria-label="Active filters">
                {month && <span>Month: {new Date(`${month}-01T00:00:00`).toLocaleDateString('en-ZA', { month: 'long', year: 'numeric' })}</span>}
                {search.trim() && <span>Search: “{search.trim()}”</span>}
                {direction !== 'all' && <span>{direction === 'in' ? 'Money in' : 'Money out'}</span>}
                {statusFilter !== 'all' && <span>{statusFilter === 'needs' ? 'Needs categorisation' : statusFilter === 'suggested' ? 'Suggestion available' : 'Categorised'}</span>}
                {categoryFilter && <span>Category: {categoryName.get(categoryFilter) ?? 'Unknown category'}</span>}
              </div>
            )}
          </section>

          {setupLoading && (
            <div className="categorise-inline-status"><LoaderCircle className="categorise-spinner" size={17} />Loading categories and rules…</div>
          )}

          {isLoading ? (
            <div className="categorise-loading-card"><LoaderCircle className="categorise-spinner" size={19} />Loading transactions…</div>
          ) : !dataError && currentTransactions.length === 0 ? (
            <section className="categorise-empty-state">
              <span><BookOpenCheck size={22} /></span>
              <h2>{month ? 'No transactions for this month' : 'No bank transactions yet'}</h2>
              <p>
                {month
                  ? 'Try another month or clear the month filter to review this client’s full transaction history.'
                  : 'Import a bank statement to start categorising this client’s transactions.'}
              </p>
              <Link href="/bank" className="categorise-link-button">Go to Bank</Link>
            </section>
          ) : currentTransactions.length > 0 ? (
            <>
              {categories.length === 0 && !setupLoading && (
                <div className="categorise-empty-banner">
                  <CircleAlert size={17} />
                  <span>Create categories before assigning transactions.</span>
                  <Link href="/categories">Open Categories</Link>
                </div>
              )}
              <div className="categorise-table-heading">
                <div>
                  <p className="categorise-eyebrow">TRANSACTIONS</p>
                  <h2>{month ? new Date(`${month}-01T00:00:00`).toLocaleDateString('en-ZA', { month: 'long', year: 'numeric' }) : 'All available periods'}</h2>
                  <p>Showing {visibleTransactions.length.toLocaleString()} of {totalCount.toLocaleString()} transaction{totalCount === 1 ? '' : 's'}.</p>
                </div>
                <button type="button" className="categorise-refresh-button" onClick={() => setRetry((value) => value + 1)} disabled={isLoading}>
                  <RefreshCw size={15} />Refresh
                </button>
              </div>

              {statusFilter === 'suggested' && suggestedCount === 0 && !search && !categoryFilter && direction === 'all' ? (
                <section className="categorise-empty-state compact">
                  <span><Tag size={20} /></span>
                  <h2>No rule suggestions for this period</h2>
                  <p>Rules only suggest categories. Review transactions manually or create a reusable rule after choosing a category.</p>
                  <Link href="/categories" className="categorise-text-link">Review category rules</Link>
                </section>
              ) : visibleTransactions.length === 0 ? (
                <section className="categorise-empty-state compact">
                  <span><Filter size={20} /></span>
                  <h2>{statusFilter === 'needs' && awaitingCount === 0 ? 'All transactions are categorised' : 'No matching transactions'}</h2>
                  <p>
                    {statusFilter === 'needs' && awaitingCount === 0
                      ? 'You can review or edit existing assignments by changing the status filter.'
                      : 'Try adjusting or clearing the selected filters.'}
                  </p>
                  <button type="button" className="categorise-secondary-button" onClick={clearFilters}>Clear filters</button>
                </section>
              ) : (
                <section className="categorise-table-panel" aria-label="Bank transaction categorisation">
                  <div className="categorise-table-wrap">
                    <table className="categorise-table">
                      <thead>
                        <tr>
                          <th className="categorise-checkbox-cell">
                            <input
                              type="checkbox"
                              checked={allVisibleSelected}
                              onChange={toggleVisibleSelection}
                              aria-label="Select all visible transactions"
                            />
                          </th>
                          <th>Date</th>
                          <th>Description</th>
                          <th className="numeric">Money in</th>
                          <th className="numeric">Money out</th>
                          <th>Suggested category</th>
                          <th>Assigned category</th>
                          <th>Status</th>
                          <th className="categorise-actions-cell">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleTransactions.map((transaction) => {
                          const assignment = currentAssignments[transaction.id]
                          const suggestion = suggestions[transaction.id]
                          const expanded = expandedId === transaction.id
                          const status = assignment ? 'categorised' : suggestion ? 'suggested' : 'needs'
                          return (
                            <Fragment key={transaction.id}>
                              <tr className={`categorise-transaction-row ${expanded ? 'expanded' : ''}`}>
                                <td className="categorise-checkbox-cell" data-label="Select">
                                  <input
                                    type="checkbox"
                                    checked={selectedIds.has(transaction.id)}
                                    onChange={() => toggleSelection(transaction.id)}
                                    aria-label={`Select transaction ${transaction.description || dateLabel(transaction.txn_date)}`}
                                  />
                                </td>
                                <td className="categorise-date-cell" data-label="Date">{dateLabel(transaction.txn_date)}</td>
                                <td className="categorise-description-cell" data-label="Description">
                                  <strong>{transaction.description || 'No description'}</strong>
                                  {transaction.statementReconciles === false && <small className="categorise-statement-warning"><CircleAlert size={13} />Statement does not add up</small>}
                                </td>
                                <td className="numeric categorise-money-in" data-label="Money in">
                                  {transaction.amount > 0 ? currency.format(transaction.amount) : '—'}
                                </td>
                                <td className="numeric categorise-money-out" data-label="Money out">
                                  {transaction.amount < 0 ? currency.format(Math.abs(transaction.amount)) : '—'}
                                </td>
                                <td className="categorise-suggestion-cell" data-label="Suggested category">
                                  {suggestion ? (
                                    <span className="categorise-suggestion">
                                      <Tag size={13} />
                                      <span>{categoryName.get(suggestion.category_id) ?? 'Unavailable category'}</span>
                                    </span>
                                  ) : <span className="categorise-muted-value">—</span>}
                                </td>
                                <td className="categorise-assigned-cell" data-label="Assigned category">
                                  {assignment
                                    ? <span className="categorise-assigned-value">{categoryName.get(assignment.category_id) ?? 'Archived category'}</span>
                                    : <span className="categorise-muted-value">Not assigned</span>}
                                </td>
                                <td data-label="Status">
                                  <span className={`categorise-status ${status}`}>
                                    {status === 'categorised' ? <><CircleCheck size={13} />Categorised</> : status === 'suggested' ? <><Tag size={13} />Suggestion available</> : <><Clock3 size={13} />Needs categorisation</>}
                                  </span>
                                </td>
                                <td className="categorise-actions-cell" data-label="Actions">
                                  <button type="button" className="categorise-row-action" onClick={() => openTransaction(transaction)} aria-expanded={expanded}>
                                    {expanded ? 'Close' : assignment ? 'Edit' : 'Review'}<ChevronDown size={14} />
                                  </button>
                                </td>
                              </tr>
                              {expanded && (
                                <tr key={`${transaction.id}-details`} className="categorise-details-row">
                                  <td colSpan={9}>
                                    <div className="categorise-details">
                                      <div className="categorise-details-heading">
                                        <div>
                                          <p className="categorise-eyebrow">TRANSACTION DETAILS</p>
                                          <h3>{transaction.description || 'No description provided'}</h3>
                                          <p>{dateLabel(transaction.txn_date)} <span>·</span> {currency.format(transaction.amount)}</p>
                                        </div>
                                        <button type="button" className="categorise-icon-button" onClick={() => setExpandedId(null)} aria-label="Close transaction details"><X size={17} /></button>
                                      </div>
                                      {transaction.statementReconciles === false && (
                                        <p className="categorise-detail-warning"><CircleAlert size={15} />This transaction belongs to a statement that does not add up.</p>
                                      )}
                                      {suggestion && !assignment && (
                                        <div className="categorise-suggestion-detail">
                                          <div>
                                            <span className="categorise-suggestion-label"><Tag size={14} />Rule suggestion</span>
                                            <strong>{categoryName.get(suggestion.category_id) ?? 'Unavailable category'}</strong>
                                            <small>Matched rule: “{suggestion.pattern}” · {DIRECTION_LABEL[suggestion.direction]}</small>
                                            <small>This is only a suggestion; it has not been assigned.</small>
                                          </div>
                                          <button
                                            type="button"
                                            className="categorise-primary-button"
                                            onClick={() => saveAssignment(transaction, suggestion.category_id, 'rule', suggestion.id)}
                                            disabled={!canEdit || savingId === transaction.id || !activeCategoryIds.has(suggestion.category_id)}
                                          >
                                            {savingId === transaction.id ? <LoaderCircle className="categorise-spinner" size={15} /> : <Check size={15} />}
                                            Accept suggestion
                                          </button>
                                        </div>
                                      )}
                                      <div className="categorise-edit-assignment">
                                        <div className="categorise-edit-copy">
                                          <strong>{assignment ? 'Assigned category' : 'Choose a category'}</strong>
                                          <span>{assignment ? `Currently ${categoryName.get(assignment.category_id) ?? 'archived'}. Changes update Report.` : 'Choose a category manually, or accept the separate suggestion above.'}</span>
                                        </div>
                                        <div className="categorise-edit-controls">
                                          <CategoryPicker
                                            categories={categories}
                                            value={draftCategories[transaction.id] ?? ''}
                                            search={categorySearch[transaction.id] ?? ''}
                                            onSearch={(value) => setCategorySearch((current) => ({ ...current, [transaction.id]: value }))}
                                            onChange={(value) => setDraftCategories((current) => ({ ...current, [transaction.id]: value }))}
                                            label={`category-${transaction.id}`}
                                          />
                                          <div className="categorise-edit-actions">
                                            <button
                                              type="button"
                                              className="categorise-primary-button"
                                              onClick={() => saveAssignment(transaction, draftCategories[transaction.id] ?? '', 'manual', null)}
                                              disabled={!draftCategories[transaction.id] || !activeCategoryIds.has(draftCategories[transaction.id]) || draftCategories[transaction.id] === assignment?.category_id || savingId === transaction.id}
                                            >
                                              {savingId === transaction.id ? <LoaderCircle className="categorise-spinner" size={15} /> : <Check size={15} />}
                                              Save category
                                            </button>
                                            {assignment && (
                                              <button type="button" className="categorise-danger-button" onClick={() => clearAssignment(transaction)} disabled={savingId === transaction.id}>
                                                Remove category
                                              </button>
                                            )}
                                            <button type="button" className="categorise-secondary-button" onClick={() => openRule(transaction)}>
                                              <Plus size={14} />Create rule
                                            </button>
                                          </div>
                                        </div>
                                      </div>
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </Fragment>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                  <footer className="categorise-table-footer">
                    <span>{visibleTransactions.length.toLocaleString()} shown · {totalCount.toLocaleString()} total for this period</span>
                    <span>Suggestions require your approval before they affect Report.</span>
                  </footer>
                </section>
              )}
            </>
          ) : null}
        </>
      )}

      {selectedIds.size > 0 && clientId && (
        <div className="categorise-bulk-bar">
          <div className="categorise-bulk-count"><span>{selectedIds.size}</span> selected</div>
          <div className="categorise-bulk-actions">
            <button type="button" className="categorise-secondary-button" onClick={() => openBulk('suggestions')} disabled={selectedTransactions.every((transaction) => currentAssignments[transaction.id] || !suggestions[transaction.id])}>
              <CheckCheck size={15} />Accept suggestions
            </button>
            <button type="button" className="categorise-primary-button" onClick={() => openBulk('category')} disabled={activeCategories.length === 0}>
              <Tag size={15} />Assign category
            </button>
            <button type="button" className="categorise-icon-button" onClick={() => setSelectedIds(new Set())} aria-label="Clear selection"><X size={17} /></button>
          </div>
        </div>
      )}

      {bulkMode && (
        <div className="categorise-overlay" role="presentation">
          <section className="categorise-dialog" role="dialog" aria-modal="true" aria-labelledby="bulk-dialog-title">
            <header className="categorise-dialog-header">
              <div>
                <p className="categorise-eyebrow">REVIEW BULK CHANGE</p>
                <h2 id="bulk-dialog-title">{bulkMode === 'suggestions' ? 'Accept selected suggestions' : 'Assign one category'}</h2>
                <p>Review the transactions and categories before applying this change.</p>
              </div>
              <button type="button" className="categorise-icon-button" onClick={closeBulk} disabled={bulkBusy} aria-label="Close bulk review"><X size={18} /></button>
            </header>
            {!bulkResult ? (
              <>
                {bulkMode === 'category' && (
                  <div className="categorise-dialog-category">
                    <CategoryPicker
                      categories={categories}
                      value={bulkCategory}
                      search={bulkCategorySearch}
                      onSearch={setBulkCategorySearch}
                      onChange={setBulkCategory}
                      label="bulk-category"
                    />
                  </div>
                )}
                <div className="categorise-bulk-summary">
                  <div><strong>{bulkEligible.length}</strong><span>will be updated</span></div>
                  <div><strong>{bulkSkipped}</strong><span>will be left unchanged</span></div>
                  <p>
                    {bulkMode === 'suggestions'
                      ? 'Only selected uncategorised transactions with a valid active-category suggestion are included.'
                      : `Only selected uncategorised transactions will receive ${categoryName.get(bulkCategory) ?? 'the selected category'}.`}
                    {' '}Existing assignments are never overwritten by a bulk action.
                  </p>
                </div>
                <div className="categorise-bulk-review-list">
                  {selectedTransactions.map((transaction) => {
                    const assignment = currentAssignments[transaction.id]
                    const suggestion = suggestions[transaction.id]
                    const included = !assignment && (bulkMode === 'category' || Boolean(suggestion))
                    return (
                      <div key={transaction.id} className={!included ? 'skipped' : ''}>
                        <span className="categorise-bulk-review-date">{dateLabel(transaction.txn_date)}</span>
                        <strong>{transaction.description || 'No description'}</strong>
                        <span>{currency.format(transaction.amount)}</span>
                        <small>
                          {assignment
                            ? `Already assigned: ${categoryName.get(assignment.category_id) ?? 'archived category'} · unchanged`
                            : bulkMode === 'suggestions'
                              ? suggestion
                                ? `${categoryName.get(suggestion.category_id) ?? 'Unavailable category'} · rule suggestion`
                                : 'No valid suggestion · unchanged'
                              : `${categoryName.get(bulkCategory) ?? 'Choose a category'} · will be assigned`}
                        </small>
                      </div>
                    )
                  })}
                </div>
                {bulkBusy && (
                  <div className="categorise-bulk-progress" role="status">
                    <LoaderCircle className="categorise-spinner" size={15} />
                    Saving {bulkProgress} of {bulkEligible.length} transaction{bulkEligible.length === 1 ? '' : 's'}…
                  </div>
                )}
                <footer className="categorise-dialog-footer">
                  <button type="button" className="categorise-secondary-button" onClick={closeBulk} disabled={bulkBusy}>Cancel</button>
                  <button type="button" className="categorise-primary-button" onClick={applyBulk} disabled={bulkBusy || bulkEligible.length === 0 || (bulkMode === 'category' && !bulkCategory)}>
                    {bulkBusy ? <LoaderCircle className="categorise-spinner" size={15} /> : <Check size={15} />}
                    {bulkBusy ? 'Applying…' : `Confirm ${bulkEligible.length} change${bulkEligible.length === 1 ? '' : 's'}`}
                  </button>
                </footer>
              </>
            ) : (
              <>
                <div className={`categorise-bulk-outcome ${bulkResult.failures.length ? 'has-failures' : ''}`}>
                  {bulkResult.failures.length === 0 ? <CircleCheck size={18} /> : <CircleAlert size={18} />}
                  <strong>{bulkResult.succeeded.length} saved</strong>
                  <span>{bulkResult.failures.length} failed</span>
                </div>
                {bulkResult.succeeded.length > 0 && (
                  <div className="categorise-bulk-successes" role="status">
                    {bulkResult.succeeded.map((transaction) => (
                      <div key={transaction.id}>
                        <strong>{transaction.description || 'No description'}</strong>
                        <span>{dateLabel(transaction.txn_date)} · {currency.format(transaction.amount)} · Saved</span>
                      </div>
                    ))}
                  </div>
                )}
                {bulkResult.failures.length > 0 && (
                  <div className="categorise-bulk-failures" role="alert">
                    {bulkResult.failures.map((failure) => (
                      <div key={failure.id}><strong>{failure.description || 'No description'}</strong><span>{failure.error}</span></div>
                    ))}
                  </div>
                )}
                {bulkResult.auditError && <p className="categorise-detail-warning">Audit log issue: {bulkResult.auditError}</p>}
                <footer className="categorise-dialog-footer">
                  <button type="button" className="categorise-primary-button" onClick={closeBulk}>Done</button>
                </footer>
              </>
            )}
          </section>
        </div>
      )}

      {ruleDraft && (
        <div className="categorise-overlay" role="presentation">
          <section className="categorise-dialog rule-dialog" role="dialog" aria-modal="true" aria-labelledby="rule-dialog-title">
            <header className="categorise-dialog-header">
              <div>
                <p className="categorise-eyebrow">REUSABLE CATEGORY RULE</p>
                <h2 id="rule-dialog-title">Create a suggestion rule</h2>
                <p>Rules suggest categories for future matching transactions; they never assign them automatically.</p>
              </div>
              <button type="button" className="categorise-icon-button" onClick={() => setRuleDraft(null)} disabled={ruleBusy} aria-label="Close rule form"><X size={18} /></button>
            </header>
            <div className="categorise-rule-context">
              <span>From transaction</span>
              <strong>{ruleDraft.transaction.description || 'No description'}</strong>
              <small>{dateLabel(ruleDraft.transaction.txn_date)} · {currency.format(ruleDraft.transaction.amount)}</small>
            </div>
            <div className="categorise-rule-fields">
              <label className="categorise-field">
                <span>Description contains</span>
                <input value={ruleDraft.pattern} onChange={(event) => setRuleDraft({ ...ruleDraft, pattern: event.target.value })} maxLength={60} />
              </label>
              <label className="categorise-field">
                <span>Direction</span>
                <select value={ruleDraft.direction} onChange={(event) => setRuleDraft({ ...ruleDraft, direction: event.target.value as Dir })}>
                  <option value="any">Money in or out</option>
                  <option value="in">Money in only</option>
                  <option value="out">Money out only</option>
                </select>
              </label>
              <CategoryPicker
                categories={categories}
                value={ruleDraft.categoryId}
                search={categorySearch['rule'] ?? ''}
                onSearch={(value) => setCategorySearch((current) => ({ ...current, rule: value }))}
                onChange={(value) => setRuleDraft({ ...ruleDraft, categoryId: value })}
                label="rule-category"
              />
            </div>
            {matchingRule && (
              <div className="categorise-rule-duplicate" role="status">
                <CircleAlert size={16} />
                <span>
                  This text and direction already have a rule suggesting {categoryName.get(matchingRule.category_id) ?? 'another category'}.
                </span>
              </div>
            )}
            <div className="categorise-rule-note">
              <CircleAlert size={15} />
              Saving the rule will not change this transaction’s category. A person must accept each suggestion.
            </div>
            <footer className="categorise-dialog-footer">
              <button type="button" className="categorise-secondary-button" onClick={() => setRuleDraft(null)} disabled={ruleBusy}>Cancel</button>
              <button type="button" className="categorise-primary-button" onClick={saveRule} disabled={ruleBusy || !ruleDraft.categoryId || Boolean(matchingRule)}>
                {ruleBusy ? <LoaderCircle className="categorise-spinner" size={15} /> : <Plus size={15} />}
                {ruleBusy ? 'Saving rule…' : 'Save suggestion rule'}
              </button>
            </footer>
          </section>
        </div>
      )}
    </main>
  )
}

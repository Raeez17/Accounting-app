'use client'

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  Archive,
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpenCheck,
  Check,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Eye,
  LoaderCircle,
  Plus,
  RotateCcw,
  ShieldCheck,
  Tag,
  ToggleLeft,
  ToggleRight,
  Trash2,
  X,
} from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { usePractice } from '@/lib/usePractice'
import { canWrite } from '@/lib/roles'
import { Dir, Kind, STARTER_CATEGORIES, STARTER_RULES, norm } from '@/lib/categorise'

type Category = { id: string; name: string; kind: Kind; code: string | null; active: boolean }
type RuleRow = { id: string; pattern: string; direction: Dir; category_id: string; active: boolean }
type CategoryDraft = { name: string; kind: Kind; code: string }
type RuleDraft = { pattern: string; direction: Dir; categoryId: string }
type RuleDialog = { mode: 'create' | 'edit' | 'view'; ruleId: string | null }

const KIND_LABEL: Record<Kind, string> = {
  income: 'Income',
  expense: 'Expense',
  other: 'Other',
}
const DIRECTION_LABEL: Record<Dir, string> = {
  any: 'Money in or out',
  in: 'Money in',
  out: 'Money out',
}
const CATEGORIES_EMPTY_DRAFT: CategoryDraft = { name: '', kind: 'expense', code: '' }
const RULE_EMPTY_DRAFT: RuleDraft = { pattern: '', direction: 'any', categoryId: '' }

function errorText(error: unknown) {
  return error instanceof Error ? error.message : 'The request could not be completed. Please try again.'
}

export default function CategoriesPage() {
  const practice = usePractice()
  const canEdit = canWrite(practice?.role)
  const [categories, setCategories] = useState<Category[]>([])
  const [rules, setRules] = useState<RuleRow[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busyAction, setBusyAction] = useState('')
  const [categoryDialog, setCategoryDialog] = useState<'create' | 'edit' | null>(null)
  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null)
  const [categoryDraft, setCategoryDraft] = useState<CategoryDraft>(CATEGORIES_EMPTY_DRAFT)
  const [ruleDialog, setRuleDialog] = useState<RuleDialog | null>(null)
  const [ruleDraft, setRuleDraft] = useState<RuleDraft>(RULE_EMPTY_DRAFT)

  const load = useCallback(async (showLoading = true) => {
    if (!practice?.id) return
    if (showLoading) setLoading(true)
    setLoadError('')
    setError('')
    try {
      const [categoryResult, ruleResult] = await Promise.all([
        supabase
          .from('categories')
          .select('id, name, kind, code, active')
          .eq('practice_id', practice.id)
          .order('name'),
        supabase
          .from('category_rules')
          .select('id, pattern, direction, category_id, active')
          .eq('practice_id', practice.id)
          .order('created_at'),
      ])
      const issues = [
        categoryResult.error && `Categories could not be loaded: ${categoryResult.error.message}`,
        ruleResult.error && `Rules could not be loaded: ${ruleResult.error.message}`,
      ].filter(Boolean)
      if (issues.length) {
        setLoadError(issues.join(' '))
        return
      }
      setCategories((categoryResult.data as Category[]) ?? [])
      setRules((ruleResult.data as RuleRow[]) ?? [])
    } catch (loadError: unknown) {
      setLoadError(errorText(loadError))
    } finally {
      if (showLoading) setLoading(false)
    }
  }, [practice])

  useEffect(() => {
    if (!practice) return
    const timer = window.setTimeout(() => void load(), 0)
    return () => window.clearTimeout(timer)
  }, [practice, load])

  const activeCategories = useMemo(() => categories.filter((category) => category.active), [categories])
  const categoryById = useMemo(
    () => new Map(categories.map((category) => [category.id, category])),
    [categories]
  )
  const ruleCountByCategory = useMemo(() => {
    const counts = new Map<string, number>()
    for (const rule of rules) counts.set(rule.category_id, (counts.get(rule.category_id) ?? 0) + 1)
    return counts
  }, [rules])
  const activeRuleCount = rules.filter((rule) => rule.active).length

  function startCreateCategory() {
    setError('')
    setMessage('')
    setEditingCategoryId(null)
    setCategoryDraft(CATEGORIES_EMPTY_DRAFT)
    setCategoryDialog('create')
  }

  function startEditCategory(category: Category) {
    setError('')
    setMessage('')
    setEditingCategoryId(category.id)
    setCategoryDraft({ name: category.name, kind: category.kind, code: category.code ?? '' })
    setCategoryDialog('edit')
  }

  function startRuleDialog(mode: RuleDialog['mode'], rule?: RuleRow) {
    setError('')
    setMessage('')
    setRuleDraft(rule
      ? { pattern: rule.pattern, direction: rule.direction, categoryId: rule.category_id }
      : { ...RULE_EMPTY_DRAFT, categoryId: activeCategories[0]?.id ?? '' })
    setRuleDialog({ mode, ruleId: rule?.id ?? null })
  }

  async function saveCategory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!practice || !canEdit) return
    setError('')
    setMessage('')
    const name = categoryDraft.name.trim()
    const code = categoryDraft.code.trim() || null
    if (!name || name.length > 60) {
      setError('Enter a category name of 1 to 60 characters.')
      return
    }

    setBusyAction('category-save')
    try {
      const current = editingCategoryId
        ? categories.find((category) => category.id === editingCategoryId)
        : undefined
      if (current && current.kind !== categoryDraft.kind) {
        const { count, error: countError } = await supabase
          .from('txn_categories')
          .select('transaction_id', { count: 'exact', head: true })
          .eq('category_id', current.id)
        if (countError) throw new Error(`Existing transaction assignments could not be checked: ${countError.message}`)
        const assignedCount = count ?? 0
        if (!window.confirm(
          `Change "${current.name}" from ${KIND_LABEL[current.kind]} to ${KIND_LABEL[categoryDraft.kind]}? ` +
          `${assignedCount} currently categorised transaction${assignedCount === 1 ? '' : 's'} use this category. ` +
          `Assignments will stay in place, but historical reports will be recalculated under the new type. Continue?`
        )) return
      }

      if (editingCategoryId) {
        const { data, error: updateError } = await supabase
          .from('categories')
          .update({ name, kind: categoryDraft.kind, code })
          .eq('id', editingCategoryId)
          .eq('practice_id', practice.id)
          .select('id')
          .maybeSingle()
        if (updateError) {
          setError(updateError.code === '23505' ? 'A category with that name already exists.' : updateError.message)
          return
        }
        if (!data) {
          setError('No category was updated. It may have been removed or you may not have permission.')
          return
        }
        setMessage('Category changes saved. Any confirmed type change is reflected in reports.')
      } else {
        const { data, error: insertError } = await supabase
          .from('categories')
          .insert({ practice_id: practice.id, name, kind: categoryDraft.kind, code })
          .select('id')
          .maybeSingle()
        if (insertError) {
          setError(insertError.code === '23505' ? 'A category with that name already exists.' : insertError.message)
          return
        }
        if (!data) {
          setError('The category was not created. Check your permissions and try again.')
          return
        }
        setMessage('Category created and available for categorisation.')
      }
      setCategoryDialog(null)
      await load(false)
    } catch (saveError: unknown) {
      setError(errorText(saveError))
    } finally {
      setBusyAction('')
    }
  }

  async function createStarterSet() {
    if (!practice || !canEdit) return
    setError('')
    setMessage('')
    setBusyAction('starter-set')
    try {
      const { data, error: categoryError } = await supabase
        .from('categories')
        .insert(STARTER_CATEGORIES.map((category, index) => ({
          practice_id: practice.id,
          name: category.name,
          kind: category.kind,
          sort: index,
        })))
        .select('id, name')
      if (categoryError || !data) {
        setError(categoryError?.code === '23505'
          ? 'Starter categories could not be added because a category with the same name already exists.'
          : categoryError?.message ?? 'Starter categories could not be created.')
        return
      }
      const idByName = new Map(data.map((category) => [category.name, category.id]))
      const { error: rulesError } = await supabase.from('category_rules').insert(
        STARTER_RULES.filter((rule) => idByName.has(rule.category)).map((rule) => ({
          practice_id: practice.id,
          category_id: idByName.get(rule.category),
          pattern: norm(rule.pattern),
          direction: rule.direction,
          active: true,
        }))
      )
      if (rulesError) {
        setMessage('Starter categories were created, but the starter rules were not. You can add rules below.')
        setError(`Starter rules could not be created: ${rulesError.message}`)
      } else {
        setMessage('Starter categories and a few bank-charge and interest rules created. Review them to suit this practice.')
      }
      await load(false)
    } catch (starterError: unknown) {
      setError(errorText(starterError))
    } finally {
      setBusyAction('')
    }
  }

  async function toggleCategory(category: Category) {
    if (!practice || !canEdit) return
    setError('')
    setMessage('')
    const relatedRules = ruleCountByCategory.get(category.id) ?? 0
    if (category.active && relatedRules > 0 && !window.confirm(
      `Archive "${category.name}"? Its ${relatedRules} rule${relatedRules === 1 ? '' : 's'} will stop suggesting it while archived. ` +
      `Historical transaction assignments will remain unchanged. Restore the category later to resume those suggestions.`
    )) return
    setBusyAction(`category:${category.id}`)
    try {
      const { data, error: updateError } = await supabase
        .from('categories')
        .update({ active: !category.active })
        .eq('id', category.id)
        .eq('practice_id', practice.id)
        .select('id')
        .maybeSingle()
      if (updateError) throw new Error(updateError.message)
      if (!data) throw new Error('No category was changed. It may have been removed or you may not have permission.')
      setMessage(category.active ? 'Category archived. Historical assignments are preserved.' : 'Category restored.')
      await load(false)
    } catch (toggleError: unknown) {
      setError(errorText(toggleError))
    } finally {
      setBusyAction('')
    }
  }

  async function deleteCategory(category: Category) {
    if (!practice || !canEdit) return
    setError('')
    setMessage('')
    setBusyAction(`category:${category.id}`)
    try {
      const { count, error: countError } = await supabase
        .from('txn_categories')
        .select('transaction_id', { count: 'exact', head: true })
        .eq('category_id', category.id)
      if (countError) throw new Error(`Transaction references could not be checked: ${countError.message}`)
      if ((count ?? 0) > 0) {
        setError(`"${category.name}" is used by ${count} categorised transaction${count === 1 ? '' : 's'} and cannot be deleted. Archive it to preserve history.`)
        return
      }
      const relatedRules = ruleCountByCategory.get(category.id) ?? 0
      if (relatedRules > 0) {
        setError(`"${category.name}" is referenced by ${relatedRules} rule${relatedRules === 1 ? '' : 's'}. Remove or retarget those rules before deleting this category.`)
        return
      }
      if (!window.confirm(`Permanently delete "${category.name}"? It has no transaction assignments or rules.`)) return
      const { data, error: deleteError } = await supabase
        .from('categories')
        .delete()
        .eq('id', category.id)
        .eq('practice_id', practice.id)
        .select('id')
        .maybeSingle()
      if (deleteError) {
        setError(deleteError.code === '23503'
          ? `"${category.name}" is still referenced by existing data and cannot be deleted. Archive it instead.`
          : deleteError.message)
        return
      }
      if (!data) {
        setError('No category was deleted. It may have been removed or you may not have permission.')
        return
      }
      setMessage('Category deleted.')
      await load(false)
    } catch (deleteError: unknown) {
      setError(errorText(deleteError))
    } finally {
      setBusyAction('')
    }
  }

  async function saveRule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!practice || !canEdit || !ruleDialog || ruleDialog.mode === 'view') return
    setError('')
    setMessage('')
    const pattern = norm(ruleDraft.pattern)
    if (pattern.length < 3 || pattern.length > 60) {
      setError('The description text must contain 3 to 60 letters or numbers.')
      return
    }
    const selectedCategory = categoryById.get(ruleDraft.categoryId)
    const editingRule = rules.find((rule) => rule.id === ruleDialog.ruleId)
    if (
      !selectedCategory ||
      (!selectedCategory.active && editingRule?.category_id !== selectedCategory.id)
    ) {
      setError('Choose an active category for this rule.')
      return
    }
    const duplicate = rules.find((rule) =>
      rule.id !== ruleDialog.ruleId &&
      norm(rule.pattern) === pattern &&
      rule.direction === ruleDraft.direction
    )
    if (duplicate) {
      setError('A rule with this description text and transaction direction already exists.')
      return
    }

    setBusyAction('rule-save')
    try {
      if (ruleDialog.mode === 'edit' && ruleDialog.ruleId) {
        const { data, error: updateError } = await supabase
          .from('category_rules')
          .update({
            pattern,
            direction: ruleDraft.direction,
            category_id: selectedCategory.id,
          })
          .eq('id', ruleDialog.ruleId)
          .eq('practice_id', practice.id)
          .select('id')
          .maybeSingle()
        if (updateError) {
          setError(updateError.code === '23505' ? 'A rule with this text and direction already exists.' : updateError.message)
          return
        }
        if (!data) {
          setError('No rule was updated. It may have been removed or you may not have permission.')
          return
        }
        setMessage('Rule updated. It will only suggest a category; it will not categorise transactions.')
      } else {
        const { data, error: insertError } = await supabase
          .from('category_rules')
          .insert({
            practice_id: practice.id,
            category_id: selectedCategory.id,
            pattern,
            direction: ruleDraft.direction,
            active: true,
          })
          .select('id')
          .maybeSingle()
        if (insertError) {
          setError(insertError.code === '23505'
            ? 'A rule with this text and direction already exists.'
            : insertError.message)
          return
        }
        if (!data) {
          setError('The rule was not created. Check your permissions and try again.')
          return
        }
        setMessage('Rule created. Matching transactions will show a suggestion for an accountant to accept.')
      }
      setRuleDialog(null)
      await load(false)
    } catch (saveError: unknown) {
      setError(errorText(saveError))
    } finally {
      setBusyAction('')
    }
  }

  async function toggleRule(rule: RuleRow) {
    if (!practice || !canEdit) return
    setError('')
    setMessage('')
    setBusyAction(`rule:${rule.id}`)
    try {
      const { data, error: updateError } = await supabase
        .from('category_rules')
        .update({ active: !rule.active })
        .eq('id', rule.id)
        .eq('practice_id', practice.id)
        .select('id')
        .maybeSingle()
      if (updateError) throw new Error(updateError.message)
      if (!data) throw new Error('No rule was changed. It may have been removed or you may not have permission.')
      setMessage(rule.active
        ? 'Rule disabled. Existing transaction assignments were not changed.'
        : 'Rule enabled. It can suggest categories for matching transactions.')
      await load(false)
    } catch (toggleError: unknown) {
      setError(errorText(toggleError))
    } finally {
      setBusyAction('')
    }
  }

  async function deleteRule(rule: RuleRow) {
    if (!practice || !canEdit) return
    const category = categoryById.get(rule.category_id)
    if (!window.confirm(
      `Delete the rule for "${rule.pattern}"? Existing transaction assignments will not be changed.`
    )) return
    setError('')
    setMessage('')
    setBusyAction(`rule:${rule.id}`)
    try {
      const { data, error: deleteError } = await supabase
        .from('category_rules')
        .delete()
        .eq('id', rule.id)
        .eq('practice_id', practice.id)
        .select('id')
        .maybeSingle()
      if (deleteError) throw new Error(deleteError.message)
      if (!data) throw new Error('No rule was deleted. It may have been removed or you may not have permission.')
      setMessage(`Rule${category ? ` suggesting "${category.name}"` : ''} deleted. Existing assignments are unchanged.`)
      await load(false)
    } catch (deleteError: unknown) {
      setError(errorText(deleteError))
    } finally {
      setBusyAction('')
    }
  }

  function closeCategoryDialog() {
    if (busyAction === 'category-save') return
    setCategoryDialog(null)
    setError('')
  }

  function closeRuleDialog() {
    if (busyAction === 'rule-save') return
    setRuleDialog(null)
    setError('')
  }

  if (!practice) {
    return <main className="categories-page"><div className="categories-loading"><LoaderCircle className="categories-spinner" size={18} /> Loading practice…</div></main>
  }

  const editingCategory = categories.find((category) => category.id === editingCategoryId)
  const editingRule = rules.find((rule) => rule.id === ruleDialog?.ruleId)
  const ruleCategory = editingRule ? categoryById.get(editingRule.category_id) : undefined
  const selectedRuleCategory = categoryById.get(ruleDraft.categoryId)

  return (
    <main className="categories-page">
      <nav className="categories-breadcrumb" aria-label="Breadcrumb">
        <Link href="/dashboard">Workspace</Link>
        <ChevronRight size={13} aria-hidden="true" />
        <span>Categories</span>
      </nav>

      <header className="categories-header">
        <div className="categories-title">
          <span className="categories-title-icon"><Tag size={22} aria-hidden="true" /></span>
          <div>
            <p className="categories-eyebrow">BOOKKEEPING SETUP</p>
            <h1>Categories</h1>
            <p>Manage your bookkeeping categories and the rules used to suggest categories for bank transactions.</p>
          </div>
        </div>
        <div className="categories-header-actions">
          <button type="button" className="categories-button secondary" onClick={() => startRuleDialog('create')} disabled={!canEdit || activeCategories.length === 0}>
            <Plus size={16} aria-hidden="true" /> Create rule
          </button>
          <button type="button" className="categories-button primary" onClick={startCreateCategory} disabled={!canEdit}>
            <Plus size={16} aria-hidden="true" /> Add category
          </button>
        </div>
      </header>

      {!canEdit && (
        <div className="categories-notice">
          <ShieldCheck size={16} aria-hidden="true" />
          <span>You have read-only access to category and rule settings.</span>
        </div>
      )}
      {message && <div className="categories-notice success" role="status"><CircleCheck size={16} aria-hidden="true" /><span>{message}</span></div>}
      {error && <div className="categories-notice error" role="alert"><CircleAlert size={16} aria-hidden="true" /><span>{error}</span><button type="button" aria-label="Dismiss error" onClick={() => setError('')}><X size={15} /></button></div>}

      <section className="categories-summary-grid" aria-label="Category summary">
        {([
          {
            key: 'income',
            label: 'Income categories',
            count: categories.filter((category) => category.kind === 'income').length,
            note: `${categories.filter((category) => category.kind === 'income' && category.active).length} active · ${categories.filter((category) => category.kind === 'income' && !category.active).length} archived`,
          },
          {
            key: 'expense',
            label: 'Expense categories',
            count: categories.filter((category) => category.kind === 'expense').length,
            note: `${categories.filter((category) => category.kind === 'expense' && category.active).length} active · ${categories.filter((category) => category.kind === 'expense' && !category.active).length} archived`,
          },
          {
            key: 'other',
            label: 'Other categories',
            count: categories.filter((category) => category.kind === 'other').length,
            note: `${categories.filter((category) => category.kind === 'other' && category.active).length} active · ${categories.filter((category) => category.kind === 'other' && !category.active).length} archived`,
          },
          { key: 'rules', label: 'Active rules', count: activeRuleCount, note: `${rules.length} rule${rules.length === 1 ? '' : 's'} total` },
        ]).map((summary) => (
          <article className="categories-summary-card" key={summary.key}>
            <span className={`categories-summary-icon ${summary.key}`} aria-hidden="true">
              {summary.key === 'income' ? <ArrowDownLeft size={17} /> : summary.key === 'expense' ? <ArrowUpRight size={17} /> : summary.key === 'other' ? <Tag size={17} /> : <BookOpenCheck size={17} />}
            </span>
            <div>
              <p>{summary.label}</p>
              <strong>{loading || loadError ? '—' : summary.count}</strong>
              <small>{loading ? 'Loading database counts' : loadError ? 'Unavailable' : summary.note}</small>
            </div>
          </article>
        ))}
      </section>

      <section className="categories-section" aria-labelledby="categories-list-heading">
        <div className="categories-section-heading">
          <div>
            <p className="categories-eyebrow">YOUR CHART</p>
            <h2 id="categories-list-heading">Bookkeeping categories</h2>
            <p>Category type determines how accepted transactions appear in financial reports.</p>
          </div>
          <span className="categories-count">{loadError ? 'Unavailable' : `${categories.length} total`}</span>
        </div>
        {loading ? (
          <div className="categories-loading"><LoaderCircle className="categories-spinner" size={18} /> Loading categories and rules…</div>
        ) : loadError ? (
          <div className="categories-load-failed"><CircleAlert size={17} /><strong>Categories could not be loaded</strong><span>Retry the request to view your category setup.</span><button type="button" className="categories-button secondary" onClick={() => void load()}><RotateCcw size={14} /> Retry</button></div>
        ) : categories.length === 0 ? (
          <div className="categories-empty">
            <span className="categories-empty-icon"><Tag size={20} /></span>
            <h3>No categories configured</h3>
            <p>Create a category to start organising transactions, or add the starter set and tailor it to your practice.</p>
            <div className="categories-empty-actions">
              <button type="button" className="categories-button primary" onClick={startCreateCategory} disabled={!canEdit}><Plus size={15} /> Add a category</button>
              <button type="button" className="categories-button secondary" onClick={createStarterSet} disabled={!canEdit || Boolean(busyAction)}>
                {busyAction === 'starter-set' ? <LoaderCircle className="categories-spinner" size={15} /> : <BookOpenCheck size={15} />}
                Create starter set
              </button>
            </div>
            <small>The starter set is generic and is not an official chart of accounts.</small>
          </div>
        ) : (
          <div className="categories-table-wrap">
            <table className="categories-table">
              <thead>
                <tr>
                  <th scope="col">Category</th>
                  <th scope="col">Type</th>
                  <th scope="col">Code</th>
                  <th scope="col">Rules</th>
                  <th scope="col">Status</th>
                  <th scope="col" className="categories-actions-heading">Actions</th>
                </tr>
              </thead>
              <tbody>
                {categories.map((category) => {
                  const relatedRules = ruleCountByCategory.get(category.id) ?? 0
                  const rowBusy = busyAction === `category:${category.id}`
                  return (
                    <tr key={category.id} className={!category.active ? 'is-archived' : ''}>
                      <td className="categories-name-cell">
                        <strong>{category.name}</strong>
                        <small>{category.active ? 'Available for new categorisation' : 'Historical references are preserved'}</small>
                      </td>
                      <td><span className={`categories-kind ${category.kind}`}>{KIND_LABEL[category.kind]}</span></td>
                      <td className="categories-code">{category.code || <span>—</span>}</td>
                      <td><span className="categories-rule-count">{relatedRules}</span></td>
                      <td><span className={`categories-status ${category.active ? 'active' : 'archived'}`}>{category.active ? 'Active' : 'Archived'}</span></td>
                      <td className="categories-row-actions">
                        <button type="button" onClick={() => startEditCategory(category)} disabled={!canEdit || Boolean(busyAction)} aria-label={`Edit ${category.name}`} title="Edit category">Edit</button>
                        <button type="button" onClick={() => void toggleCategory(category)} disabled={!canEdit || Boolean(busyAction)} aria-label={category.active ? `Archive ${category.name}` : `Restore ${category.name}`} title={category.active ? 'Archive category' : 'Restore category'}>
                          {rowBusy ? <LoaderCircle className="categories-spinner" size={14} /> : category.active ? <Archive size={14} /> : <RotateCcw size={14} />}
                          <span>{category.active ? 'Archive' : 'Restore'}</span>
                        </button>
                        <button type="button" className="danger" onClick={() => void deleteCategory(category)} disabled={!canEdit || Boolean(busyAction)} aria-label={`Delete ${category.name}`} title="Delete category">{rowBusy ? <LoaderCircle className="categories-spinner" size={14} /> : <Trash2 size={14} />}</button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        {categories.length > 0 && (
          <p className="categories-integrity-note">
            <CircleAlert size={14} aria-hidden="true" />
            <span>Changing a category type can recalculate historical reports. Existing assignments are never moved. Archive categories to stop new use without losing history.</span>
          </p>
        )}
      </section>

      <section className="categories-section rules-section" aria-labelledby="rules-list-heading">
        <div className="categories-section-heading">
          <div>
            <p className="categories-eyebrow">TRANSACTION MATCHING</p>
            <h2 id="rules-list-heading">Categorisation rules</h2>
            <p>Rules match bank descriptions and suggest a category for review.</p>
          </div>
          <button type="button" className="categories-button secondary" onClick={() => startRuleDialog('create')} disabled={!canEdit || activeCategories.length === 0}>
            <Plus size={15} aria-hidden="true" /> Create rule
          </button>
        </div>
        <div className="categories-rule-explainer">
          <span><ShieldCheck size={16} aria-hidden="true" /></span>
          <p><strong>Suggestions only — never automatic.</strong> A matching rule will not assign a category or change a report. An accountant must accept the suggestion on <Link href="/categorise">Categorise</Link>.</p>
        </div>
        {!loading && !loadError && categories.length > 0 && activeCategories.length === 0 && (
          <div className="categories-inline-empty"><CircleAlert size={15} /> Restore or add an active category before creating rules.</div>
        )}
        {!loading && !loadError && rules.length === 0 ? (
          <div className="categories-empty compact">
            <span className="categories-empty-icon"><BookOpenCheck size={19} /></span>
            <h3>No rules configured</h3>
            <p>Create a description-matching rule to suggest a category for matching bank transactions.</p>
            <button type="button" className="categories-button primary" onClick={() => startRuleDialog('create')} disabled={!canEdit || activeCategories.length === 0}><Plus size={15} /> Create your first rule</button>
          </div>
        ) : !loading && !loadError && activeRuleCount === 0 ? (
          <div className="categories-inline-empty"><CircleAlert size={15} /> No active rules. Enable a rule below to make it available in Categorise.</div>
        ) : null}
        {loading ? (
          <div className="categories-loading"><LoaderCircle className="categories-spinner" size={18} /> Loading rules…</div>
        ) : loadError ? (
          <div className="categories-load-failed compact"><CircleAlert size={17} /><strong>Rules could not be loaded</strong><span>Retry to refresh categories and rules.</span><button type="button" className="categories-button secondary" onClick={() => void load()}><RotateCcw size={14} /> Retry</button></div>
        ) : rules.length > 0 ? (
          <div className="categories-table-wrap">
            <table className="categories-table rules-table">
              <thead>
                <tr>
                  <th scope="col">Condition</th>
                  <th scope="col">Suggest category</th>
                  <th scope="col">Direction</th>
                  <th scope="col">Status</th>
                  <th scope="col" className="categories-actions-heading">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rules.map((rule) => {
                  const category = categoryById.get(rule.category_id)
                  const pausedByArchive = Boolean(category && !category.active)
                  const rowBusy = busyAction === `rule:${rule.id}`
                  return (
                    <tr key={rule.id} className={!rule.active || pausedByArchive ? 'is-archived' : ''}>
                      <td className="categories-condition-cell">
                        <strong>Description contains “{rule.pattern}”</strong>
                        <small>IF transaction description matches</small>
                      </td>
                      <td>
                        <span className="categories-suggestion-target"><ArrowRight size={14} aria-hidden="true" /> {category?.name ?? 'Category unavailable'}</span>
                        {pausedByArchive && <small className="categories-paused-note">Suggestions paused while category is archived</small>}
                      </td>
                      <td><span className="categories-direction">{rule.direction === 'in' ? <ArrowDownLeft size={14} /> : rule.direction === 'out' ? <ArrowUpRight size={14} /> : <ArrowRight size={14} />} {DIRECTION_LABEL[rule.direction]}</span></td>
                      <td><span className={`categories-status ${rule.active ? 'active' : 'archived'}`}>{rule.active ? 'Active' : 'Disabled'}</span></td>
                      <td className="categories-row-actions">
                        <button type="button" onClick={() => startRuleDialog('view', rule)} aria-label={`Inspect rule for ${rule.pattern}`} title="Inspect rule"><Eye size={14} /><span>Details</span></button>
                        <button type="button" onClick={() => startRuleDialog('edit', rule)} disabled={!canEdit || Boolean(busyAction)} aria-label={`Edit rule for ${rule.pattern}`} title="Edit rule">Edit</button>
                        <button type="button" onClick={() => void toggleRule(rule)} disabled={!canEdit || Boolean(busyAction)} aria-label={`${rule.active ? 'Disable' : 'Enable'} rule for ${rule.pattern}`} title={rule.active ? 'Disable rule' : 'Enable rule'}>
                          {rowBusy ? <LoaderCircle className="categories-spinner" size={14} /> : rule.active ? <ToggleRight size={16} /> : <ToggleLeft size={16} />}
                          <span>{rule.active ? 'Disable' : 'Enable'}</span>
                        </button>
                        <button type="button" className="danger" onClick={() => void deleteRule(rule)} disabled={!canEdit || Boolean(busyAction)} aria-label={`Delete rule for ${rule.pattern}`} title="Delete rule">{rowBusy ? <LoaderCircle className="categories-spinner" size={14} /> : <Trash2 size={14} />}</button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : null}
        <p className="categories-rule-footnote">
          Description matching is case-insensitive. The longest matching text wins; equally strong rules that suggest different categories produce no suggestion.
        </p>
      </section>

      {categoryDialog && (
        <div className="categories-modal-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget) closeCategoryDialog()
        }}>
          <section className="categories-modal" role="dialog" aria-modal="true" aria-labelledby="category-dialog-title">
            <header className="categories-modal-header">
              <div>
                <p className="categories-eyebrow">{categoryDialog === 'create' ? 'NEW CATEGORY' : 'CATEGORY SETTINGS'}</p>
                <h2 id="category-dialog-title">{categoryDialog === 'create' ? 'Add a category' : 'Edit category'}</h2>
              </div>
              <button type="button" className="categories-modal-close" onClick={closeCategoryDialog} aria-label="Close dialog"><X size={18} /></button>
            </header>
            <form onSubmit={saveCategory}>
              <div className="categories-modal-body">
                {error && <div className="categories-modal-error" role="alert"><CircleAlert size={15} />{error}</div>}
                <label className="categories-field">
                  <span>Category name <b aria-hidden="true">*</b></span>
                  <input autoFocus maxLength={60} required value={categoryDraft.name} onChange={(event) => setCategoryDraft({ ...categoryDraft, name: event.target.value })} placeholder="e.g. Bank charges" />
                </label>
                <label className="categories-field">
                  <span>Type <b aria-hidden="true">*</b></span>
                  <select value={categoryDraft.kind} onChange={(event) => setCategoryDraft({ ...categoryDraft, kind: event.target.value as Kind })}>
                    <option value="income">Income</option>
                    <option value="expense">Expense</option>
                    <option value="other">Other (not income or expense)</option>
                  </select>
                </label>
                <label className="categories-field">
                  <span>Code <small>Optional</small></span>
                  <input value={categoryDraft.code} onChange={(event) => setCategoryDraft({ ...categoryDraft, code: event.target.value })} placeholder="Account code" />
                </label>
                <div className="categories-type-help">
                  {categoryDraft.kind === 'income'
                    ? 'Income categories contribute to income reporting.'
                    : categoryDraft.kind === 'expense'
                      ? 'Expense categories contribute to expense reporting.'
                      : 'Other categories follow the existing cash-movement and report treatment.'}
                </div>
                {categoryDialog === 'edit' && editingCategory && (
                  <div className="categories-type-warning">
                    <CircleAlert size={15} aria-hidden="true" />
                    <span>Changing type can recalculate historical reports for every transaction assigned to this category. You will be asked to confirm if assignments exist.</span>
                  </div>
                )}
              </div>
              <footer className="categories-modal-footer">
                <button type="button" className="categories-button secondary" onClick={closeCategoryDialog} disabled={busyAction === 'category-save'}>Cancel</button>
                <button type="submit" className="categories-button primary" disabled={!canEdit || busyAction === 'category-save'}>
                  {busyAction === 'category-save' ? <LoaderCircle className="categories-spinner" size={15} /> : <Check size={15} />}
                  {categoryDialog === 'create' ? 'Add category' : 'Save changes'}
                </button>
              </footer>
            </form>
          </section>
        </div>
      )}

      {ruleDialog && (
        <div className="categories-modal-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget) closeRuleDialog()
        }}>
          <section className="categories-modal" role="dialog" aria-modal="true" aria-labelledby="rule-dialog-title">
            <header className="categories-modal-header">
              <div>
                <p className="categories-eyebrow">{ruleDialog.mode === 'create' ? 'NEW SUGGESTION RULE' : ruleDialog.mode === 'edit' ? 'RULE SETTINGS' : 'RULE DETAILS'}</p>
                <h2 id="rule-dialog-title">{ruleDialog.mode === 'create' ? 'Create a rule' : ruleDialog.mode === 'edit' ? 'Edit rule' : 'Inspect rule'}</h2>
              </div>
              <button type="button" className="categories-modal-close" onClick={closeRuleDialog} aria-label="Close dialog"><X size={18} /></button>
            </header>
            {ruleDialog.mode === 'view' ? (
              <>
                <div className="categories-modal-body">
                  <div className="categories-rule-preview">
                    <span>IF</span>
                    <strong>Transaction description contains “{editingRule?.pattern}”</strong>
                    <small>AND {editingRule ? DIRECTION_LABEL[editingRule.direction].toLowerCase() : 'any direction'}</small>
                    <ArrowRight size={16} aria-hidden="true" />
                    <span>THEN SUGGEST</span>
                    <strong>{ruleCategory?.name ?? 'Category unavailable'}</strong>
                  </div>
                  <div className="categories-rule-safety"><ShieldCheck size={16} /><p><strong>This rule only creates a suggestion.</strong> It does not assign a category, overwrite an existing assignment, or change historical reports. An accountant must accept a suggestion in Categorise.</p></div>
                  <p className="categories-detail-line">Status: <span className={`categories-status ${editingRule?.active ? 'active' : 'archived'}`}>{editingRule?.active ? 'Active' : 'Disabled'}</span></p>
                  {ruleCategory && !ruleCategory.active && <p className="categories-detail-line">Suggestion availability: <strong>Paused until “{ruleCategory.name}” is restored.</strong></p>}
                </div>
                <footer className="categories-modal-footer">
                  <button type="button" className="categories-button secondary" onClick={closeRuleDialog}>Close</button>
                  {canEdit && editingRule && <button type="button" className="categories-button primary" onClick={() => startRuleDialog('edit', editingRule)}>Edit rule</button>}
                </footer>
              </>
            ) : (
              <form onSubmit={saveRule}>
                <div className="categories-modal-body">
                  {error && <div className="categories-modal-error" role="alert"><CircleAlert size={15} />{error}</div>}
                  <label className="categories-field">
                    <span>Matching field</span>
                    <input value="Transaction description" readOnly aria-readonly="true" />
                  </label>
                  <label className="categories-field">
                    <span>Condition</span>
                    <input value="Contains" readOnly aria-readonly="true" />
                  </label>
                  <label className="categories-field">
                    <span>Matching text <b aria-hidden="true">*</b></span>
                    <input autoFocus maxLength={60} required value={ruleDraft.pattern} onChange={(event) => setRuleDraft({ ...ruleDraft, pattern: event.target.value })} placeholder="e.g. MONTHLY ACCOUNT FEE" />
                    <small>3–60 letters or numbers. Matching is case-insensitive.</small>
                  </label>
                  <label className="categories-field">
                    <span>Transaction direction</span>
                    <select value={ruleDraft.direction} onChange={(event) => setRuleDraft({ ...ruleDraft, direction: event.target.value as Dir })}>
                      <option value="any">Money in or out</option>
                      <option value="in">Money in only</option>
                      <option value="out">Money out only</option>
                    </select>
                  </label>
                  <label className="categories-field">
                    <span>Category to suggest <b aria-hidden="true">*</b></span>
                    <select required value={ruleDraft.categoryId} onChange={(event) => setRuleDraft({ ...ruleDraft, categoryId: event.target.value })}>
                      <option value="">Choose an active category</option>
                      {activeCategories.map((category) => <option key={category.id} value={category.id}>{category.name} · {KIND_LABEL[category.kind]}</option>)}
                      {selectedRuleCategory && !selectedRuleCategory.active && (
                        <optgroup label="Archived category on this existing rule">
                          <option value={selectedRuleCategory.id}>{selectedRuleCategory.name} · archived</option>
                        </optgroup>
                      )}
                    </select>
                    {selectedRuleCategory && !selectedRuleCategory.active && <small>Restore this category to make the rule suggest it again, or choose an active category above.</small>}
                  </label>
                  <div className="categories-rule-preview">
                    <span>IF</span>
                    <strong>Description contains “{norm(ruleDraft.pattern) || 'your matching text'}”</strong>
                    <small>AND {DIRECTION_LABEL[ruleDraft.direction].toLowerCase()}</small>
                    <ArrowRight size={16} aria-hidden="true" />
                    <span>THEN SUGGEST</span>
                    <strong>{selectedRuleCategory?.name ?? 'Choose a category'}</strong>
                  </div>
                  <div className="categories-rule-safety"><ShieldCheck size={16} /><p>Rules only show suggestions in Categorise. They never assign or change a transaction category automatically.</p></div>
                </div>
                <footer className="categories-modal-footer">
                  <button type="button" className="categories-button secondary" onClick={closeRuleDialog} disabled={busyAction === 'rule-save'}>Cancel</button>
                  <button type="submit" className="categories-button primary" disabled={!canEdit || busyAction === 'rule-save' || activeCategories.length === 0}>
                    {busyAction === 'rule-save' ? <LoaderCircle className="categories-spinner" size={15} /> : <Check size={15} />}
                    {ruleDialog.mode === 'create' ? 'Create rule' : 'Save changes'}
                  </button>
                </footer>
              </form>
            )}
          </section>
        </div>
      )}
    </main>
  )
}

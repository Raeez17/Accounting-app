export type Kind = 'income' | 'expense' | 'other'
export type Dir = 'in' | 'out' | 'any'
export type Rule = { id: string; pattern: string; direction: Dir; category_id: string }

// Lower case, letters and numbers only, single spaces
export const norm = (s: string | null | undefined) =>
  (s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

// Picks the rule that matches best, or none. A rule matches when the bank
// description contains its text and the direction fits. The longest text wins.
// If the best matches point to different categories, nothing is suggested.
export function suggest(
  description: string,
  amount: number,
  rules: Rule[],
  activeCategories: Set<string>
): Rule | null {
  if (amount === 0) return null
  const d = norm(description)
  const hits: { rule: Rule; len: number }[] = []

  for (const rule of rules) {
    const p = norm(rule.pattern)
    if (p.length < 3) continue
    if (!activeCategories.has(rule.category_id)) continue
    if (rule.direction === 'in' && amount < 0) continue
    if (rule.direction === 'out' && amount > 0) continue
    if (d.includes(p)) hits.push({ rule, len: p.length })
  }
  if (hits.length === 0) return null

  const best = Math.max(...hits.map((h) => h.len))
  const top = hits.filter((h) => h.len === best)
  if (new Set(top.map((h) => h.rule.category_id)).size > 1) return null
  return top[0].rule
}

export const STARTER_CATEGORIES: { name: string; kind: Kind }[] = [
  { name: 'Sales', kind: 'income' },
  { name: 'Service income', kind: 'income' },
  { name: 'Interest received', kind: 'income' },
  { name: 'Other income', kind: 'income' },
  { name: 'Cost of sales and stock', kind: 'expense' },
  { name: 'Subcontractors and casual labour', kind: 'expense' },
  { name: 'Salaries and wages', kind: 'expense' },
  { name: 'Rent', kind: 'expense' },
  { name: 'Utilities (electricity, water, rates)', kind: 'expense' },
  { name: 'Telephone and internet', kind: 'expense' },
  { name: 'Motor vehicle and fuel', kind: 'expense' },
  { name: 'Travel and accommodation', kind: 'expense' },
  { name: 'Insurance', kind: 'expense' },
  { name: 'Repairs and maintenance', kind: 'expense' },
  { name: 'Advertising and marketing', kind: 'expense' },
  { name: 'Office and stationery', kind: 'expense' },
  { name: 'Computer and software', kind: 'expense' },
  { name: 'Subscriptions', kind: 'expense' },
  { name: 'Bank charges', kind: 'expense' },
  { name: 'Interest paid', kind: 'expense' },
  { name: 'Legal and professional fees', kind: 'expense' },
  { name: 'Training', kind: 'expense' },
  { name: 'Security', kind: 'expense' },
  { name: 'Cleaning', kind: 'expense' },
  { name: 'General expenses', kind: 'expense' },
  { name: 'Transfers between own accounts', kind: 'other' },
  { name: 'Owner or director transactions', kind: 'other' },
  { name: 'Loan capital repayments', kind: 'other' },
  { name: 'VAT paid to or refunded by SARS', kind: 'other' },
]

export const STARTER_RULES: { pattern: string; direction: Dir; category: string }[] = [
  { pattern: 'bank fee', direction: 'out', category: 'Bank charges' },
  { pattern: 'service fee', direction: 'out', category: 'Bank charges' },
  { pattern: 'account fee', direction: 'out', category: 'Bank charges' },
  { pattern: 'interest', direction: 'in', category: 'Interest received' },
  { pattern: 'interest', direction: 'out', category: 'Interest paid' },
]
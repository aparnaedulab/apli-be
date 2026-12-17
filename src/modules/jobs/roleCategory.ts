/**
 * What kind of role a job is, for students filtering the job board.
 *
 * A fixed list, not free text, so "Software", "SDE" and "Developer" all land
 * in one place. The company picks one; for a role posted before it could,
 * the title is read for the obvious words, and anything unclear is "Other".
 */
export const ROLE_CATEGORIES = [
  // Checked in this order: the first match wins, so the specific comes before the general ("analyst").
  { key: 'SECURITY', label: 'Cybersecurity', words: /cyber|security|infosec|\bsoc\b|penetration/i },
  { key: 'SOFTWARE', label: 'Software engineering', words: /software|developer|\bsde\b|full ?stack|backend|frontend|devops|cloud|mobile|android|ios|programmer|\bqa\b|test(ing)? engineer/i },
  { key: 'CONSULTING', label: 'Consulting', words: /consult/i },
  { key: 'PRODUCT', label: 'Product management', words: /product (manager|management|owner)|\bapm\b/i },
  { key: 'DESIGN', label: 'Design', words: /design|ui\/?ux|\bux\b|graphic/i },
  { key: 'CORE', label: 'Core engineering', words: /mechanical|electrical|electronics|civil|chemical|production|manufacturing|embedded|vlsi|automobile|instrumentation|medtech|graduate engineer|\bget\b/i },
  { key: 'SALES', label: 'Sales and business development', words: /sales|business development|\bbde\b|account manager|relationship manager/i },
  { key: 'FINANCE', label: 'Finance and accounts', words: /financ|accounts?\b|accounting|audit|tax|bank|invest|treasury|credit|controller/i },
  { key: 'DATA', label: 'Data and analytics', words: /data|analyst|analytics|machine learning|\bml\b|\bai\b|business intelligence|\bbi\b|statistic/i },
  { key: 'MARKETING', label: 'Marketing and content', words: /marketing|content|seo|brand|social media|communications|copywrit/i },
  { key: 'OPERATIONS', label: 'Operations and supply chain', words: /operation|supply chain|logistic|procurement|project (coordinator|manag)/i },
  { key: 'HR', label: 'Human resources', words: /\bhr\b|human resource|recruit|talent acquisition|people/i },
  { key: 'SUPPORT', label: 'Customer support', words: /support|customer (service|success)|helpdesk/i },
  { key: 'OTHER', label: 'Other', words: /$^/ },
] as const;

export type RoleCategory = (typeof ROLE_CATEGORIES)[number]['key'];
export const ROLE_CATEGORY_KEYS = ROLE_CATEGORIES.map((c) => c.key) as [RoleCategory, ...RoleCategory[]];

/** The company's choice, or a reading of the title, or Other. */
export function roleCategoryOf(job: { roleCategory: string | null; title: string }): RoleCategory {
  if (job.roleCategory && ROLE_CATEGORY_KEYS.includes(job.roleCategory as RoleCategory)) return job.roleCategory as RoleCategory;
  return ROLE_CATEGORIES.find((c) => c.words.test(job.title))?.key ?? 'OTHER';
}

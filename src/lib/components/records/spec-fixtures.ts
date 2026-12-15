/** Shared made-up records for the records UI's component specs (never imported by the app). */
import type { RecordAttribute, RecordRow, SavedView } from './types'
import { type Locator, page } from 'vitest/browser'

/**
 * The element a CSS selector matches now, as a locator: vitest-browser's `page` selects by role,
 * text and test id only (no `page.locator(css)`), so a spec that needs an attribute selector looks the
 * element up in the DOM, as the repo's other component specs do with `querySelector`. Nothing matching
 * is a failure, not an empty locator.
 */
export function byCss(selector: string): Locator {
  const element = document.querySelector(selector)
  if (!element) throw new Error(`records spec: no element matches ${selector}`)
  return page.elementLocator(element)
}

const base = { readonly: false, system: false }

export const STAGES = [
  { id: 'lead', title: 'Lead', color: 'grey' },
  { id: 'qualified', title: 'Qualified', color: 'blue' },
  { id: 'proposal', title: 'Proposal', color: 'yellow' },
  { id: 'won', title: 'Won', color: 'green' },
  { id: 'lost', title: 'Lost', color: 'red' },
] as const

export const ATTRS: RecordAttribute[] = [
  { id: 'name', slug: 'name', title: 'Deal', type: 'text', config: {}, ...base },
  { id: 'stage', slug: 'stage', title: 'Stage', type: 'status', config: { stages: STAGES.map((s) => ({ ...s })) }, ...base },
  { id: 'value', slug: 'value', title: 'Value', type: 'currency', config: { currency: 'EUR' }, ...base },
  { id: 'owner', slug: 'owner', title: 'Owner', type: 'member', config: {}, ...base },
  { id: 'company', slug: 'company', title: 'Company', type: 'record', config: { object: 'companies' }, ...base },
  { id: 'close', slug: 'close', title: 'Expected close', type: 'date', config: {}, ...base },
  { id: 'signed', slug: 'signed', title: 'Signed', type: 'checkbox', config: {}, ...base },
  { id: 'next', slug: 'next', title: 'Next step', type: 'text', config: {}, ...base },
  { id: 'summary', slug: 'summary', title: 'AI summary', type: 'ai', config: {}, readonly: true, system: false },
  { id: 'last', slug: 'last_interaction', title: 'Last interaction', type: 'date', config: {}, readonly: true, system: true },
  { id: 'knows', slug: 'who_knows_best', title: 'Who knows them best', type: 'member', config: {}, readonly: true, system: true },
]

export const MARA = { id: 'm-mara', title: 'Mara Lind' }
export const THEO = { id: 'm-theo', title: 'Theo Kaya' }

export const ROWS: RecordRow[] = [
  {
    id: 'd1',
    title: 'Kestrel rollout',
    values: { name: 'Kestrel rollout', stage: 'proposal', value: 48_000, owner: [MARA], company: [{ id: 'c1', title: 'Kestrel Analytics' }], close: '2027-01-20', signed: false, next: 'Send order form', summary: 'Rollout for 40 seats', last: '2026-12-14', knows: [MARA] },
  },
  {
    id: 'd2',
    title: 'Halden renewal',
    values: { name: 'Halden renewal', stage: 'won', value: 18_500, owner: [THEO], company: [{ id: 'c2', title: 'Halden Logistics' }], close: '2026-12-05', signed: true, next: null, last: null, knows: [] },
  },
  {
    id: 'd3',
    title: 'Vireo pilot',
    values: { name: 'Vireo pilot', stage: 'proposal', value: 36_000, owner: [MARA], company: [], close: null, signed: false, next: 'Security review' },
  },
  {
    id: 'd4',
    title: 'Brightwater starter',
    values: { name: 'Brightwater starter', stage: 'lead', value: 4_800, owner: [], company: [], close: '2027-02-14', signed: false, next: null },
  },
]

export const VIEWS: SavedView[] = [
  {
    id: 'v-all',
    name: 'All deals',
    kind: 'table',
    filters: [],
    sorts: [],
    groupBy: null,
    columns: [{ attribute: 'stage' }, { attribute: 'value' }, { attribute: 'owner' }, { attribute: 'close' }, { attribute: 'signed' }, { attribute: 'next' }],
    shared: true,
  },
  {
    id: 'v-pipeline',
    name: 'Pipeline',
    kind: 'board',
    filters: [],
    sorts: [],
    groupBy: 'stage',
    columns: [{ attribute: 'value' }, { attribute: 'owner' }],
    sumAttribute: 'value',
    shared: false,
  },
]

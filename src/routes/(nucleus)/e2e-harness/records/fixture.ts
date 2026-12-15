/**
 * Dev/e2e only: made-up People, Companies and Deals for the records UI preview (./+page.svelte). Every
 * name is invented; nothing here is read by the app.
 */
import type {
  AttributeSuggestion,
  MemberRef,
  RecordAttribute,
  RecordListEntry,
  RecordRow,
  RelatedGroup,
  SavedView,
  Stage,
  TimelineItem,
} from '$lib/components/records'

export type PreviewObject = 'people' | 'companies' | 'deals'

export const MEMBERS: MemberRef[] = [
  { id: 'm-mara', title: 'Mara Lind' },
  { id: 'm-jonas', title: 'Jonas Weber' },
  { id: 'm-sofia', title: 'Sofia Brandt' },
  { id: 'm-theo', title: 'Theo Kaya' },
]
const [mara, jonas, sofia, theo] = MEMBERS

const STRENGTH = [
  { id: 'very-strong', title: 'Very strong', color: 'green' },
  { id: 'strong', title: 'Strong', color: 'teal' },
  { id: 'good', title: 'Good', color: 'blue' },
  { id: 'weak', title: 'Weak', color: 'grey' },
] as const

const system = { readonly: true, system: true }
const plain = { readonly: false, system: false }

// ── companies ─────────────────────────────────────────────────────────────────────────────────
export const COMPANY_ATTRIBUTES: RecordAttribute[] = [
  { id: 'c-name', slug: 'name', title: 'Name', type: 'text', config: {}, ...plain },
  { id: 'c-domain', slug: 'domain', title: 'Domain', type: 'url', config: {}, ...plain },
  {
    id: 'c-industry',
    slug: 'industry',
    title: 'Industry',
    type: 'select',
    config: {
      options: [
        { id: 'software', title: 'Software', color: 'blue' },
        { id: 'energy', title: 'Energy', color: 'yellow' },
        { id: 'logistics', title: 'Logistics', color: 'orange' },
        { id: 'health', title: 'Health', color: 'teal' },
        { id: 'finance', title: 'Finance', color: 'purple' },
        { id: 'food', title: 'Food', color: 'green' },
        { id: 'media', title: 'Media', color: 'pink' },
      ],
    },
    ...plain,
  },
  { id: 'c-employees', slug: 'employees', title: 'Employees', type: 'number', config: {}, ...plain },
  { id: 'c-arr', slug: 'estimated_arr', title: 'Estimated ARR', type: 'currency', config: { currency: 'EUR' }, ...plain },
  { id: 'c-owner', slug: 'owner', title: 'Owner', type: 'member', config: {}, ...plain },
  { id: 'c-city', slug: 'city', title: 'City', type: 'text', config: {}, ...plain },
  { id: 'c-customer', slug: 'customer', title: 'Customer', type: 'checkbox', config: {}, ...plain },
  { id: 'c-summary', slug: 'summary', title: 'AI summary', type: 'ai', config: {}, readonly: true, system: false },
  { id: 'c-last', slug: 'last_interaction', title: 'Last interaction', type: 'date', config: {}, ...system },
  { id: 'c-strength', slug: 'connection_strength', title: 'Connection strength', type: 'select', config: { options: [...STRENGTH] }, ...system },
  { id: 'c-knows', slug: 'who_knows_best', title: 'Who knows them best', type: 'member', config: {}, ...system },
]

type CompanySeed = [id: string, name: string, domain: string, industry: string, employees: number, arr: number | null, owner: MemberRef, city: string, customer: boolean, last: string | null, strength: string | null, knows: MemberRef | null, summary: string | null]
const COMPANY_SEED: CompanySeed[] = [
  ['co-kestrel', 'Kestrel Analytics', 'kestrel-analytics.io', 'software', 140, 4_800_000, mara, 'Berlin', true, '2026-12-14', 'very-strong', mara, 'Product analytics for mid-size retailers; evaluating a team-wide rollout for Q1.'],
  ['co-nordlicht', 'Nordlicht Energie', 'nordlicht-energie.de', 'energy', 620, 38_000_000, jonas, 'Hamburg', false, '2026-12-09', 'strong', jonas, 'Regional utility moving its field service to one system.'],
  ['co-halden', 'Halden Logistics', 'halden.co', 'logistics', 85, 2_100_000, sofia, 'Rotterdam', true, '2026-12-11', 'good', sofia, null],
  ['co-brightwater', 'Brightwater Studios', 'brightwater.studio', 'media', 24, 900_000, theo, 'Lisbon', false, '2026-11-28', 'weak', theo, 'Small video studio; asked about pricing twice.'],
  ['co-vireo', 'Vireo Health', 'vireohealth.com', 'health', 310, 12_500_000, mara, 'Vienna', false, '2026-12-02', 'good', jonas, null],
  ['co-alder', 'Alder & Finch', 'alderfinch.com', 'finance', 48, 3_300_000, jonas, 'Zurich', true, '2026-12-13', 'strong', mara, 'Boutique advisory; uses the shared pipeline with two partners.'],
  ['co-quayside', 'Quayside Foods', 'quaysidefoods.co.uk', 'food', 1_200, 61_000_000, sofia, 'Bristol', false, null, null, null, null],
  ['co-lumen', 'Lumen Robotics', 'lumenrobotics.ai', 'software', 72, null, theo, 'Munich', false, '2026-12-12', 'good', theo, 'Warehouse robotics start-up, seed stage.'],
  ['co-pinecrest', 'Pinecrest Bank', 'pinecrest.bank', 'finance', 2_400, 140_000_000, mara, 'Frankfurt', false, '2026-10-30', 'weak', sofia, null],
  ['co-orbital', 'Orbital Paper Co.', 'orbitalpaper.com', 'media', 15, 400_000, jonas, 'Copenhagen', true, '2026-12-08', 'strong', jonas, 'Independent publisher; renewal due in March.'],
]

export const COMPANIES: RecordRow[] = COMPANY_SEED.map(([id, name, domain, industry, employees, arr, owner, city, customer, last, strength, knows, summary]) => ({
  id,
  title: name,
  values: {
    'c-name': name,
    'c-domain': domain,
    'c-industry': [industry],
    'c-employees': employees,
    'c-arr': arr,
    'c-owner': [owner],
    'c-city': city,
    'c-customer': customer,
    'c-summary': summary,
    'c-last': last,
    'c-strength': strength ? [strength] : [],
    'c-knows': knows ? [knows] : [],
  },
}))

const companyRef = (id: string) => {
  const c = COMPANIES.find((x) => x.id === id)
  if (!c) throw new Error(`fixture: no company ${id}`)
  return { id: c.id, title: c.title, image: null }
}

// ── people ────────────────────────────────────────────────────────────────────────────────────
export const PEOPLE_ATTRIBUTES: RecordAttribute[] = [
  { id: 'p-name', slug: 'name', title: 'Name', type: 'text', config: {}, ...plain },
  { id: 'p-email', slug: 'email', title: 'Email', type: 'email', config: {}, ...plain },
  { id: 'p-company', slug: 'company', title: 'Company', type: 'record', config: { object: 'companies' }, ...plain },
  { id: 'p-role', slug: 'job_title', title: 'Job title', type: 'text', config: {}, ...plain },
  { id: 'p-phone', slug: 'phone', title: 'Phone', type: 'phone', config: {}, ...plain },
  {
    id: 'p-tags',
    slug: 'tags',
    title: 'Tags',
    type: 'select',
    config: {
      multiple: true,
      options: [
        { id: 'decision', title: 'Decision maker', color: 'purple' },
        { id: 'champion', title: 'Champion', color: 'green' },
        { id: 'technical', title: 'Technical', color: 'blue' },
        { id: 'finance', title: 'Finance', color: 'yellow' },
        { id: 'event', title: 'Met at event', color: 'pink' },
      ],
    },
    ...plain,
  },
  { id: 'p-owner', slug: 'owner', title: 'Owner', type: 'member', config: {}, ...plain },
  { id: 'p-linkedin', slug: 'linkedin', title: 'LinkedIn', type: 'url', config: {}, ...plain },
  { id: 'p-newsletter', slug: 'newsletter', title: 'Newsletter', type: 'checkbox', config: {}, ...plain },
  { id: 'p-last', slug: 'last_interaction', title: 'Last interaction', type: 'date', config: {}, ...system },
  { id: 'p-strength', slug: 'connection_strength', title: 'Connection strength', type: 'select', config: { options: [...STRENGTH] }, ...system },
  { id: 'p-knows', slug: 'who_knows_best', title: 'Who knows them best', type: 'member', config: {}, ...system },
]

type PersonSeed = [id: string, name: string, email: string, company: string, role: string, phone: string, tags: string[], owner: MemberRef, newsletter: boolean, last: string, strength: string, knows: MemberRef]
const PEOPLE_SEED: PersonSeed[] = [
  ['pe-ines', 'Ines Hartmann', 'ines@kestrel-analytics.io', 'co-kestrel', 'Head of Operations', '+49 30 5550 1420', ['decision', 'champion'], mara, true, '2026-12-14', 'very-strong', mara],
  ['pe-lukas', 'Lukas Brenner', 'lukas.brenner@kestrel-analytics.io', 'co-kestrel', 'CTO', '+49 30 5550 1421', ['technical'], mara, false, '2026-12-10', 'strong', theo],
  ['pe-anouk', 'Anouk de Vries', 'anouk@halden.co', 'co-halden', 'Managing Director', '+31 10 555 0193', ['decision'], sofia, true, '2026-12-11', 'good', sofia],
  ['pe-felix', 'Felix Ohlsen', 'f.ohlsen@nordlicht-energie.de', 'co-nordlicht', 'Head of Field Service', '+49 40 5550 8812', ['champion', 'event'], jonas, false, '2026-12-09', 'strong', jonas],
  ['pe-carla', 'Carla Mendes', 'carla@brightwater.studio', 'co-brightwater', 'Producer', '+351 21 555 0177', ['event'], theo, true, '2026-11-28', 'weak', theo],
  ['pe-hanna', 'Hanna Gruber', 'hanna.gruber@vireohealth.com', 'co-vireo', 'COO', '+43 1 555 0102', ['decision', 'finance'], mara, false, '2026-12-02', 'good', jonas],
  ['pe-oliver', 'Oliver Finch', 'oliver@alderfinch.com', 'co-alder', 'Partner', '+41 44 555 0140', ['decision', 'champion'], jonas, true, '2026-12-13', 'very-strong', mara],
  ['pe-priya', 'Priya Raman', 'priya.raman@quaysidefoods.co.uk', 'co-quayside', 'Procurement Lead', '+44 117 555 0188', ['finance'], sofia, false, '2026-10-21', 'weak', sofia],
  ['pe-tobias', 'Tobias Lehner', 'tobias@lumenrobotics.ai', 'co-lumen', 'Founder & CEO', '+49 89 5550 3301', ['decision', 'technical'], theo, true, '2026-12-12', 'good', theo],
  ['pe-mia', 'Mia Schulte', 'mia.schulte@pinecrest.bank', 'co-pinecrest', 'VP Digital', '+49 69 5550 7720', ['technical'], mara, false, '2026-10-30', 'weak', sofia],
  ['pe-jens', 'Jens Ørsted', 'jens@orbitalpaper.com', 'co-orbital', 'Publisher', '+45 33 55 01 09', ['champion'], jonas, true, '2026-12-08', 'strong', jonas],
  ['pe-elena', 'Elena Rossi', 'elena.rossi@vireohealth.com', 'co-vireo', 'IT Manager', '+43 1 555 0117', ['technical', 'event'], mara, true, '2026-11-19', 'good', mara],
  ['pe-sam', 'Sam Whitaker', 'sam@halden.co', 'co-halden', 'Fleet Planner', '+31 10 555 0150', [], sofia, false, '2026-12-03', 'good', sofia],
  ['pe-noor', 'Noor Haddad', 'noor@kestrel-analytics.io', 'co-kestrel', 'Finance Manager', '+49 30 5550 1433', ['finance'], mara, false, '2026-12-01', 'good', mara],
]

const slugOf = (name: string) => name.toLowerCase().normalize('NFD').replace(/[^a-z ]/g, '').replace(/ /g, '-')

export const PEOPLE: RecordRow[] = PEOPLE_SEED.map(([id, name, email, company, role, phone, tags, owner, newsletter, last, strength, knows]) => ({
  id,
  title: name,
  values: {
    'p-name': name,
    'p-email': email,
    'p-company': [companyRef(company)],
    'p-role': role,
    'p-phone': phone,
    'p-tags': tags,
    'p-owner': [owner],
    'p-linkedin': `linkedin.com/in/${slugOf(name)}`,
    'p-newsletter': newsletter,
    'p-last': last,
    'p-strength': [strength],
    'p-knows': [knows],
  },
}))

// ── deals ─────────────────────────────────────────────────────────────────────────────────────
export const DEAL_STAGES: Stage[] = [
  { id: 'lead', title: 'Lead', color: 'grey' },
  { id: 'qualified', title: 'Qualified', color: 'blue' },
  { id: 'proposal', title: 'Proposal', color: 'yellow' },
  { id: 'won', title: 'Won', color: 'green' },
  { id: 'lost', title: 'Lost', color: 'red' },
]

export const DEAL_ATTRIBUTES: RecordAttribute[] = [
  { id: 'd-name', slug: 'name', title: 'Deal', type: 'text', config: {}, ...plain },
  { id: 'd-stage', slug: 'stage', title: 'Stage', type: 'status', config: { stages: DEAL_STAGES }, ...plain },
  { id: 'd-value', slug: 'value', title: 'Value', type: 'currency', config: { currency: 'EUR' }, ...plain },
  { id: 'd-company', slug: 'company', title: 'Company', type: 'record', config: { object: 'companies' }, ...plain },
  { id: 'd-owner', slug: 'owner', title: 'Owner', type: 'member', config: {}, ...plain },
  { id: 'd-close', slug: 'close_date', title: 'Expected close', type: 'date', config: {}, ...plain },
  { id: 'd-probability', slug: 'probability', title: 'Probability %', type: 'number', config: {}, ...plain },
  { id: 'd-next', slug: 'next_step', title: 'Next step', type: 'text', config: {}, ...plain },
  { id: 'd-signed', slug: 'contract_signed', title: 'Contract signed', type: 'checkbox', config: {}, ...plain },
]

type DealSeed = [id: string, name: string, stage: string, value: number, company: string, owner: MemberRef, close: string, probability: number, next: string | null, signed: boolean]
const DEAL_SEED: DealSeed[] = [
  ['de-1', 'Kestrel: team rollout', 'proposal', 48_000, 'co-kestrel', mara, '2027-01-20', 60, 'Send revised order form', false],
  ['de-2', 'Nordlicht field service', 'qualified', 120_000, 'co-nordlicht', jonas, '2027-03-31', 35, 'Workshop with operations', false],
  ['de-3', 'Halden renewal 2027', 'won', 18_500, 'co-halden', sofia, '2026-12-05', 100, null, true],
  ['de-4', 'Brightwater starter', 'lead', 4_800, 'co-brightwater', theo, '2027-02-14', 10, 'Intro call', false],
  ['de-5', 'Vireo pilot', 'qualified', 36_000, 'co-vireo', mara, '2027-02-28', 40, 'Security questionnaire', false],
  ['de-6', 'Alder & Finch expansion', 'proposal', 22_000, 'co-alder', jonas, '2027-01-10', 70, 'Partner sign-off', false],
  ['de-7', 'Quayside procurement', 'lead', 95_000, 'co-quayside', sofia, '2027-05-30', 5, 'Find the budget owner', false],
  ['de-8', 'Lumen seed package', 'won', 9_600, 'co-lumen', theo, '2026-11-30', 100, null, true],
  ['de-9', 'Pinecrest digital desk', 'lost', 210_000, 'co-pinecrest', mara, '2026-11-15', 0, null, false],
  ['de-10', 'Orbital renewal', 'proposal', 6_200, 'co-orbital', jonas, '2027-03-01', 80, 'Confirm seat count', false],
  ['de-11', 'Kestrel analytics add-on', 'lead', 12_000, 'co-kestrel', mara, '2027-04-15', 15, null, false],
  ['de-12', 'Vireo clinics wave 2', 'lead', 54_000, 'co-vireo', theo, '2027-06-30', 10, 'Wait for pilot results', false],
]

export const DEALS: RecordRow[] = DEAL_SEED.map(([id, name, stage, value, company, owner, close, probability, next, signed]) => ({
  id,
  title: name,
  subtitle: null,
  values: {
    'd-name': name,
    'd-stage': stage,
    'd-value': value,
    'd-company': [companyRef(company)],
    'd-owner': [owner],
    'd-close': close,
    'd-probability': probability,
    'd-next': next,
    'd-signed': signed,
  },
}))

// ── views ─────────────────────────────────────────────────────────────────────────────────────
export const VIEWS: Record<PreviewObject, SavedView[]> = {
  people: [
    {
      id: 'v-people-all',
      name: 'All people',
      kind: 'table',
      filters: [],
      sorts: [],
      groupBy: null,
      columns: [
        { attribute: 'p-email', width: 240 },
        { attribute: 'p-company', width: 190 },
        { attribute: 'p-role' },
        { attribute: 'p-tags', width: 220 },
        { attribute: 'p-owner', width: 150 },
        { attribute: 'p-last', width: 150 },
        { attribute: 'p-strength', width: 160 },
        { attribute: 'p-phone', width: 170 },
        { attribute: 'p-newsletter', width: 120 },
      ],
      shared: true,
    },
    {
      id: 'v-people-decision',
      name: 'Decision makers',
      kind: 'table',
      filters: [{ attribute: 'p-tags', operator: 'is_any_of', value: ['decision'] }],
      sorts: [{ attribute: 'p-last', direction: 'desc' }],
      groupBy: null,
      columns: [{ attribute: 'p-company', width: 190 }, { attribute: 'p-role' }, { attribute: 'p-last', width: 150 }, { attribute: 'p-knows', width: 170 }],
      shared: false,
    },
  ],
  companies: [
    {
      id: 'v-companies-all',
      name: 'All companies',
      kind: 'table',
      filters: [],
      sorts: [{ attribute: 'c-name', direction: 'asc' }],
      groupBy: null,
      columns: [
        { attribute: 'c-domain', width: 200 },
        { attribute: 'c-industry', width: 150 },
        { attribute: 'c-employees', width: 120 },
        { attribute: 'c-arr', width: 150 },
        { attribute: 'c-owner', width: 150 },
        { attribute: 'c-city', width: 140 },
        { attribute: 'c-last', width: 150 },
        { attribute: 'c-customer', width: 110 },
        { attribute: 'c-summary', width: 320 },
      ],
      shared: true,
    },
  ],
  deals: [
    {
      id: 'v-deals-pipeline',
      name: 'Pipeline',
      kind: 'board',
      filters: [],
      sorts: [],
      groupBy: 'd-stage',
      columns: [{ attribute: 'd-value' }, { attribute: 'd-company' }, { attribute: 'd-close' }, { attribute: 'd-owner' }],
      sumAttribute: 'd-value',
      shared: true,
    },
    {
      id: 'v-deals-all',
      name: 'All deals',
      kind: 'table',
      filters: [],
      sorts: [{ attribute: 'd-value', direction: 'desc' }],
      groupBy: 'd-stage',
      columns: [
        { attribute: 'd-stage', width: 140 },
        { attribute: 'd-value', width: 130 },
        { attribute: 'd-company', width: 200 },
        { attribute: 'd-owner', width: 150 },
        { attribute: 'd-close', width: 150 },
        { attribute: 'd-probability', width: 130 },
        { attribute: 'd-next', width: 240 },
        { attribute: 'd-signed', width: 140 },
      ],
      shared: true,
    },
  ],
}

export const ATTRIBUTES: Record<PreviewObject, RecordAttribute[]> = { people: PEOPLE_ATTRIBUTES, companies: COMPANY_ATTRIBUTES, deals: DEAL_ATTRIBUTES }
export const TITLE_ATTRIBUTE: Record<PreviewObject, string> = { people: 'p-name', companies: 'c-name', deals: 'd-name' }

// ── a record's page ───────────────────────────────────────────────────────────────────────────
/** Activity of any record, made up from its title (the preview shows the same shape for each). */
export function timelineOf(title: string): TimelineItem[] {
  return [
    { id: 't1', kind: 'mail', at: '2026-12-15T09:12:00+01:00', title: `Re: Rollout plan for ${title}`, by: 'Ines Hartmann', detail: 'Thanks for the revised order form. Legal has one question about the data processing terms; can we talk Thursday?', href: '#' },
    { id: 't2', kind: 'stage', at: '2026-12-15T08:40:00+01:00', title: 'Moved to Proposal', by: 'Mara Lind', detail: 'Qualified → Proposal' },
    { id: 't3', kind: 'meeting', at: '2026-12-14T15:00:00+01:00', title: 'Rollout workshop', by: 'Mara Lind', detail: 'With Ines Hartmann, Lukas Brenner · 45 min', href: '#' },
    { id: 't4', kind: 'call', at: '2026-12-14T11:20:00+01:00', title: 'Pricing call', by: 'Jonas Weber', detail: '12 min · outbound' },
    { id: 't5', kind: 'note', at: '2026-12-10T17:05:00+01:00', title: 'Procurement needs two quotes', by: 'Mara Lind', detail: 'Noor confirmed the budget sits with Operations, not IT.' },
    { id: 't6', kind: 'task', at: '2026-12-09T10:00:00+01:00', title: 'Send security questionnaire', by: 'Theo Kaya' },
    { id: 't7', kind: 'mail', at: '2026-12-02T14:31:00+01:00', title: 'Intro: eigenEnterprise × ' + title, by: 'Mara Lind', href: '#' },
  ]
}

export const LIST_ENTRIES: RecordListEntry[] = [
  { id: 'l-pipeline', title: 'Sales pipeline', stage: DEAL_STAGES[2], href: '#' },
  { id: 'l-q1', title: 'Q1 expansion targets', stage: { id: 'shortlist', title: 'Shortlist', color: 'purple' }, href: '#' },
  { id: 'l-events', title: 'Berlin meetup 2026', stage: null },
]

export function relatedOf(companyId: string): RelatedGroup[] {
  return [
    {
      id: 'people',
      title: 'People',
      records: PEOPLE.filter((p) => (p.values['p-company'] as { id: string }[])[0]?.id === companyId).map((p) => ({ id: p.id, title: p.title, subtitle: p.values['p-role'] as string, href: `?show=record&object=people&id=${p.id}` })),
    },
    {
      id: 'deals',
      title: 'Deals',
      records: DEALS.filter((d) => (d.values['d-company'] as { id: string }[])[0]?.id === companyId).map((d) => ({ id: d.id, title: d.title, href: `?show=record&object=deals&id=${d.id}` })),
    },
  ]
}

export const SUGGESTIONS: Record<PreviewObject, AttributeSuggestion[]> = {
  companies: [
    { attribute: 'c-employees', value: 165, source: 'From the signature of Ines Hartmann’s email, 15 Dec' },
    { attribute: 'c-city', value: 'Berlin-Kreuzberg', source: 'From the company’s imprint page' },
  ],
  people: [{ attribute: 'p-role', value: 'VP Operations', source: 'From her email signature, 15 Dec' }],
  deals: [{ attribute: 'd-close', value: '2027-01-31', source: 'From the call on 14 Dec' }],
}

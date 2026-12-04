import type { WikiSection } from './types'
import { renderPage, slugPart } from './markdown'

/**
 * Role and person pages, built by CODE ONLY (plan/phase-brain-wiki.md §3.1, owner 2026-12-03):
 * from the org chart (title = the role, accountabilities, reports-to) and the member's own profile
 * (name). No model text, no activity: a person page holds what a CV or the org chart shows and
 * changes only when the profile does. Fields the profile does not have (skills, education,
 * contact details) are not invented.
 */

export type WikiOrgPerson = {
  userId: string
  name: string
  kind: 'human' | 'coworker'
  /** The org-chart title (position); null = none set. */
  title: string | null
  accountabilities: string[]
  reportsToUserIds: string[]
}

export type CodeBuiltPage = {
  slug: string
  kind: 'person' | 'role'
  title: string
  indexLine: string
  body: string
  entityKey: string
}

const roleSlug = (title: string) => `role/${slugPart(title)}`

/** One page per human (person) and per org-chart title (role), deterministic for the same input. */
export function buildPeoplePages(people: readonly WikiOrgPerson[]): CodeBuiltPage[] {
  const named = people.filter((p) => p.name.trim() !== '')
  const humans = [...named.filter((p) => p.kind === 'human')].sort((a, b) => a.userId.localeCompare(b.userId))
  const personSlug = new Map<string, string>()
  const taken = new Set<string>()
  for (const h of humans) {
    const base = `person/${safePart(h.name, h.userId)}`
    let slug = base
    for (let n = 2; taken.has(slug); n += 1) slug = `${base}-${n}`
    taken.add(slug)
    personSlug.set(h.userId, slug)
  }
  const holderRef = (p: WikiOrgPerson) => (personSlug.has(p.userId) ? `[[${personSlug.get(p.userId)}]]` : `${p.name.trim()} (AI co-worker)`)

  const roles = new Map<string, { title: string; holders: WikiOrgPerson[] }>()
  for (const p of named) {
    const title = p.title?.trim()
    if (!title) continue
    const slug = roleSlug(title)
    const role = roles.get(slug) ?? { title, holders: [] }
    role.holders.push(p)
    roles.set(slug, role)
  }

  const pages: CodeBuiltPage[] = []
  for (const h of humans) {
    const slug = personSlug.get(h.userId)!
    const facts = [`- Name: ${h.name.trim()}`]
    const title = h.title?.trim()
    if (title) facts.push(`- Position: [[${roleSlug(title)}]]`)
    const managers = h.reportsToUserIds.map((id) => named.find((p) => p.userId === id)).filter((p): p is WikiOrgPerson => !!p)
    if (managers.length) facts.push(`- Reports to: ${managers.map(holderRef).join(', ')}`)
    const sections: WikiSection[] = [{ anchor: 'profile', heading: 'Profile', text: facts.join('\n'), cites: [`profile:${h.userId}`] }]
    pages.push({
      slug,
      kind: 'person',
      title: h.name.trim(),
      indexLine: title ? `${h.name.trim()}, ${title}.` : `${h.name.trim()}.`,
      body: renderPage(h.name.trim(), sections),
      entityKey: `person:${h.userId}`,
    })
  }
  for (const [slug, role] of [...roles.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const holders = [...role.holders].sort((a, b) => a.userId.localeCompare(b.userId))
    const sections: WikiSection[] = [
      { anchor: 'holders', heading: 'Holders', text: holders.map((p) => `- ${holderRef(p)}`).join('\n'), cites: ['org-chart'] },
    ]
    const duties = [...new Set(holders.flatMap((p) => p.accountabilities.map((a) => a.trim()).filter(Boolean)))]
    if (duties.length) sections.push({ anchor: 'accountabilities', heading: 'Accountabilities', text: duties.map((d) => `- ${d}`).join('\n'), cites: ['org-chart'] })
    pages.push({
      slug,
      kind: 'role',
      title: role.title,
      indexLine: `${role.title}: held by ${holders.map((p) => p.name.trim()).join(', ')}.`,
      body: renderPage(role.title, sections),
      entityKey: `role:${slug.slice('role/'.length)}`,
    })
  }
  return pages
}

function safePart(name: string, userId: string): string {
  try {
    return slugPart(name)
  } catch {
    // A name with no ascii letters (e.g. only CJK): the id keeps the slug unique and stable.
    return slugPart(userId)
  }
}

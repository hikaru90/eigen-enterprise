import type { SkillHead } from './store'
import { m } from '$lib/paraglide/messages.js'
import type { Locale } from '$lib/paraglide/runtime'
import type { InboxSourceItem } from '$lib/server/notifications/inbox'

/** Skills colleagues suggest for the whole company, in the bell of the owner and admins until one decides. */
export function suggestedItems(skills: readonly SkillHead[], me: string, nameOf: (userId: string) => string | null, locale?: Locale): InboxSourceItem[] {
  return skills
    .filter((s) => s.audience === 'proposed' && s.userId !== me)
    .map((s) => {
      const name = nameOf(s.userId)
      return {
        key: `module:skills:${s.id}:${s.updatedAt.toISOString()}`,
        kind: 'module' as const,
        title: name ? m.bell_skill_suggested({ name }, { locale }) : m.bell_skill_suggested_hidden({}, { locale }),
        detail: s.name,
        href: `/settings/skills?skill=${s.id}`,
        at: s.updatedAt.toISOString(),
      }
    })
}

export async function suggestedSkillItems(userId: string): Promise<InboxSourceItem[]> {
  // Row security: only the owner and admins read a colleague's suggestion.
  const skills = (await (await import('./store')).liveSkillStore.list(userId)).filter((s) => s.audience === 'proposed' && s.userId !== userId)
  if (skills.length === 0) return []
  const [{ peopleFor }, { memberUiLocale }] = await Promise.all([import('$lib/server/secrets/vault'), import('$lib/server/members/language-db')])
  const [people, locale] = await Promise.all([peopleFor(userId), memberUiLocale(userId)])
  return suggestedItems(skills, userId, (id) => people.find((p) => p.id === id)?.name ?? null, locale)
}

import { and, eq } from 'drizzle-orm'
import type { DashboardPort } from '$lib/kernel/dashboard-tools'
import { DEFAULT_SECTION_PREFS, parseSectionPrefs, type SectionPrefs } from '$lib/dashboard/sections'
import { appKernel } from '$lib/server/boot'
import { getDb } from '$lib/server/db'
import { dashboardDone, userPreference } from '$lib/server/db/schema'
import { buildInbox } from './inbox'

/** The person's section choice; no preference row yet = every section, in sidebar order. */
export async function getSectionPrefs(userId: string): Promise<SectionPrefs> {
  const [row] = await getDb()
    .select({ sections: userPreference.dashboardSections })
    .from(userPreference)
    .where(eq(userPreference.userId, userId))
    .limit(1)
  if (!row) return DEFAULT_SECTION_PREFS
  const parsed = parseSectionPrefs(row.sections)
  if (!parsed.ok) throw new Error(`user_preference.dashboard_sections for ${userId}: ${parsed.error}`)
  return parsed.prefs
}

export async function saveSectionPrefs(userId: string, prefs: SectionPrefs): Promise<void> {
  await getDb()
    .insert(userPreference)
    .values({ userId, dashboardSections: prefs })
    .onConflictDoUpdate({ target: userPreference.userId, set: { dashboardSections: prefs, updatedAt: new Date() } })
}

/** The Needs-you items the person ticked off (wish 10323d4d): `<kind>:<id>` keys. */
export async function getDoneKeys(userId: string): Promise<string[]> {
  const rows = await getDb().select({ key: dashboardDone.itemKey }).from(dashboardDone).where(eq(dashboardDone.userId, userId))
  return rows.map((r) => r.key)
}

/** The live port behind dashboard.inbox, dashboard.sections and dashboard.set_sections. */
export const liveDashboardPort: DashboardPort = {
  inbox: async (ctx) => {
    const kernel = await appKernel()
    return buildInbox({
      now: () => new Date(),
      admin: ctx.principal.roles.includes('admin'),
      active: async (id) => await kernel.activations.get(id),
      // Each section through the module's own read tool, as the caller (what they may see).
      run: async <T,>(tool: string, input: unknown) => (await kernel.registry.execute(tool, input, ctx)) as T,
    })
  },
  sections: getSectionPrefs,
  setSections: saveSectionPrefs,
  doneKeys: getDoneKeys,
  markDone: async (userId, key) => {
    await getDb().insert(dashboardDone).values({ userId, itemKey: key }).onConflictDoNothing()
  },
  undoDone: async (userId, key) => {
    await getDb().delete(dashboardDone).where(and(eq(dashboardDone.userId, userId), eq(dashboardDone.itemKey, key)))
  },
}

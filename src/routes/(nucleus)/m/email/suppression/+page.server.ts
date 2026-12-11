import type { Actions, PageServerLoad } from './$types'
import { SUPPRESSION_REASONS, type SuppressionReason } from '$lib/server/db/email.schema'
import { emailPlatform } from '../../../../../lib/core-modules/email/platform/service'
import { act, field, requireAdmin, requireMember } from '../access.server'

const PAGE = 50

/**
 * Email › Suppression: addresses never mailed again (bounced, marked as spam, or added by hand) — how many per
 * reason, filtered by reason and address, a page at a time; admins add one, paste many (Owlery's bulk add) or
 * remove one.
 */
export const load: PageServerLoad = async ({ locals, url }) => {
  await requireMember(locals)
  const q = url.searchParams.get('q')?.trim() || undefined
  const rawReason = url.searchParams.get('reason') ?? ''
  const reason = (SUPPRESSION_REASONS as readonly string[]).includes(rawReason) ? (rawReason as SuppressionReason) : undefined
  const page = Math.max(1, Math.floor(Number(url.searchParams.get('page')) || 1))
  const store = emailPlatform().store
  const [result, stats] = await Promise.all([
    store.suppressionPage({ ...(q ? { search: q } : {}), ...(reason ? { reason } : {}), limit: PAGE, offset: (page - 1) * PAGE }),
    store.suppressionStats(),
  ])
  return {
    q: q ?? '',
    reason: reason ?? '',
    page,
    pages: Math.max(1, Math.ceil(result.total / PAGE)),
    total: result.total,
    stats,
    suppressions: result.rows.map((r) => ({
      email: r.email,
      reason: r.reason,
      source: r.source,
      createdAt: r.createdAt.toISOString(),
    })),
  }
}

export const actions: Actions = {
  add: async ({ locals, request }) => {
    const me = await requireAdmin(locals)
    const email = field(await request.formData(), 'email')
    return act('add', 'Adding an address to the suppression list', async () => ({
      email: (await emailPlatform().suppress(email, me.userId)).email,
    }))
  },
  addMany: async ({ locals, request }) => {
    const me = await requireAdmin(locals)
    const raw = field(await request.formData(), 'emails')
    // One address per line, or separated by commas, semicolons or spaces (a pasted column or list).
    const emails = raw.split(/[\s,;]+/).filter((e) => e.length > 0)
    return act('addMany', 'Adding many addresses to the suppression list', async () => emailPlatform().suppressMany(emails, me.userId))
  },
  remove: async ({ locals, request }) => {
    await requireAdmin(locals)
    const email = field(await request.formData(), 'email')
    return act('remove', 'Removing an address from the suppression list', async () => {
      await emailPlatform().unsuppress(email)
      return { email }
    })
  },
}

import type { RequestEvent } from '@sveltejs/kit'
import { randomUUID } from 'node:crypto'
import { fail } from '@sveltejs/kit'
import type { AiCreditView } from '$lib/ai-usage/credit'
import type { AiMonthlyLimitView } from '$lib/kernel/ai-monthly-limit-tools'
import { KernelError } from '$lib/kernel/errors'
import { m } from '$lib/paraglide/messages.js'
import { getUserRole, isAdminRole, kernelRolesFor } from '$lib/server/auth/user-role'
import { appKernel } from '$lib/server/boot'
import { ownerRun } from '$lib/server/website/owner-run'

/** Settings › AI, "Monthly AI limit": a client of settings.ai_monthly_limit_get / _set, for owner and admins (others: null). */
export async function loadAiMonthlyLimit(userId: string): Promise<AiMonthlyLimitView | null> {
  const role = await getUserRole(userId)
  if (!role || !isAdminRole(role)) return null
  const kernel = await appKernel()
  return (await kernel.registry.execute(
    'settings.ai_monthly_limit_get',
    {},
    { principal: { id: userId, kind: 'human', roles: kernelRolesFor(role) }, requestId: randomUUID() },
  )) as AiMonthlyLimitView
}

/** Settings › AI, "AI credit": what settings.ai_credit_get says, for owner and admins (others: null). */
export async function loadAiCredit(userId: string): Promise<AiCreditView | null> {
  const role = await getUserRole(userId)
  if (!role || !isAdminRole(role)) return null
  const kernel = await appKernel()
  const r = (await kernel.registry.execute('settings.ai_credit_get', {}, { principal: { id: userId, kind: 'human', roles: kernelRolesFor(role) }, requestId: randomUUID() })) as { credit: AiCreditView | null }
  return r.credit
}

export async function setAiMonthlyLimitAction(event: RequestEvent) {
  const user = event.locals.user
  if (!user) return fail(401, { limitMessage: m.settings_ai_limit_admins_only() })
  if (!isAdminRole(await getUserRole(user.id))) return fail(403, { limitMessage: m.settings_ai_limit_admins_only() })
  const text = ((await event.request.formData()).get('limitEur')?.toString() ?? '').trim()
  // On a hosted plan 0 says what leaving it empty says: no budget, AI off.
  const off = text === '' || (Number(text) === 0 && (await loadAiMonthlyLimit(user.id))?.budgetRequired === true)
  const value = off ? null : Number(text)
  if (value !== null && !(Number.isFinite(value) && value > 0)) return fail(400, { limitMessage: m.settings_ai_limit_invalid() })
  try {
    await ownerRun<AiMonthlyLimitView>({ id: user.id }, 'settings.ai_monthly_limit_set', { limit_eur: value })
    return { limitMessage: m.settings_ai_limit_saved() }
  } catch (err) {
    if (err instanceof KernelError && err.code === 'invalid_input') return fail(400, { limitMessage: m.settings_ai_limit_invalid() })
    throw err
  }
}

import type { RequestEvent } from '@sveltejs/kit'
import { randomUUID } from 'node:crypto'
import { fail } from '@sveltejs/kit'
import type { AiReplyBudgetView } from '$lib/kernel/ai-reply-budget-tools'
import { KernelError } from '$lib/kernel/errors'
import { m } from '$lib/paraglide/messages.js'
import { getUserRole, isAdminRole, kernelRolesFor } from '$lib/server/auth/user-role'
import { appKernel } from '$lib/server/boot'
import { ownerRun } from '$lib/server/website/owner-run'

/** Settings › AI, "Most one answer may cost": a client of settings.ai_reply_budget_get / _set, for owner and admins (others: null). */
export async function loadAiReplyBudget(userId: string): Promise<AiReplyBudgetView | null> {
  const role = await getUserRole(userId)
  if (!role || !isAdminRole(role)) return null
  const kernel = await appKernel()
  return (await kernel.registry.execute(
    'settings.ai_reply_budget_get',
    {},
    { principal: { id: userId, kind: 'human', roles: kernelRolesFor(role) }, requestId: randomUUID() },
  )) as AiReplyBudgetView
}

export async function setAiReplyBudgetAction(event: RequestEvent) {
  const user = event.locals.user
  if (!user) return fail(401, { replyBudgetMessage: m.settings_ai_reply_budget_admins_only() })
  if (!isAdminRole(await getUserRole(user.id))) return fail(403, { replyBudgetMessage: m.settings_ai_reply_budget_admins_only() })
  const text = ((await event.request.formData()).get('amount')?.toString() ?? '').trim()
  const amount = text === '' ? Number.NaN : Number(text)
  if (!(Number.isFinite(amount) && amount > 0)) return fail(400, { replyBudgetMessage: m.settings_ai_reply_budget_invalid() })
  try {
    await ownerRun<AiReplyBudgetView>({ id: user.id }, 'settings.ai_reply_budget_set', { amount })
    return { replyBudgetMessage: m.settings_ai_reply_budget_saved() }
  } catch (err) {
    if (err instanceof KernelError && err.code === 'invalid_input') return fail(400, { replyBudgetMessage: m.settings_ai_reply_budget_invalid() })
    throw err
  }
}

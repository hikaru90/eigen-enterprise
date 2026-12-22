import type { Actions, RequestEvent } from '@sveltejs/kit'
import { fail, redirect } from '@sveltejs/kit'
import { and, eq } from 'drizzle-orm'
import { EIGEN_INFERENCE } from '$lib/ai/eigen-inference'
import { isUserAdmin } from '$lib/server/auth/user-role'
import { decryptTenantValue } from '$lib/server/crypto/tenant-encryption'
import { getDb } from '$lib/server/db'
import { llmProviderConfig, llmActiveProvider } from '$lib/server/db/schema'
import {
  CompanyAiInputError,
  readCompanyAiView,
  setCompanySlotModel,
  setCompanyTtsVoice,
  setCompanyUseEigenInference,
} from '$lib/server/llm/company-ai-settings'
import { companyOwnerId } from '$lib/server/llm/company-provider'
import { saveProviderConfig } from '$lib/server/llm/save-provider-config'
import { speechModelStatuses } from '$lib/server/llm/speech-models'
import { speechToTextReadiness } from '$lib/server/llm/speech-readiness'
import { BYOK_ENDPOINT_PROVIDER } from '$lib/server/llm/types'
import { isByokUiEnabled } from '$lib/server/settings/byok-ui'
import { loadAiCredit, loadAiMonthlyLimit, setAiMonthlyLimitAction } from '$lib/server/settings/ai-monthly-limit-page'
import { loadAiReplyBudget, setAiReplyBudgetAction } from '$lib/server/settings/ai-reply-budget-page'
import { loadMemberAiCap, setMemberAiCapAction } from '$lib/server/settings/member-ai-cap-page'

export function getSafeErrorMessage(error: unknown, fallback: string) {
  if (error instanceof Error) return error.message || fallback
  if (typeof error === 'object' && error !== null && 'message' in error) {
    const msg = (error as { message?: unknown }).message
    if (typeof msg === 'string' && msg.trim().length > 0) return msg
  }
  return fallback
}

export async function loadLlmSettingsPage(event: RequestEvent) {
  if (!event.locals.user) {
    throw redirect(302, '/login')
  }

  const userId = event.locals.user.id
  const [isAdmin, ownerId, ai, memberAiCap, aiMonthlyLimit, aiCredit, aiReplyBudget] = await Promise.all([
    isUserAdmin(userId),
    companyOwnerId(),
    readCompanyAiView(),
    loadMemberAiCap(userId),
    loadAiMonthlyLimit(userId),
    loadAiCredit(userId),
    loadAiReplyBudget(userId),
  ])

  const [activeRow] = await getDb()
    .select({ provider: llmActiveProvider.provider })
    .from(llmActiveProvider)
    .where(eq(llmActiveProvider.userId, userId))
    .limit(1)
  const activeProvider = activeRow?.provider ?? BYOK_ENDPOINT_PROVIDER

  const [endpointRow] = await getDb()
    .select()
    .from(llmProviderConfig)
    .where(
      and(eq(llmProviderConfig.userId, userId), eq(llmProviderConfig.provider, BYOK_ENDPOINT_PROVIDER)),
    )
    .limit(1)
  const endpointApiKey = endpointRow?.apiKeyEncrypted
    ? await decryptTenantValue({
        userId,
        table: 'llm_provider_config',
        column: 'api_key',
        ciphertext: endpointRow.apiKeyEncrypted,
      })
    : (endpointRow?.apiKey ?? '')
  const endpointConfigured = Boolean(endpointRow?.baseUrl?.trim() && endpointApiKey.trim())

  // On the own key: whether its endpoint lists the speech models (speech-models.ts). On
  // eigenInference no speech model is named (wish 60bd7be2): their health is the hosting's to watch.
  const dictation = await speechToTextReadiness(userId)
  const speechModelStatus = !ai.useEigenInference && ai.slots.length > 0 ? speechModelStatuses(ai) : []

  return {
    isAdmin,
    /** Owners and admins switch eigenInference and pick the slot models (company settings). */
    canManageAi: isAdmin,
    /** The company's own keys live on the owner's account: only the owner manages them. */
    isOwner: ownerId === userId,
    /** Settings → AI (CB1): the switch, the slots, the install's embedding model. */
    // On eigenInference the provider is not named (wish 60bd7be2).
    ai: ai.useEigenInference ? { ...ai, providerLabel: EIGEN_INFERENCE, slots: [], embeddingModel: null } : ai,
    byokConfigured: endpointConfigured,
    activeProvider,
    /** Daily AI cap per member (DC3): the cap and the person's own usage today (settings.my_ai_usage). */
    memberAiCap,
    /** The company's monthly eigenInference limit (owner and admins; null for others). */
    aiMonthlyLimit,
    /** The company's prepaid AI credit on a hosted plan (owner and admins; null for others and where there is none). */
    aiCredit,
    /** The company brain's budget per question: the most one answer may cost (owner and admins; null for others). */
    aiReplyBudget,
    /** Whether dictation can work on the company's source, and each speech model's endpoints. */
    speech: { dictation, models: speechModelStatus, providerLabel: ai.useEigenInference ? EIGEN_INFERENCE : null },
    /** Bring your own key: one endpoint + key (Settings → AI provider → Advanced). */
    endpoint: {
      configured: endpointConfigured,
      active: activeProvider === BYOK_ENDPOINT_PROVIDER,
      baseUrl: endpointRow?.baseUrl ?? '',
      apiKey: endpointApiKey,
    },
  }
}

export const llmSettingsActions: Actions = {
  setMemberAiCap: setMemberAiCapAction,
  setAiMonthlyLimit: setAiMonthlyLimitAction,
  setAiReplyBudget: setAiReplyBudgetAction,

  setEigenInference: async (event) => {
    if (!event.locals.user) return fail(401, { aiMessage: 'You must be signed in.' })
    if (!(await isUserAdmin(event.locals.user.id))) {
      return fail(403, { aiMessage: 'Only owners and admins change the company’s AI.' })
    }
    const on = (await event.request.formData()).get('on') === 'true'
    await setCompanyUseEigenInference(on, event.locals.user.id)
    return { aiMessage: on ? 'The company runs on eigenInference.' : 'The company runs on its own key.' }
  },

  setSlot: async (event) => {
    if (!event.locals.user) return fail(401, { slotMessage: 'You must be signed in.' })
    if (!(await isUserAdmin(event.locals.user.id))) {
      return fail(403, { slotMessage: 'Only owners and admins choose the company’s models.' })
    }
    const formData = await event.request.formData()
    const slot = formData.get('slot')?.toString() ?? ''
    const model = formData.get('model')?.toString() ?? ''
    try {
      await setCompanySlotModel(slot, model, event.locals.user.id)
      return { slotMessage: `Saved: ${model}.` }
    } catch (error) {
      if (error instanceof CompanyAiInputError) return fail(400, { slotMessage: error.message })
      throw error
    }
  },

  setTtsVoice: async (event) => {
    if (!event.locals.user) return fail(401, { slotMessage: 'You must be signed in.' })
    if (!(await isUserAdmin(event.locals.user.id))) {
      return fail(403, { slotMessage: 'Only owners and admins choose the company’s models.' })
    }
    const voice = (await event.request.formData()).get('voice')?.toString() ?? ''
    await setCompanyTtsVoice(voice, event.locals.user.id)
    return { slotMessage: `Saved: ${voice}.` }
  },

  saveLlmConfig: async (event) => {
    if (!event.locals.user) {
      return fail(401, { llmMessage: 'You must be signed in.' })
    }
    if (!isByokUiEnabled()) {
      return fail(403, { llmMessage: 'Bring your own key is not available on this deployment.' })
    }

    const formData = await event.request.formData()
    const baseUrl = formData.get('baseUrl')?.toString().trim() ?? ''
    const apiKey = formData.get('apiKey')?.toString().trim() ?? ''

    try {
      // Single persistence path shared with the onboarding provider step. No model fields:
      // the endpoint runs the company's slots (CB1); a key's stored models are left as they are.
      await saveProviderConfig({
        userId: event.locals.user.id,
        provider: BYOK_ENDPOINT_PROVIDER,
        baseUrl,
        apiKey,
      })
      return { llmMessage: 'Endpoint saved.' }
    } catch (error) {
      return fail(400, {
        llmMessage: getSafeErrorMessage(error, 'Unable to save the endpoint.'),
      })
    }
  },
}

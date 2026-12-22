import { modelsForSlot, OWN_MODEL_SLOTS, type OwnModel } from '$lib/ai/own-models'
import { fact, type StoredFact } from '$lib/i18n/stored-fact'
import type { ApprovalModeStore } from './approvals'
import type { ToolContext, ToolDescriptor } from './types'
import { z } from 'zod'
import { APPROVAL_MODES } from './approvals'
import { isViaBrain } from './principals'

/**
 * The agent's reach beyond modules (Contribute d80e155d): who and what it is
 * running as (kernel.whoami), the company's settings (settings.get), and an
 * explicit allowlist of settings it may change (settings.update) — always
 * behind a person's approval, whatever the approval mode (approvalAlways).
 *
 * Outputs are declared zod objects: the registry parses every result through
 * them, so a key the schema does not name (a credential a port let slip) is
 * stripped before it reaches the model. Credentials are never in the schemas.
 */

export const KERNEL_SETTINGS_TOOL_NAMES = ['kernel.whoami', 'settings.get', 'settings.ai_models', 'settings.update'] as const

export const KERNEL_SETTINGS_MODULE_ID = 'kernel'

const modelInUseSchema = z.object({
  provider: z.string(),
  model: z.string(),
  /** Always null: EUrouter routing rules are gone (deprecated, contracts/deprecations.ts). */
  routingRuleId: z.string().nullable(),
  billing: z.enum(['byok', 'platform']),
  gatewayHost: z.string(),
})
export type ModelInUse = z.infer<typeof modelInUseSchema>

const personSchema = z.object({
  id: z.string(),
  name: z.string().nullable(),
  email: z.string().nullable(),
  role: z.string().nullable(),
})
export type PersonInfo = z.infer<typeof personSchema>

const providerSchema = z.object({
  provider: z.string(),
  configured: z.boolean(),
  authType: z.string(),
  modelChat: z.string().nullable(),
  modelEmbedding: z.string().nullable(),
  /** Always null: EUrouter routing rules are gone (deprecated, contracts/deprecations.ts). */
  ruleChat: z.string().nullable(),
  /** Always null (deprecated with ruleChat). */
  ruleEmbedding: z.string().nullable(),
})

/** The role slots a company picks a model for (embedding is fixed per install, not a setting). */
export const AI_SLOTS = ['chat', 'stt', 'tts', 'decision'] as const

const settingsViewSchema = z.object({
  company: z.object({ name: z.string().nullable(), hasLogo: z.boolean() }),
  ai: z.object({
    /** Settings → AI: "Use eigenInference" (CB1). Off = the company's own key (the providers below). */
    eigenInference: z.boolean(),
    /** Deprecated (show providerLabel): who serves the company's models ('endpoint' = the company's own endpoint). */
    modelProvider: z.enum(['opper', 'endpoint']),
    /** What the AI provider shows as: "eigenInference" there (it names no provider), else the provider. */
    providerLabel: z.string(),
    /**
     * Empty on eigenInference (it picks the models and names none). On the own key: the model each choosable slot runs on (any model of the provider; empty = none
     * chosen yet), the models we know well that it serves (options, recommended first; settings.ai_models has them
     * all), and whether the slot can run (available false: its calls fail until another is picked).
     */
    slots: z.array(
      z.object({
        slot: z.enum(AI_SLOTS),
        model: z.string(),
        pick: z.string().nullable(),
        available: z.boolean(),
        options: z.array(z.string()),
      }),
    ),
    /** The install's embedding model, fixed per install (null until the first embedding pins it). */
    embeddingModel: z.string().nullable(),
    /** The voice of the text-to-speech model on the own key; null = none chosen. */
    ttsVoice: z.string().nullable(),
    activeProvider: z.string(),
    billing: z.enum(['byok', 'platform']),
    providers: z.array(providerSchema),
  }),
})
/** The company settings a port reads (no credentials: the schema has no place for them). */
export type SettingsView = z.infer<typeof settingsViewSchema>

/** The allowlist: the only settings settings.update can change. */
export const settingChangeSchema = z.discriminatedUnion('setting', [
  z.object({ setting: z.literal('company_name'), value: z.string().min(1) }),
  // 'eurouter' / 'openrouter' are deprecated (contracts/deprecations.ts): one endpoint replaced them.
  z.object({ setting: z.literal('ai_active_provider'), value: z.enum(['endpoint', 'eurouter', 'openrouter']) }),
  z.object({
    setting: z.literal('ai_chat_model'),
    provider: z.string().min(1),
    value: z.string().min(1),
  }),
  // Deprecated (contracts/deprecations.ts): EUrouter routing rules are gone; both fail loud.
  z.object({ setting: z.literal('ai_chat_routing_rule'), value: z.string().min(1) }),
  z.object({ setting: z.literal('ai_embedding_routing_rule'), value: z.string().min(1) }),
  z.object({ setting: z.literal('ai_use_eigen_inference'), value: z.boolean() }),
  z.object({ setting: z.literal('ai_slot_model'), slot: z.enum([...AI_SLOTS, 'embedding']), value: z.string().min(1) }),
  z.object({ setting: z.literal('ai_tts_voice'), value: z.string() }),
])
export type SettingChange = z.infer<typeof settingChangeSchema>

const UPDATABLE: ReadonlyArray<{ setting: SettingChange['setting']; description: string }> = [
  { setting: 'company_name', description: 'The company name every page shows (Settings → Company).' },
  {
    setting: 'ai_active_provider',
    description:
      'Make the company run on its own key: endpoint (the endpoint + key under Settings → AI provider → Advanced). eurouter / openrouter are deprecated and refused: both are one endpoint now.',
  },
  {
    setting: 'ai_chat_model',
    description:
      'The chat model of a saved onboarding provider outside the model pool (not the endpoint — it runs ai_slot_model): {provider, value: model name}.',
  },
  {
    setting: 'ai_use_eigen_inference',
    description:
      'Settings → AI, "Use eigenInference": true = every model call runs on eigenInference; false = on the company’s own key.',
  },
  {
    setting: 'ai_slot_model',
    description:
      "The model a role slot runs on: {slot: chat | stt | tts | decision, value: any model of the company's own provider, by its id (settings.ai_models lists them)}. Only on the company's own key. slot embedding: only while none is fixed yet; it can never be changed afterwards.",
  },
  {
    setting: 'ai_tts_voice',
    description:
      'The voice of the text-to-speech model on the company’s own key: a voice name its provider knows (settings.ai_models lists them); empty = none is sent.',
  },
]

/** Settings areas the agent does not change through settings.update, and where they live. */
const ELSEWHERE: ReadonlyArray<{ area: string; how: string }> = [
  { area: 'Plugins (modules)', how: 'kernel.module_list / kernel.module_activate / kernel.module_deactivate' },
  { area: 'Members and groups', how: 'the members.* tools (invite, set_role, groups)' },
  {
    area: 'Approval mode',
    how: 'Owner or admin, under the chat input (the agent never changes its own approval wall)',
  },
  {
    area: 'AI provider keys, passkeys, API keys, backups, account email',
    how: 'The person themselves in Settings — credentials never pass through the agent',
  },
  { area: 'Company logo, sharing proposals with the makers', how: 'Settings → Company' },
]

const aiModelsInputSchema = z.object({ slot: z.enum(OWN_MODEL_SLOTS), query: z.string().optional() }).strict()
const aiModelsOutputSchema = z.object({
  total: z.number().int(),
  /** voices: a speech model's voices; empty = the list names none, null = it takes none. */
  models: z.array(z.object({ id: z.string(), voices: z.array(z.string()).nullable() })),
})

const getOutputSchema = settingsViewSchema.extend({
  approvals: z.object({ mode: z.enum(APPROVAL_MODES) }),
  updatable: z.array(z.object({ setting: z.string(), description: z.string() })),
  elsewhere: z.array(z.object({ area: z.string(), how: z.string() })),
})

const whoamiOutputSchema = z.object({
  you: z.object({
    principalId: z.string(),
    kind: z.enum(['human', 'coworker', 'agent', 'service']),
    via: z.literal('brain').optional(),
    agentId: z.string().optional(),
  }),
  model: modelInUseSchema,
  modelNote: z.string(),
  company: z.object({ name: z.string().nullable() }),
  actingUser: personSchema.nullable(),
})

/** Server-side reads and writes behind the tools (live: $lib/server/settings/agent-settings). */
export type SettingsPort = {
  /** What a chat model call made under this identity resolves to now, exactly as the gateway resolves it. */
  modelFor(identityUserId: string): Promise<ModelInUse>
  person(userId: string): Promise<PersonInfo | null>
  read(): Promise<SettingsView>
  /** Applies one allowlisted change as `actorUserId`; fails loud when it cannot. */
  apply(change: SettingChange, actorUserId: string): Promise<void>
  /** The models of the company's own AI provider whose id contains `query`. */
  models(query: string): Promise<OwnModel[]>
}

export type SettingsToolDeps = {
  port: SettingsPort
  approvalMode: ApprovalModeStore
}

/** The identity the call's model calls resolve under: the principal — for the brain, the person it acts as (CB3). */
function modelIdentity(ctx: ToolContext): string {
  return ctx.principal.id
}

/** The person behind the call: a person principal (themselves, or the brain acting as them), else none. */
function personOf(ctx: ToolContext): string | null {
  return ctx.principal.kind === 'human' ? ctx.principal.id : null
}

function changeSentence(change: SettingChange): StoredFact {
  switch (change.setting) {
    case 'company_name':
      return fact('activity_settings_update_company_name', { name: change.value })
    case 'ai_active_provider':
      return change.value === 'endpoint'
        ? fact('activity_settings_update_ai_provider_endpoint')
        : fact('activity_settings_update_ai_provider', { provider: change.value })
    case 'ai_chat_model':
      return fact('activity_settings_update_ai_chat_model', { provider: change.provider, model: change.value })
    case 'ai_chat_routing_rule':
    case 'ai_embedding_routing_rule':
      return fact('activity_settings_update_routing_rule')
    case 'ai_use_eigen_inference':
      return change.value ? fact('activity_settings_update_eigen_inference_on') : fact('activity_settings_update_eigen_inference_off')
    case 'ai_slot_model':
      return fact('activity_settings_update_ai_slot_model', { slot: change.slot, model: change.value })
    case 'ai_tts_voice':
      return fact('activity_settings_update_ai_tts_voice', { voice: change.value })
  }
}

export function createSettingsTools(deps: SettingsToolDeps): ToolDescriptor[] {
  const readAll = async () => ({
    ...(await deps.port.read()),
    approvals: { mode: await deps.approvalMode.get() },
    updatable: UPDATABLE.map((u) => ({ ...u })),
    elsewhere: ELSEWHERE.map((e) => ({ ...e })),
  })

  return [
    {
      name: 'kernel.whoami',
      module: KERNEL_SETTINGS_MODULE_ID,
      summary:
        'Who and what you are running as right now: the AI provider and model your model calls resolve to (resolved live, the way the gateway resolves them), the company, and the person you are acting for. Call it when anyone asks which model or provider you use.',
      auditClass: 'read',
      inputSchema: z.object({}),
      outputSchema: whoamiOutputSchema,
      // Every member may ask the brain who and what it runs as.
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx) => {
        const person = personOf(ctx)
        const [model, settings, actingUser] = await Promise.all([
          deps.port.modelFor(modelIdentity(ctx)),
          deps.port.read(),
          person === null ? Promise.resolve(null) : deps.port.person(person),
        ])
        return {
          you: {
            principalId: ctx.principal.id,
            kind: ctx.principal.kind,
            // Provenance: answering through the company brain, as this person.
            ...(isViaBrain(ctx.principal) ? { via: ctx.principal.via, agentId: ctx.principal.agentId } : {}),
          },
          model,
          modelNote:
            'Resolved now through the company’s AI provider, exactly as your model calls are. It changes when the owner changes the provider or model in Settings → AI provider.',
          company: { name: settings.company.name },
          actingUser,
        }
      },
    },
    {
      name: 'settings.get',
      module: KERNEL_SETTINGS_MODULE_ID,
      summary:
        'Read the company settings: company name and logo, the AI provider and models (never keys), the approval mode, which settings settings.update can change, and where every other settings area is managed.',
      auditClass: 'read',
      inputSchema: z.object({}),
      outputSchema: getOutputSchema,
      permission: { roles: ['admin', 'agent'] },
      handler: async () => readAll(),
    },
    {
      name: 'settings.ai_models',
      module: KERNEL_SETTINGS_MODULE_ID,
      summary:
        'List the models of the company’s own AI provider for one category (slot: chat, decision, embedding, stt, tts), to choose one with settings.update {setting: "ai_slot_model"}. query narrows by a part of the model id; at most 100 are returned, total says how many match. Not on eigenInference: it picks the models.',
      auditClass: 'read',
      inputSchema: aiModelsInputSchema,
      outputSchema: aiModelsOutputSchema,
      permission: { roles: ['admin', 'agent'] },
      handler: async (_ctx, input) => {
        const { slot, query } = aiModelsInputSchema.parse(input)
        const models = modelsForSlot(await deps.port.models(query ?? ''), slot)
        return { total: models.length, models: models.slice(0, 100).map(({ id, voices }) => ({ id, voices })) }
      },
    },
    {
      name: 'settings.update',
      module: KERNEL_SETTINGS_MODULE_ID,
      summary:
        'Change one company setting from the allowlist (company_name, ai_active_provider, ai_chat_model, ai_use_eigen_inference, ai_slot_model, ai_tts_voice). Every change waits for the owner’s approval, in every approval mode; the approval covers exactly this one change. Returns the settings after the change.',
      auditClass: 'mutate',
      activity: (input: SettingChange) => changeSentence(input),
      approvalRisk: 'internal',
      approvalAlways: true,
      inputSchema: settingChangeSchema,
      outputSchema: getOutputSchema,
      permission: { roles: ['admin', 'agent'] },
      handler: async (ctx, input) => {
        const change = settingChangeSchema.parse(input)
        await deps.port.apply(change, ctx.principal.id)
        return readAll()
      },
    },
  ]
}

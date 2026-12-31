/**
 * Declared deprecations of the core contract (plan/phase-upgrades.md R4).
 *
 * A breaking change to `contracts/core-api.lock.json` — a tool, input field,
 * output field, event or UI slot removed or narrowed — passes the gate
 * (`npm run contract:check`) only when an entry here covers it, its window
 * has ended, and `CORE_API_VERSION` took a major bump. While the window runs
 * the old shape keeps working: declare the deprecation, ship the replacement
 * next to it, and remove the old item only after `removeAfter`.
 */

export type Deprecation = {
  /**
   * The contract item, as the gate names it: `tool:<name>`,
   * `tool:<name>.input.<field>[.<field>…]`, `tool:<name>.output.<field>…`,
   * `tool:<name>.permission`, `event:<type>`, `event:<type>.payload.<field>…`
   * or `slot:<name>`; array items are `[]`. A deprecated item covers
   * everything below it (deprecating `tool:contacts.get` covers its fields).
   */
  item: string
  /** The release (package.json version) that first shipped the deprecation. */
  since: string
  /** The date (YYYY-MM-DD) that release shipped. */
  sinceDate: string
  /** The item to use instead, in the same notation, or null when nothing replaces it. */
  replacement: string | null
  /**
   * Written for an agent repairing a module: old → new, with an example call.
   * Required and non-empty; the gate refuses a deprecation without it.
   */
  howToMigrate: string
}

/**
 * Handover is gone (owner wish f3fc516e, 2026-11-28): its page, tab and Memory
 * nav entry were removed then, the handover.* tools on 2026-12-22
 * (contracts/withdrawals.ts). These entries stay as the migration notes. Its tables stay (expand/contract).
 */
const HANDOVER_GONE =
  'Handover was removed from eigenEnterprise; nothing replaces it. Stop calling handover.* — ' +
  'keep "where things stand" as a Memory document (memory.create_text_file {title, content}) ' +
  'and hand work over with tasks.assign {title, assignee_id}.'

const HANDOVER_DEPRECATIONS: readonly Deprecation[] = [
  'handover.create',
  'handover.list',
  'handover.get',
  'handover.add_entry',
  'handover.update_entry',
  'handover.remove_entry',
  'handover.delete',
  'handover.assign_entry',
  'handover.draft_entry',
].map((name) => ({
  item: `tool:${name}`,
  since: '0.5.48',
  sinceDate: '2026-11-28',
  replacement: null,
  howToMigrate: HANDOVER_GONE,
}))



/**
 * The model behind eigenInference is not named (wish 60bd7be2, 2026-11-28): the
 * co-worker's `modelId` and the settings' `ai.modelProvider` keep their old shape
 * until their window ends; what a person may see is now the additive label.
 */
const MODEL_ID_TO_LABEL =
  'Show modelLabel instead of modelId: it is "eigenInference" when the company runs on eigenInference ' +
  '(no model is named there) and the model id on the company\'s own key. ' +
  'Example: coworkers.get {user_id} → read .modelLabel, not .modelId. To pick a model keep passing model_id to coworkers.update (own key only).'
const PROVIDER_TO_LABEL =
  'Show ai.providerLabel instead of ai.modelProvider: it is "eigenInference" on eigenInference (no provider named) ' +
  'and the provider (e.g. "endpoint") on the company\'s own key. Example: settings.get {} → read .ai.providerLabel.'

const LABEL_DEPRECATIONS: readonly Deprecation[] = [
  ...['create', 'get', 'update', 'enable', 'disable', 'remove'].map((verb) => ({
    item: `tool:coworkers.${verb}.output.modelId`,
    since: '0.5.48',
    sinceDate: '2026-11-28',
    replacement: `tool:coworkers.${verb}.output.modelLabel`,
    howToMigrate: MODEL_ID_TO_LABEL,
  })),
  {
    item: 'tool:coworkers.list.output.coworkers.[].modelId',
    since: '0.5.48',
    sinceDate: '2026-11-28',
    replacement: 'tool:coworkers.list.output.coworkers.[].modelLabel',
    howToMigrate: MODEL_ID_TO_LABEL,
  },
  ...['get', 'update'].map((verb) => ({
    item: `tool:settings.${verb}.output.ai.modelProvider`,
    since: '0.5.48',
    sinceDate: '2026-11-28',
    replacement: `tool:settings.${verb}.output.ai.providerLabel`,
    howToMigrate: PROVIDER_TO_LABEL,
  })),
]

/**
 * Bring your own key is one endpoint + key (branch byok-endpoint, ported 2026-12-04): EUrouter
 * routing rules and the eurouter/openrouter provider values are gone; tool shapes stay until the window ends.
 */
const ROUTING_RULES_GONE =
  'EUrouter routing rules are gone (bring your own key is one endpoint + key that runs the company’s slot models). '

const ROUTING_RULE_DEPRECATIONS: readonly Deprecation[] = [
  {
    item: 'tool:kernel.whoami.output.model.routingRuleId',
    since: '0.5.64',
    sinceDate: '2026-12-04',
    replacement: 'tool:kernel.whoami.output.model.model',
    howToMigrate: `${ROUTING_RULES_GONE}It is always null now; read model.model for the model a chat call sends.`,
  },
  {
    item: 'tool:settings.get.output.ai.providers.[].ruleChat',
    since: '0.5.64',
    sinceDate: '2026-12-04',
    replacement: null,
    howToMigrate: `${ROUTING_RULES_GONE}It is always null now; settings.get's ai.slots names each slot's model.`,
  },
  {
    item: 'tool:settings.get.output.ai.providers.[].ruleEmbedding',
    since: '0.5.64',
    sinceDate: '2026-12-04',
    replacement: null,
    howToMigrate: `${ROUTING_RULES_GONE}It is always null now; settings.get's ai.embeddingModel is the install's embedding model.`,
  },
  {
    item: 'tool:settings.update.output.ai.providers.[].ruleChat',
    since: '0.5.64',
    sinceDate: '2026-12-04',
    replacement: null,
    howToMigrate: `${ROUTING_RULES_GONE}It is always null now; ai.slots names each slot's model.`,
  },
  {
    item: 'tool:settings.update.output.ai.providers.[].ruleEmbedding',
    since: '0.5.64',
    sinceDate: '2026-12-04',
    replacement: null,
    howToMigrate: `${ROUTING_RULES_GONE}It is always null now; ai.embeddingModel is the install's embedding model.`,
  },
  {
    item: 'tool:settings.update.input.value',
    since: '0.5.64',
    sinceDate: '2026-12-04',
    replacement: 'tool:settings.update.input.value',
    howToMigrate:
      'ai_active_provider values "eurouter" and "openrouter" fail with invalid_input and will leave the enum: bring your own key is one endpoint + key now. Use {setting: "ai_active_provider", value: "endpoint"}.',
  },
  {
    item: 'tool:settings.update.input.setting',
    since: '0.5.64',
    sinceDate: '2026-12-04',
    replacement: 'tool:settings.update.input.setting',
    howToMigrate: `${ROUTING_RULES_GONE}The settings ai_chat_routing_rule and ai_embedding_routing_rule fail with invalid_input and will leave the enum; pick models with {setting: "ai_slot_model", slot: "chat", value: "<pool model>"}.`,
  },
]

/**
 * Traces stay private (owner, 2026-12-16, hubs-to-cloud D1/P5): nothing is sent to the makers any more.
 * The trace hub's reads went with the trace-hub module on 2026-12-22 (contracts/withdrawals.ts);
 * the box's sharing tools are replaced by the company's own trace view (ee-mod-traces 2.0).
 */
const TRACE_HUB_GONE =
  'The trace hub is gone: traces stay with each company and are never sent to the makers. ' +
  'Read a company\'s own traces on that instance instead: traces.list {since, until, user_id, who, kind, outcome, limit}, ' +
  'traces.get {id, at} (id and at from traces.list), traces.stats {since, until}.'
const TRACE_SHARING_GONE =
  'Sharing product signals was removed: traces are never sent anywhere, so there is no switch, notice, sent batch or withdraw. ' +
  'Use the company\'s own trace view: traces.list {since, until, user_id, who, kind, outcome, limit} for recent traces, ' +
  'traces.get {id, at} (id and at from traces.list), traces.stats {since, until}.'

const TRACES_PRIVATE_DEPRECATIONS: readonly Deprecation[] = [
  ...['get', 'list', 'release_health', 'stats'].map((v) => ({
    item: `tool:trace_hub.${v}`,
    since: '0.6.4',
    sinceDate: '2026-12-16',
    replacement: v === 'get' ? 'tool:traces.get' : v === 'list' ? 'tool:traces.list' : 'tool:traces.stats',
    howToMigrate: TRACE_HUB_GONE,
  })),
  ...['sent_list', 'sent_get', 'settings_get', 'settings_set', 'withdraw', 'notice_get', 'notice_seen'].map((v) => ({
    item: `tool:traces.${v}`,
    since: '0.6.4',
    sinceDate: '2026-12-16',
    replacement: v.startsWith('sent_') ? 'tool:traces.list' : null,
    howToMigrate: TRACE_SHARING_GONE,
  })),
]

/**
 * Support sites have no secret any more (owner, 2026-12-17; Support 0.2.0): a website chat is anonymous,
 * an eigenEnterprise customer's chat is proven by the pass Cloud signs. Support 0.2.1 keeps the old
 * contract until the window ends: the two secret tools stay registered and always refuse, and a
 * conversation's `identity` keeps its shape but is always null (the person as their instance states
 * them is the additive `visitorIdentity`).
 */
const SUPPORT_SECRET_GONE =
  'Support sites have no secret any more; nothing replaces it, so stop calling support.site_secret_reveal and ' +
  'support.site_secret_rotate (they always refuse). A website chat is anonymous; for eigenEnterprise customers ' +
  'add a site of kind instances whose chats Cloud-signed passes prove: support.site_create {name, kind: "instances", passIssuer: "https://cloud.eigenenterprise.app"}.'
const SUPPORT_IDENTITY_TO_VISITOR =
  'A support conversation\'s identity ({userId, email, name}) is always null now: no chat carries a signed identity. ' +
  'Read visitorIdentity ({email, name} | null), the person as their eigenEnterprise instance states them (unsigned). ' +
  'Example: support.conversations_list {} → read .conversations[].visitorIdentity.name, not .conversations[].identity.'

const SUPPORT_SECRET_DEPRECATIONS: readonly Deprecation[] = [
  ...['support.site_secret_reveal', 'support.site_secret_rotate'].map((name) => ({
    item: `tool:${name}`,
    since: '0.6.6',
    sinceDate: '2026-12-18',
    replacement: null,
    howToMigrate: SUPPORT_SECRET_GONE,
  })),
  ...['support.close', 'support.hand_back', 'support.take_over'].map((name) => ({
    item: `tool:${name}.output.conversation.identity`,
    since: '0.6.6',
    sinceDate: '2026-12-18',
    replacement: `tool:${name}.output.conversation.visitorIdentity`,
    howToMigrate: SUPPORT_IDENTITY_TO_VISITOR,
  })),
  {
    item: 'tool:support.conversations_list.output.conversations.[].identity',
    since: '0.6.6',
    sinceDate: '2026-12-18',
    replacement: 'tool:support.conversations_list.output.conversations.[].visitorIdentity',
    howToMigrate: SUPPORT_IDENTITY_TO_VISITOR,
  },
]

/**
 * Booking pages are separate from Support (owner, 2026-12-23): the bot hands out no link and Support has no
 * booking-page rule. Until the window ends the tool stays registered and refuses, and rules_set's
 * `bookingPageId` is always null and refuses any other value.
 */
const SUPPORT_BOOKING_GONE =
  'Booking pages are separate from Support; nothing in Support replaces this. Stop calling support.booking_pages (it always refuses) ' +
  'and leave bookingPageId out of support.rules_set {pickupMinutes: 5}. To list booking pages call calendar.booking_pages {}.'

const SUPPORT_BOOKING_DEPRECATIONS: readonly Deprecation[] = [
  ['tool:support.booking_pages', 'tool:calendar.booking_pages'],
  ['tool:support.rules_set.input.bookingPageId', null],
  ['tool:support.rules_set.output.bookingPageId', null],
].map(([item, replacement]) => ({
  item: item as string,
  since: '0.6.18',
  sinceDate: '2026-12-23',
  replacement,
  howToMigrate: SUPPORT_BOOKING_GONE,
}))

/** What the co-workers learned is in the company's skills since coworkers 1.8.0: one list. The old names answer from there. */
const PROCEDURES_ARE_SKILLS_DEPRECATIONS: readonly Deprecation[] = [
  ['procedure_list', 'list'],
  ['procedure_get', 'open'],
  ['procedure_update', 'update'],
  ['procedure_set_enabled', 'set_enabled'],
  ['procedure_restore', 'restore'],
].map(([old, now]) => ({
  item: `tool:coworkers.${old}`,
  since: '0.6.27',
  sinceDate: '2026-12-31',
  replacement: `tool:skills.${now}`,
  howToMigrate: `What the AI co-workers learned is a skill now, with the same id: use skills.${now}. skills.list marks these with learned: true; skills.versions has their earlier texts.`,
}))

export const DEPRECATIONS: readonly Deprecation[] = [...HANDOVER_DEPRECATIONS, ...LABEL_DEPRECATIONS, ...ROUTING_RULE_DEPRECATIONS, ...TRACES_PRIVATE_DEPRECATIONS, ...SUPPORT_SECRET_DEPRECATIONS, ...SUPPORT_BOOKING_DEPRECATIONS, ...PROCEDURES_ARE_SKILLS_DEPRECATIONS]


/** Minimum number of minor releases a deprecated item keeps working. */
export const DEPRECATION_MIN_MINOR_RELEASES = 2
/** Minimum number of days a deprecated item keeps working. */
export const DEPRECATION_MIN_DAYS = 30

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

export type Semver = [major: number, minor: number, patch: number]

/** Parse `MAJOR.MINOR.PATCH`, or throw. */
export function parseSemver(version: string): Semver {
  const match = SEMVER.exec(version)
  if (!match) throw new Error(`"${version}" is not a MAJOR.MINOR.PATCH version`)
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

export function isSemver(version: string): boolean {
  return SEMVER.test(version)
}

export function compareSemver(a: string, b: string): number {
  const [x, y] = [parseSemver(a), parseSemver(b)]
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]
  return 0
}

export function isIsoDate(date: string): boolean {
  return (
    ISO_DATE.test(date) &&
    !Number.isNaN(Date.parse(`${date}T00:00:00Z`)) &&
    new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date
  )
}

/**
 * When a deprecated item may be removed: at least 2 minor releases after
 * `since` AND at least 30 days after `sinceDate` — both must have passed.
 */
export function removeAfter(deprecation: Pick<Deprecation, 'since' | 'sinceDate'>): {
  release: string
  date: string
} {
  const [major, minor] = parseSemver(deprecation.since)
  if (!isIsoDate(deprecation.sinceDate)) {
    throw new Error(`"${deprecation.sinceDate}" is not a YYYY-MM-DD date`)
  }
  const date = new Date(`${deprecation.sinceDate}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + DEPRECATION_MIN_DAYS)
  return {
    release: `${major}.${minor + DEPRECATION_MIN_MINOR_RELEASES}.0`,
    date: date.toISOString().slice(0, 10),
  }
}

/** True once both halves of the window have passed for this release and day. */
export function windowEnded(
  deprecation: Pick<Deprecation, 'since' | 'sinceDate'>,
  release: string,
  today: string,
): boolean {
  const end = removeAfter(deprecation)
  return compareSemver(release, end.release) >= 0 && today >= end.date
}

import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto'
import { z } from 'zod'

/**
 * The fleet protocol (plan/phase-managed-box.md): the wire contract between a
 * MANAGED box (an ee install the hosting control plane runs for a company) and
 * that control plane. Self-hosted installs never speak it.
 *
 * - The box pulls; the control plane never connects in. No SSH, no inbound port.
 * - Level-triggered, like ee's own reconcile: every poll carries the box's full
 *   report and gets the full desired state back. A lost answer is repaired by
 *   the next poll; there is no command queue and no "run this" verb.
 * - Extensible: the box announces the desired-state `features` it understands.
 *   The control plane sets only those; the box ignores (and reports) fields it
 *   doesn't know, so a newer control plane never breaks an older box.
 * - Signed like the Contribute hub (modules/contribute/share/contract.ts): an
 *   Ed25519 key per box, minted at enrollment, its private half sealed in ee's
 *   secret store. Responses are trusted through HTTPS to the configured origin.
 *
 * The control plane (a separate, private repo) vendors this file verbatim.
 */

export const FLEET_PROTOCOL = 1 as const

export const FLEET_PATHS = {
  /** One-time: trade the enrollment token (from cloud-init) for a box id. Unsigned. */
  enroll: '/api/fleet/v1/enroll',
  /** Every pollSeconds: report in, desired state out. Signed. */
  poll: '/api/fleet/v1/poll',
  /** When desired.escrowBackupKey is true: hand the control plane a copy of the backup key. Signed; 204 when held. */
  escrow: '/api/fleet/v1/escrow',
} as const

export const FLEET_HEADERS = {
  box: 'x-ee-box',
  timestamp: 'x-ee-timestamp',
  signature: 'x-ee-signature',
} as const

/** A signed request older or newer than this is refused. */
export const FLEET_MAX_SKEW_MS = 5 * 60 * 1000

/** Poll interval bounds the control plane may ask for. */
export const POLL_SECONDS = { min: 15, max: 3600, default: 60 } as const

/**
 * Desired-state features. A box lists the ones it implements; the control plane
 * must leave every other field at its neutral value for that box. New features
 * are added here (append only), never repurposed.
 */
export const FLEET_FEATURES = ['release', 'suspended', 'backup', 'platformAi', 'backupRequestedAt', 'escrowBackupKey', 'mail', 'domains', 'claims', 'hostedAddress', 'platformAiProvider', 'aiUsage', 'platformAiSearch', 'platformAiSearchLinkup', 'plan', 'supportPass', 'releasePlan', 'activity', 'fileStorage'] as const
export type FleetFeature = (typeof FLEET_FEATURES)[number]

/**
 * The features a peer announces. A name this side doesn't know comes from a newer box and is
 * dropped (that box gets every unknown field at its neutral value), never a reason to refuse the
 * request: refusing it locks a box out the moment it upgrades ahead of the control plane.
 */
const announcedFeatures = z
  .array(z.string().min(1).max(64))
  .max(64)
  .transform((names) => names.filter((n): n is FleetFeature => (FLEET_FEATURES as readonly string[]).includes(n)))

const base64 = z.string().regex(/^[A-Za-z0-9+/]+={0,2}$/)
const isoTime = z.iso.datetime({ offset: true })
const httpsOrigin = z.url().refine((u) => new URL(u).protocol === 'https:', { message: 'must be https' })

// ── enroll ───────────────────────────────────────────────────────────────────

export const enrollRequestV1 = z
  .object({
    protocol: z.literal(FLEET_PROTOCOL),
    /** One-time token the control plane put in the VM's cloud-init. */
    enrollToken: z.string().min(32).max(128),
    /** The box's new Ed25519 public key, SPKI DER, base64. */
    publicKey: base64,
    eeVersion: z.string().min(1).max(64),
    features: announcedFeatures,
  })
  .strict()
export type EnrollRequestV1 = z.infer<typeof enrollRequestV1>

export const enrollResponseV1 = z
  .object({
    boxId: z.uuid(),
    pollSeconds: z.number().int().min(POLL_SECONDS.min).max(POLL_SECONDS.max),
  })
  .strict()
export type EnrollResponseV1 = z.infer<typeof enrollResponseV1>

// ── poll: the report ─────────────────────────────────────────────────────────

const isoDay = z.iso.date()

/** One row of a box's AI usage report: one UTC day, one task, one model. */
export const aiUsageDayV1 = z
  .object({
    day: isoDay,
    /** The box's task id (src/lib/ai-usage/tasks.ts); null = not attributed (before task tracking). */
    task: z.string().min(1).max(120).nullable(),
    /** The pool model id; null = not recorded (before model tracking). */
    model: z.string().min(1).max(200).nullable(),
    calls: z.number().int().min(0),
    promptTokens: z.number().int().min(0),
    completionTokens: z.number().int().min(0),
    cachedTokens: z.number().int().min(0),
    /** Provider-reported USD, before any markup. */
    costUsd: z.number().min(0),
  })
  .strict()
export type AiUsageDayV1 = z.infer<typeof aiUsageDayV1>

/** The end of one update: `release` is the release name (eigenenterprise-<version>-<sha>). */
export const lastUpgradeV1 = z
  .object({
    release: z.string().min(1).max(200),
    /** The step it ended in (ee/src/upgrade-job.ts), 'done' when it went through. */
    step: z.string().min(1).max(40),
    ok: z.boolean(),
    rolledBack: z.boolean(),
    /** When it ended. */
    at: isoTime,
  })
  .strict()
export type LastUpgradeV1 = z.infer<typeof lastUpgradeV1>

/** One UTC day's count (feature `activity`). */
export const dayCountV1 = z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), count: z.number().int().min(0) }).strict()
export type DayCountV1 = z.infer<typeof dayCountV1>

/**
 * Feature `activity`: whether the company uses its box and what the server needs, as counts and machine figures
 * only (owner, 2026-12-28: never names, emails, ids, content, IPs, user agents, or which modules, features or
 * pages are used). os counts everything but `restartsByDay`, which is ee's own journal. The company reads exactly
 * what was sent in Settings → What eigenEnterprise Cloud sees.
 */
export const activityV1 = z
  .object({
    /** Distinct human production members with any signed-in request, last 24h. */
    activePeople1d: z.number().int().min(0),
    activePeople7d: z.number().int().min(0),
    activePeople30d: z.number().int().min(0),
    /** Newest sign-in (session created) of any human member. */
    lastSignInAt: isoTime.nullable(),
    /** UTC days, last 30 days incl. today, zero days may be omitted. */
    signInsByDay: z.array(dayCountV1).max(31),
    /** Distinct active people per UTC day. */
    activeByDay: z.array(dayCountV1).max(31),
    /** os server errors (HTTP 5xx / handleError) per UTC day. */
    errorsByDay: z.array(dayCountV1).max(31),
    /** ee watchdog restarts of os per UTC day (ee's own journal). */
    restartsByDay: z.array(dayCountV1).max(31),
    storage: z.object({ databaseBytes: z.number().min(0).nullable(), filesBytes: z.number().min(0).nullable() }).strict(),
  })
  .strict()
export type ActivityV1 = z.infer<typeof activityV1>

export const reportV1 = z
  .object({
    protocol: z.literal(FLEET_PROTOCOL),
    eeVersion: z.string().min(1).max(64),
    features: announcedFeatures,
    /** Basename of the os release tarball running now; null before the first deploy. */
    release: z.string().max(200).nullable(),
    health: z
      .object({
        os: z.enum(['healthy', 'unhealthy', 'unknown']),
        /** ee's last reconcile error (one line), null when applied == desired. */
        reconcileError: z.string().max(2000).nullable(),
      })
      .strict(),
    /** Active human members (billing seats), from os; null when os can't say. */
    seats: z.number().int().min(0).nullable(),
    /** Every host the box routes (console, calls, website, custom domains): the host router learns them here. */
    hosts: z.array(z.string().min(1).max(253)).max(200),
    disk: z.object({ usedGb: z.number().min(0), totalGb: z.number().min(0) }).strict().nullable(),
    backup: z
      .object({ lastOkAt: isoTime.nullable(), lastError: z.string().max(2000).nullable() })
      .strict()
      .nullable(),
    /** The company's mail domains (from os); absent = this box doesn't do mail, null = os can't say. */
    mail: z
      .object({ domains: z.array(z.object({ name: z.string().min(1).max(253), receive: z.boolean() }).strict()).max(50) })
      .strict()
      .nullable()
      .optional(),
    /**
     * Feature `aiUsage`: the company's eigenInference usage per UTC day × task × model, from os's
     * activity_call_log (provider-reported cost, before any markup; never content). Days from
     * desired.aiUsage.from through today; the control plane upserts by (box, day, task, model).
     * Absent = this box doesn't report usage; null = os can't say right now.
     */
    aiUsage: z.array(aiUsageDayV1).max(5000).nullable().optional(),
    /**
     * Feature `releasePlan`: how the newest update on this box ended (step and flags only, never the reason text:
     * it can hold hosts and paths). Only sent once the control plane has answered with `releasePlan` (an older
     * control plane parses reports strictly and would refuse the whole poll). null = none recorded.
     */
    lastUpgrade: lastUpgradeV1.nullable().optional(),
    /**
     * Feature `activity` (activityV1). Absent = the box doesn't know the feature (or the control plane has not said
     * it reads it: desired.activity); null = os couldn't say this time.
     */
    activity: activityV1.nullable().optional(),
    /** Desired-state fields the box received but doesn't implement (so the control plane can see drift). */
    ignoredFields: z.array(z.string().max(64)).max(50).default([]),
  })
  .strict()
export type ReportV1 = z.infer<typeof reportV1>

// ── poll: the desired state ─────────────────────────────────────────────────

export const backupTargetV1 = z
  .object({
    endpoint: httpsOrigin,
    region: z.string().min(1).max(64),
    bucket: z.string().min(3).max(63),
    prefix: z.string().max(200),
    accessKeyId: z.string().min(1).max(256),
    secretAccessKey: z.string().min(1).max(256),
  })
  .strict()

/**
 * Who serves eigenInference (feature `platformAiProvider`): the provider decides the model ids,
 * audio, decisions and cost endpoints the box uses (src/lib/server/llm/platform-ai.ts). Sent only
 * to boxes that announce the feature. Opper only (owner 2026-12-16: OpenRouter is never used for
 * eigenInference, nothing processed in the US): a platformAi without a provider, or naming any other,
 * is refused, never read as OpenRouter.
 */
export const PLATFORM_AI_PROVIDERS = ['opper'] as const
export type PlatformAiProviderV1 = (typeof PLATFORM_AI_PROVIDERS)[number]

export const platformAiV1 = z
  .object({
    /** Required (feature `platformAiProvider`): 'opper'. Absent or another value is refused. */
    provider: z.enum(PLATFORM_AI_PROVIDERS),
    /**
     * Only with feature `aiUsage`: the box's attribution tag at the provider (Opper: sent as
     * `X-Opper-Tags: ee_box:<usageTag>` where the endpoint takes tags), so the control plane can
     * cross-check the box's report against the provider's own numbers.
     */
    usageTag: z.string().regex(/^[a-zA-Z0-9_.-]{1,64}$/).optional(),
    /** Retired 2026-12-07 (feature `platformAiSearch`, Tavily): only boxes older than `platformAiSearchLinkup` announce it. */
    searchTavilyApiKey: z.string().min(1).max(512).optional(),
    /**
     * Only with feature `platformAiSearchLinkup`: the hosting's Linkup key, so web.search works on
     * eigenInference providers without a search of their own (Opper). os reads it as
     * PLATFORM_SEARCH_LINKUP_API_KEY; absent = no web search on such a provider (fails loud).
     */
    searchLinkupApiKey: z.string().min(1).max(512).optional(),
    /** The os workload's PLATFORM_LLM_BASE_URL / _API_KEY / _MODEL_CHAT / _MODEL_EMBEDDING (the gateway's platform path; never the BYOK LLM_* names). */
    llmBaseUrl: httpsOrigin,
    llmApiKey: z.string().min(1).max(512),
    llmModelChat: z.string().min(1).max(200),
    llmModelEmbedding: z.string().min(1).max(200),
  })
  .strict()

const mailField = z.string().min(1).max(512)

/** Managed mail (plan/managed-mail.md D5): only what never changes per box; domain status comes from SES. */
export const managedMailV1 = z
  .object({
    region: z.string().min(1).max(64),
    accessKeyId: z.string().min(1).max(256),
    secretAccessKey: z.string().min(1).max(256),
    tenant: z.string().min(1).max(64),
    configurationSet: z.string().min(1).max(64),
    trackingConfigurationSet: z.string().min(1).max(64),
    eventsTopicArn: mailField,
    inboundTopicArn: mailField,
    inboundBucket: z.string().min(3).max(63),
    inboundPrefix: z.string().min(1).max(200),
  })
  .strict()

/**
 * Managed domains (plan/managed-domains.md DM6, Contract): os calls the control plane's domains API
 * at `apiBase` with this per-box bearer token (search, buy, status). ee hands both to os as secrets.
 */
export const managedDomainsV1 = z
  .object({
    apiBase: httpsOrigin,
    token: z.string().min(32).max(256),
  })
  .strict()

/**
 * One domain claim the company holds at the control plane (plan/domains-one-claim.md D4): a custom
 * host is routed only once `txtName` (`_ee-verify.<host>`) holds `txtValue` (the company's token).
 * The box shows it so the person knows exactly which TXT record to add.
 */
export const domainClaimV1 = z
  .object({
    host: z.string().min(1).max(253),
    verified: z.boolean(),
    txtName: z.string().min(1).max(300),
    txtValue: z.string().min(1).max(512),
  })
  .strict()
export type DomainClaimV1 = z.infer<typeof domainClaimV1>

/**
 * The company's free hosted address (plan/hosted-address.md H1): mail on `mailDomain`
 * (`<slug>.<HOSTED_DOMAIN>`) and the public website on `siteHost` (`www.<slug>.<HOSTED_DOMAIN>`),
 * until it brings its own domain. The control plane writes their DNS; adopted boxes get null.
 */
export const hostedAddressV1 = z
  .object({
    mailDomain: z.string().min(1).max(253),
    siteHost: z.string().min(1).max(253),
  })
  .strict()
export type HostedAddressV1 = z.infer<typeof hostedAddressV1>

/**
 * Feature `aiUsage` desired state: the first UTC day the report must include (the control plane
 * moves it forward once a day is final on its side), and the billing the company sees in
 * Settings → AI usage: provider cost × markup, in EUR at the control plane's rate of `rateDay`.
 */
export const aiUsageDesiredV1 = z
  .object({
    from: isoDay,
    markup: z.number().min(1).max(10),
    currency: z.literal('EUR'),
    usdToEur: z.number().positive().max(10),
    rateDay: isoDay,
  })
  .strict()
export type AiUsageDesiredV1 = z.infer<typeof aiUsageDesiredV1>

/** An amount that may grow with the company: `base` + `perSeat` × people. */
const planAmountV1 = z.object({ base: z.number().int().min(0), perSeat: z.number().int().min(0) })

/** What a company may use. null = no limit. Not strict: a newer control plane may add a limit an older box doesn't know. */
export const planLimitsV1 = z.object({
  /** Files and mail, in bytes. */
  storageBytes: planAmountV1.nullable(),
  /** What the company brain may hold. */
  memories: planAmountV1.nullable(),
  coworkers: z.boolean(),
  /** The company sees, makes and restores backups itself (the hosting's own emergency backups run either way). */
  backups: z.boolean(),
  /**
   * The CRM module (plan/phase-crm.md: Pro only). Optional on the wire because a control plane older
   * than this field never sends it; absent means NOT included (fail closed: a plan that does not say
   * so never unlocks a paid feature). The only default in the plan: every other field stays required.
   * The control plane always sends it (its PlanLimitsV1 is this schema's output, where it is required).
   */
  crm: z.boolean().default(false),
  /** The SEO module (Pro only, owner 2026-12-15): optional on the wire and absent = not included, as `crm`. */
  seo: z.boolean().default(false),
  /** The business ledger (GoBD archive + bookkeeping). Pro only (owner 2026-12-21): optional on the wire, absent = not included, as `crm`/`seo`. */
  ledger: z.boolean().default(false),
})
export type PlanLimitsV1 = z.infer<typeof planLimitsV1>

/**
 * Feature `plan`: what the company's plan includes, for os to enforce. The limits depend on how many
 * people it has (os counts them, so they change the moment somebody joins): the tier with the highest
 * `fromSeats` ≤ people applies. `maxSeats`: nobody beyond that can join until the owner accepts
 * `upgrade` (the price of each further person; os asks the control plane's plan API). Never sent
 * values = no limits (self-hosted, comped).
 */
export const planV1 = z.object({
  maxSeats: z.number().int().min(1).nullable(),
  tiers: z
    .array(z.object({ fromSeats: z.number().int().min(1), limits: planLimitsV1 }))
    .min(1)
    .max(10)
    .refine((t) => t[0]!.fromSeats === 1 && t.every((x, i) => i === 0 || x.fromSeats > t[i - 1]!.fromSeats), 'tiers start at 1 person and ascend'),
  /** What each further person costs per month, in EUR cents before VAT; null = not self-serve. */
  upgrade: z.object({ seatCents: z.number().int().positive() }).nullable(),
})
export type PlanV1 = z.infer<typeof planV1>

/**
 * Feature `supportPass` (plan/phase-support-channels.md): Cloud's signed statement of which hosted
 * company this box is and its plan (`<base64url payload>.<base64url Ed25519 signature>`) and the
 * support instance's https origin (its widget picks the customers channel by the pass). os shows the "Help" bubble only with it.
 * Cloud re-signs rarely and otherwise sends the same pass, so the box sees no change.
 */
export const supportPassV1 = z
  .object({
    pass: z.string().regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/).max(8192),
    chatOrigin: httpsOrigin.refine((u) => new URL(u).origin === u, { message: 'must be an origin' }),
  })
  .strict()
export type SupportPassV1 = z.infer<typeof supportPassV1>

/**
 * Feature `releasePlan`: a release that is cleared for this box and when it installs by itself, for the
 * people to read. Only announced once it is really scheduled; null = nothing is planned (also right after
 * a rollout was stopped: the box then stops announcing it). It never installs anything: `release` does.
 */
export const releasePlanV1 = z
  .object({
    release: z.string().min(1).max(200),
    version: z.string().regex(/^\d+\.\d+\.\d+$/),
    installsAt: isoTime,
  })
  .strict()
export type ReleasePlanV1 = z.infer<typeof releasePlanV1>

/** Known fields, each optional so a box can tell "not sent" from "sent as null". */
const desiredKnown = {
  protocol: z.literal(FLEET_PROTOCOL),
  pollSeconds: z.number().int().min(POLL_SECONDS.min).max(POLL_SECONDS.max),
  /** The os release to run: `ee upgrade --from <from>` until `name` runs. null = leave as is. */
  release: z.object({ name: z.string().min(1).max(200), from: httpsOrigin }).strict().nullable().optional(),
  /** true: every host answers 503 "paused" (data and services untouched); false: normal. */
  suspended: z.boolean().optional(),
  /** Where `ee backup` sends snapshots; null = no managed backups. */
  backup: backupTargetV1.nullable().optional(),
  /** The platform AI provider for people without their own (billed by the control plane). */
  platformAi: platformAiV1.nullable().optional(),
  /** Take a backup if the last good one is older than this. */
  backupRequestedAt: isoTime.nullable().optional(),
  /**
   * true: the control plane holds no copy of this box's backup key; send it to
   * FLEET_PATHS.escrow (owner decision 2026-11-16: hosting keeps a copy so it
   * can restore a company after a host failure without the owner's recovery
   * code). A box without a sealed key yet does nothing until it has one.
   */
  escrowBackupKey: z.boolean().optional(),
  /** Managed mail on our SES (the company's own SES credentials take precedence in os); null = none. */
  mail: managedMailV1.nullable().optional(),
  /** Managed domains: os's credential for the control plane's domains API; null = none. */
  domains: managedDomainsV1.nullable().optional(),
  /** Every domain claim the company holds (verified or not, with its TXT); null = none to show. */
  claims: z.array(domainClaimV1).max(500).nullable().optional(),
  /** The company's free hosted address (mail + website); null = none (adopted or self-hosted). */
  hostedAddress: hostedAddressV1.nullable().optional(),
  /** Feature `aiUsage`: what to report and how the company is billed for eigenInference; null = no eigenInference. */
  aiUsage: aiUsageDesiredV1.nullable().optional(),
  /** Feature `plan`: the limits os enforces; null = none. */
  plan: planV1.nullable().optional(),
  /** Feature `supportPass`: the help bubble's pass; null = none (self-hosted never gets one). */
  supportPass: supportPassV1.nullable().optional(),
  /** Feature `releasePlan`: the planned update the company reads about; null = none planned. */
  releasePlan: releasePlanV1.nullable().optional(),
  /**
   * Feature `activity`: true = the control plane reads report.activity. An older control plane parses reports
   * strictly and would refuse the whole poll, so the box sends the field only after an answer that said true
   * (like `releasePlan` for `lastUpgrade`).
   */
  activity: z.boolean().optional(),
  /**
   * Feature `fileStorage`: where the company's files live, decided once when the company is made. 'cloud' = the
   * hosting's bucket, one signed request at a time (os asks /api/files/v1 with its `domains` credential); 'disk' =
   * the box's own disk. A box on 'cloud' never goes back: its files would no longer be found.
   */
  fileStorage: z.enum(['disk', 'cloud']).optional(),
}

export const desiredV1 = z.object(desiredKnown).strip()
export type DesiredV1 = z.infer<typeof desiredV1>

/** Parse a desired state and name the top-level fields this box doesn't know (they are ignored, never fatal). */
export function parseDesired(raw: unknown): { desired: DesiredV1; ignoredFields: string[] } {
  const desired = desiredV1.parse(raw)
  const known = new Set(Object.keys(desiredKnown))
  const ignoredFields =
    raw && typeof raw === 'object' ? Object.keys(raw).filter((k) => !known.has(k)).sort() : []
  return { desired, ignoredFields }
}

// ── escrow: a copy of the backup key for the control plane ──────────────────

/** The backup key (32 bytes, base64) decrypts every snapshot, and a snapshot holds the rest (master key, sealed root key). */
export const backupKeyV1 = z.string().regex(/^[A-Za-z0-9+/]{43}=$/)

export const escrowRequestV1 = z
  .object({
    protocol: z.literal(FLEET_PROTOCOL),
    backupKey: backupKeyV1,
  })
  .strict()
export type EscrowRequestV1 = z.infer<typeof escrowRequestV1>

// ── signing ──────────────────────────────────────────────────────────────────

function canonical(method: string, path: string, timestamp: string, body: string): Buffer {
  const bodyHash = createHash('sha256').update(body).digest('hex')
  return Buffer.from(`fleet-v1\n${method.toUpperCase()}\n${path}\n${timestamp}\n${bodyHash}`)
}

/** A new box key: private PKCS8 DER base64 (sealed in ee's secret store), public SPKI DER base64 (sent at enroll). */
export function newBoxKey(): { privateKey: string; publicKey: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  return {
    privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
    publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
  }
}

export function signFleetRequest(input: {
  boxId: string
  privateKey: string
  method: string
  path: string
  body: string
  now: number
}): Record<string, string> {
  const key = createPrivateKey({ key: Buffer.from(input.privateKey, 'base64'), format: 'der', type: 'pkcs8' })
  const timestamp = String(input.now)
  return {
    [FLEET_HEADERS.box]: input.boxId,
    [FLEET_HEADERS.timestamp]: timestamp,
    [FLEET_HEADERS.signature]: sign(null, canonical(input.method, input.path, timestamp, input.body), key).toString('base64'),
  }
}

export type FleetVerifyResult = { ok: true; boxId: string } | { ok: false; reason: 'headers' | 'skew' | 'signature' }

/** The control plane's check, against the box's enrolled public key. Refusing a replayed signature inside the window is the control plane's job. */
export function verifyFleetRequest(input: {
  publicKey: string
  method: string
  path: string
  body: string
  headers: Record<string, string | undefined>
  now: number
}): FleetVerifyResult {
  const boxId = input.headers[FLEET_HEADERS.box]
  const timestamp = input.headers[FLEET_HEADERS.timestamp]
  const signature = input.headers[FLEET_HEADERS.signature]
  if (!boxId || !timestamp || !signature || !/^\d+$/.test(timestamp)) return { ok: false, reason: 'headers' }
  if (Math.abs(input.now - Number(timestamp)) > FLEET_MAX_SKEW_MS) return { ok: false, reason: 'skew' }
  const key = createPublicKey({ key: Buffer.from(input.publicKey, 'base64'), format: 'der', type: 'spki' })
  const good = verify(null, canonical(input.method, input.path, timestamp, input.body), key, Buffer.from(signature, 'base64'))
  return good ? { ok: true, boxId } : { ok: false, reason: 'signature' }
}

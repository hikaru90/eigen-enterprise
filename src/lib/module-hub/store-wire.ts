import { z } from 'zod'
import { moduleIdSchema } from '../../../contracts/module-manifest'
import { moduleReceiptSchema } from '../../../contracts/module-receipt'
import { bundleShaSchema } from './contract'

/**
 * The module store's wire between a box and the hub on eigenEnterprise Cloud (plan/phase-module-store.md).
 * Requests are signed and rate-limited exactly like the other /api/hub/modules calls, and errors have the same
 * shape ({error, code}). A module gets into the store in two steps: its bundle is published as before (the six
 * checks, a signed receipt), then submitted. The makers approve every submitted version; the store shows the
 * newest approved version of a module that was not taken out. Bundles are fetched by sha256 as before.
 *
 * eigenEnterprise-cloud keeps a copy of this file (app/src/lib/server/module-hub/kit/module-store-wire.ts, only
 * the import paths differ): change both together.
 */
export const MODULE_STORE_PATHS = {
  /** GET: every module in the store. */
  modules: '/api/hub/store/modules',
  /** GET: one module; DELETE (its publisher only, empty body): takes it out of the store. */
  module: (moduleId: string) => `/api/hub/store/modules/${moduleId}`,
  /** POST: submits a published version; GET: this install's submissions, newest first. */
  submissions: '/api/hub/store/submissions',
} as const

export const MAX_STORE_MODULES = 500

const semver = z.string().regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/, 'MAJOR.MINOR.PATCH')

/** POST submissions. The publisher name is what the person typed to be shown in the store, never filled in silently. */
export const storeSubmitV1 = z.strictObject({
  v: z.literal(1),
  module_id: moduleIdSchema,
  bundle_sha256: bundleShaSchema,
  publisher: z.string().trim().min(1).max(80),
})
export type StoreSubmitV1 = z.output<typeof storeSubmitV1>

export const STORE_SUBMISSION_STATES = ['waiting', 'approved', 'declined'] as const

export const storeSubmission = z.strictObject({
  module_id: z.string(),
  name: z.string(),
  version: semver,
  bundle_sha256: bundleShaSchema,
  publisher: z.string(),
  state: z.enum(STORE_SUBMISSION_STATES),
  /** Why the makers declined it, in their words; null otherwise. */
  reason: z.string().nullable(),
  submitted_at: z.iso.datetime(),
  decided_at: z.iso.datetime().nullable(),
})
export type StoreSubmission = z.output<typeof storeSubmission>

/**
 * 201 (new) / 200 (submitted before: as it stands). 404 this install never published that bundle; 409 `conflict`:
 * the module id belongs to another publisher in the store, or the version is not higher than the approved one.
 */
export const storeSubmitAnswer = z.strictObject({ submission: storeSubmission })
export const storeSubmissionsAnswer = z.strictObject({ submissions: z.array(storeSubmission) })

export const storeModule = z.strictObject({
  module_id: z.string(),
  name: z.string(),
  description: z.string(),
  publisher: z.string(),
  version: semver,
  bundle_sha256: bundleShaSchema,
  /** When the shown version was approved. */
  updated_at: z.iso.datetime(),
  /** Companies running any version of it now. */
  installs: z.number().int().nonnegative(),
  /** Whether the asking install is its publisher. */
  mine: z.boolean(),
})
export type StoreModule = z.output<typeof storeModule>

export const storeModulesAnswer = z.strictObject({ modules: z.array(storeModule).max(MAX_STORE_MODULES) })

/** GET one module: what an install needs. The box parses `manifest` itself and checks it against the receipt. */
export const storeModuleAnswer = z.strictObject({
  module: storeModule,
  manifest: z.record(z.string(), z.unknown()),
  receipt: moduleReceiptSchema,
})
export type StoreModuleAnswer = z.output<typeof storeModuleAnswer>

/** DELETE answer. Boxes that already installed it keep it. */
export const storeWithdrawAnswer = z.strictObject({ module_id: z.string(), withdrawn: z.literal(true) })

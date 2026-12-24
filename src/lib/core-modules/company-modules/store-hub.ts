import type { z } from 'zod'
import { KernelError } from '$lib/kernel/errors'
import {
  MODULE_STORE_PATHS,
  storeModuleAnswer,
  storeModulesAnswer,
  storeSubmissionsAnswer,
  storeSubmitAnswer,
  storeSubmitV1,
  storeWithdrawAnswer,
  type StoreModule,
  type StoreModuleAnswer,
  type StoreSubmission,
} from '../../module-hub/store-wire'
import { createSignedHubCall, hubJson, hubSentence, type HubAnswer, type HubPublishClientDeps, type SignedHubCall } from './publish/client'
import { PublishPortError } from './publish/port'

/**
 * The box's side of the module store's wire (src/lib/module-hub/store-wire.ts): the same signed
 * requests as publishing. Every answer is parsed with the wire's schemas; a hub that gives no
 * answer, or one this server cannot read, is an error a person reads, never an empty store.
 */
export type ModuleStoreHub = {
  /** What the store shows and what this install submitted; kept for STORE_LIST_TTL_MS. */
  list(): Promise<{ modules: StoreModule[]; submissions: StoreSubmission[] }>
  /** One module as it is in the store now (never from memory). */
  module(id: string): Promise<StoreModuleAnswer>
  submit(input: { moduleId: string; bundleSha256: string; publisher: string }): Promise<StoreSubmission>
  withdraw(id: string): Promise<void>
}

/** The hub takes 60 requests an hour from one server, so the list is asked for at most this often. */
export const STORE_LIST_TTL_MS = 5 * 60_000

export const STORE_UNREACHABLE_SENTENCE = "The module store can't be reached right now. Try again in a few minutes."
export const STORE_NOT_CONFIGURED_SENTENCE = 'This server is not connected to the module store (MODULE_HUB_URL is not set).'

type Listing = { modules: StoreModule[]; submissions: StoreSubmission[] }

export function createModuleStoreHub(
  deps: Pick<HubPublishClientDeps, 'hubUrl' | 'identity' | 'transport' | 'appVersion' | 'now'>,
): ModuleStoreHub {
  const signed = createSignedHubCall(deps)
  let kept: { until: number; listing: Promise<Listing> } | null = null

  const call: SignedHubCall = async (method, path, body) => {
    let res: HubAnswer
    try {
      res = await signed(method, path, body)
    } catch (err) {
      if (!(err instanceof PublishPortError)) throw err
      if (err.reason === 'not_configured') throw new KernelError('hub_unavailable', STORE_NOT_CONFIGURED_SENTENCE, { reason: err.reason })
      if (err.code === 'hub_unavailable') throw new KernelError('hub_unavailable', STORE_UNREACHABLE_SENTENCE, { reason: err.reason, status: err.status, detail: err.message })
      throw new KernelError('permission_denied', err.message, { status: err.status })
    }
    if (res.status >= 200 && res.status < 300) return res
    const details = { status: res.status, detail: hubSentence(res) }
    if (res.status === 429) {
      throw new KernelError('hub_unavailable', 'This server asked the module store too often. Try again in an hour.', { ...details, reason: 'busy' })
    }
    if (res.status >= 500) throw new KernelError('hub_unavailable', STORE_UNREACHABLE_SENTENCE, { ...details, reason: 'busy' })
    // The hub's own sentence says what is wrong (another publisher's id, a version that is not higher, …).
    const said = hubSentence(res) ?? `The module store refused this (HTTP ${res.status}).`
    throw new KernelError(res.status === 403 ? 'permission_denied' : 'invalid_input', said, details)
  }

  function read<T extends z.ZodType>(schema: T, res: HubAnswer): z.output<T> {
    const parsed = schema.safeParse(hubJson(res))
    if (parsed.success) return parsed.data
    const issue = parsed.error.issues[0]
    throw new KernelError('invalid_output', 'The module store answered something this server does not understand. Update eigenEnterprise and try again.', {
      detail: `${issue?.path.join('.') || '(root)'}: ${issue?.message ?? 'invalid'}`,
    })
  }

  async function fetchListing(): Promise<Listing> {
    const [modules, submissions] = await Promise.all([
      call('GET', MODULE_STORE_PATHS.modules, ''),
      call('GET', MODULE_STORE_PATHS.submissions, ''),
    ])
    return { modules: read(storeModulesAnswer, modules).modules, submissions: read(storeSubmissionsAnswer, submissions).submissions }
  }

  return {
    async list() {
      const now = deps.now().getTime()
      if (!kept || now >= kept.until) {
        const mine = { until: now + STORE_LIST_TTL_MS, listing: fetchListing() }
        kept = mine
        // A failure is not kept: the next look asks again.
        mine.listing.catch(() => {
          if (kept === mine) kept = null
        })
      }
      return structuredClone(await kept.listing)
    },

    async module(id) {
      const answer = read(storeModuleAnswer, await call('GET', MODULE_STORE_PATHS.module(encodeURIComponent(id)), ''))
      if (answer.module.module_id !== id) {
        throw new KernelError('invalid_output', `The module store answered with “${answer.module.module_id}” instead of “${id}”.`, { module: id })
      }
      return answer
    },

    async submit(input) {
      const body = storeSubmitV1.parse({ v: 1, module_id: input.moduleId, bundle_sha256: input.bundleSha256, publisher: input.publisher })
      try {
        const { submission } = read(storeSubmitAnswer, await call('POST', MODULE_STORE_PATHS.submissions, JSON.stringify(body)))
        if (submission.module_id !== input.moduleId || submission.bundle_sha256 !== input.bundleSha256) {
          throw new KernelError('invalid_output', 'The module store answered for another module than the one that was sent.', { module: input.moduleId })
        }
        return submission
      } finally {
        kept = null
      }
    },

    async withdraw(id) {
      try {
        const answer = read(storeWithdrawAnswer, await call('DELETE', MODULE_STORE_PATHS.module(encodeURIComponent(id)), ''))
        if (answer.module_id !== id) throw new KernelError('invalid_output', 'The module store answered for another module than the one that was taken out.', { module: id })
      } finally {
        kept = null
      }
    },
  }
}

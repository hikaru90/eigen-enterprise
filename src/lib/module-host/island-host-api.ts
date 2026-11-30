import type { ActionResult } from '@sveltejs/kit'
import { applyAction, deserialize } from '$app/forms'
import { goto, invalidateAll } from '$app/navigation'
import {
  ISLAND_HOST_GLOBAL,
  type IslandClientEntry,
  type IslandHostApi,
} from '../../../contracts/official-module'
import { publicEnv } from './island-public-env'

/**
 * The browser side of the page host (plan/phase-module-releases.md §9): what islands reach the
 * core router through (`window.__eigenIslandHost`). After every invalidation or form post it calls
 * the mounted IslandHost's `sync`, which hands the island its new props.
 */
type Sync = () => Promise<void>

export type IslandHostDeps = {
  goto: IslandHostApi['goto']
  invalidateAll: () => Promise<void>
  applyAction: (result: ActionResult) => Promise<void>
  deserialize: (text: string) => ActionResult
  publicEnv: Record<string, string>
  /** The core's current page.data (island included; removed here). */
  pageData: () => Record<string, unknown>
  fetch: typeof fetch
  sync: () => Promise<void>
}

/** The host API over explicit dependencies (the real ones in `installIslandHost`). */
export function createIslandHostApi(deps: IslandHostDeps): IslandHostApi {
  return {
    goto: (href, opts) => deps.goto(href, opts),
    invalidateAll: async () => {
      await deps.invalidateAll()
      await deps.sync()
    },
    publicEnv: deps.publicEnv,
    coreData: () => {
      const { island: _island, ...rest } = deps.pageData()
      return rest
    },
    submit: async (form, submitter) => {
      // As use:enhance: the submitter's formaction wins, its name/value goes with the data.
      const action =
        submitter && submitter.hasAttribute('formaction')
          ? (submitter as HTMLButtonElement).formAction
          : form.action
      const body = submitter ? new FormData(form, submitter) : new FormData(form)
      const response = await deps.fetch(action, {
        method: 'POST',
        body,
        headers: { accept: 'application/json', 'x-sveltekit-action': 'true' },
        cache: 'no-store',
      })
      const result = deps.deserialize(await response.text())
      if (result.type === 'success') await deps.invalidateAll()
      await deps.applyAction(result)
      await deps.sync()
      return result
    },
  }
}

let current: Sync | null = null

/** Put the host API on `window` for the mounted IslandHost; returns its removal. */
export function installIslandHost(sync: Sync, pageData: () => Record<string, unknown>): () => void {
  current = sync
  const api = createIslandHostApi({
    goto,
    invalidateAll,
    applyAction,
    deserialize: (text) => deserialize(text),
    publicEnv: { ...publicEnv } as Record<string, string>,
    pageData,
    fetch: (...args) => fetch(...args),
    sync: async () => {
      if (current) await current()
    },
  })
  ;(window as unknown as Record<string, unknown>)[ISLAND_HOST_GLOBAL] = api
  return () => {
    if (current !== sync) return
    current = null
    delete (window as unknown as Record<string, unknown>)[ISLAND_HOST_GLOBAL]
  }
}

/** Load an island client entry (a seam: component specs replace it). */
export async function importIslandEntry(url: string): Promise<IslandClientEntry> {
  const entry = (await import(/* @vite-ignore */ url)) as Partial<IslandClientEntry>
  if (typeof entry.hydrate !== 'function')
    throw new Error(`island entry ${url} exports no hydrate()`)
  return entry as IslandClientEntry
}

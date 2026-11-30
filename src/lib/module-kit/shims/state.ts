/**
 * `$app/state` inside a module island: `page` from the island's props (reactive: the props are
 * `$state`). Supported: page (url, params, data, form, status, error, route, state).
 */
import { island, islandHost, islandProps, shallow } from './island.svelte'

export const page = {
  get url() {
    return new URL(islandProps().url, window.location.origin)
  },
  get params() {
    return islandProps().params
  },
  /** As SvelteKit: the core's layout data (IslandHostApi.coreData, taken on hydrate and every update), then the module's. */
  get data() {
    return { ...island.coreData, ...islandProps().data }
  },
  get form() {
    return islandProps().form
  },
  get status() {
    return islandProps().status
  },
  get error() {
    return null
  },
  get route() {
    return { id: null }
  },
  /** The core's page.state (§13 shallow routing), re-read after this island's replaceState/pushState. */
  get state() {
    void shallow.tick
    return islandHost().pageState()
  },
}

/**
 * `$app/state` inside a module island: `page` from the island's props (reactive: the props are
 * `$state`). Supported: page (url, params, data, form, status, error, route, state).
 */
import { islandProps } from './island.svelte'

export const page = {
  get url() {
    return new URL(islandProps().url, window.location.origin)
  },
  get params() {
    return islandProps().params
  },
  get data() {
    return islandProps().data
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
  get state() {
    return {}
  },
}

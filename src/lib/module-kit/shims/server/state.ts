/**
 * `$app/state` in a module's SERVER bundle: `page` from the island props `render()` received
 * (data = {...coreData, ...data}, form, url, params, status); `navigating` and `updated` are inert
 * (no navigation and no new version during a server render).
 */
import { renderPageData, renderProps } from './render-props'

export const page = {
  get url() {
    return new URL(renderProps().url)
  },
  get params() {
    return renderProps().params
  },
  get data() {
    return renderPageData()
  },
  get form() {
    return renderProps().form
  },
  get status() {
    return renderProps().status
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

export const navigating = {
  from: null,
  to: null,
  type: null,
  willUnload: null,
  delta: null,
  complete: null,
}

export const updated = {
  current: false,
  check: async (): Promise<boolean> => false,
}

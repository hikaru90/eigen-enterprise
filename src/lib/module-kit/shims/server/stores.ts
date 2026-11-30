/**
 * `$app/stores` in a module's SERVER bundle: `page` is a store of the render-time `page`
 * (./state.ts); `navigating` (null) and `updated` (false) are inert.
 */
import { readable } from 'svelte/store'
import { page as pageState } from './state'

export const page = {
  subscribe(run: (value: unknown) => void) {
    run({
      url: pageState.url,
      params: pageState.params,
      data: pageState.data,
      form: pageState.form,
      status: pageState.status,
      error: pageState.error,
      route: pageState.route,
      state: pageState.state,
    })
    return () => {}
  },
}

export const navigating = readable(null)

export const updated = { ...readable(false), check: async (): Promise<boolean> => false }

export function getStores() {
  return { page, navigating, updated }
}

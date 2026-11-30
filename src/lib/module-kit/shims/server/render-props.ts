/**
 * The props of the island being rendered on the server (plan/phase-module-releases.md §9). A module's
 * server bundle maps `$app/state` / `$app/stores` to stand-ins that read these, because the core's
 * own `$app/state` only works inside the core's SvelteKit render. `svelte/server` renders
 * synchronously, so the generated `render(props)` sets them for exactly one render.
 */
import type { IslandProps } from '../../../../../contracts/official-module'

let current: IslandProps | null = null

/** Runs `fn` (one synchronous server render) with `props` as the current island props. */
export function withRenderProps<T>(props: IslandProps, fn: () => T): T {
  const outer = current
  current = props
  try {
    return fn()
  } finally {
    current = outer
  }
}

/** The props of the render in progress; throws outside one (a stand-in read in a load, say). */
export function renderProps(): IslandProps {
  if (!current)
    throw new Error(
      'official module: $app/state was read on the server outside a page render (only components may read it)',
    )
  return current
}

/** `page.data` as SvelteKit gives a page: the core's layout data, then the module's (module keys win). */
export function renderPageData(): Record<string, unknown> {
  const p = renderProps()
  return { ...(p.coreData ?? {}), ...p.data }
}

/**
 * The island's own state (plan/phase-module-releases.md §9). An official-module page runs in the
 * browser with its own Svelte runtime, outside the core's SvelteKit router; the client build maps
 * `$app/*` to the small shims next to this file, which read the island's props from here and reach
 * the core router through `window.__eigenIslandHost` (contract `IslandHostApi`).
 *
 * One island is on screen at a time: the generated client entry sets `island.props` on hydrate and
 * on every `update(props)`; `enhance` sets `form` after an action.
 */
import {
  ISLAND_HOST_GLOBAL,
  type IslandHostApi,
  type IslandProps,
} from '../../../../contracts/official-module'

export const island: { props: IslandProps | null; coreData: Record<string, unknown> } = $state({
  props: null,
  coreData: {},
})

/** The current island props; throws before the first hydrate (a shim used outside an island). */
export function islandProps(): IslandProps {
  if (!island.props) throw new Error('module island: no island props (used before hydrate)')
  return island.props
}

/** The core's island host; throws when the core page host has not installed it. */
export function islandHost(): IslandHostApi {
  const host = (window as unknown as Record<string, IslandHostApi | undefined>)[ISLAND_HOST_GLOBAL]
  if (!host)
    throw new Error(`module island: window.${ISLAND_HOST_GLOBAL} is missing (no core page host)`)
  return host
}

/**
 * The island's own state (plan/phase-module-releases.md §9). An official-module page runs in the
 * browser with its own Svelte runtime, outside the core's SvelteKit router; the client build maps
 * `$app/*` to the small shims next to this file, which read the island's props from here and reach
 * the core router through `window.__eigenIslandHost` (contract `IslandHostApi`).
 *
 * One island of a bundle is on screen at a time: the generated client entry sets `island.props` on
 * hydrate and on every `update(props)`; `enhance` sets `form` after an action. An embed (§11) gets
 * its own host API through `hydrate(target, props, host)`, kept in `islandHostOf` (bundles are
 * separate copies, so a page of one module and an embed of another each keep their own).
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

let ownHost: IslandHostApi | null = null
let live = false

/**
 * The generated entry's hydrate: claims this bundle's island state (one island per bundle on
 * screen; a second one, e.g. a module's embed placed on that module's own page, fails loud) and
 * keeps the host API it was given (an embed's), or none (the window's).
 */
export function claimIsland(host: IslandHostApi | undefined): void {
  if (live)
    throw new Error(
      'module island: this module already has an island on screen; one module cannot show two islands at once (an embed on its own module’s page)',
    )
  live = true
  ownHost = host ?? null
}

/** The generated entry's destroy. */
export function releaseIsland(): void {
  live = false
  ownHost = null
}

/** The island's host: the one hydrate was given, else the core's on window; throws when neither. */
export function islandHost(): IslandHostApi {
  if (ownHost) return ownHost
  const host = (window as unknown as Record<string, IslandHostApi | undefined>)[ISLAND_HOST_GLOBAL]
  if (!host)
    throw new Error(`module island: window.${ISLAND_HOST_GLOBAL} is missing (no core page host)`)
  return host
}

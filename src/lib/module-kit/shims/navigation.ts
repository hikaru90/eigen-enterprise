/**
 * `$app/navigation` inside a module island: navigation and refresh go through the core router.
 * Supported: goto, invalidate, invalidateAll. Any other name fails the module build (not exported).
 */
import { islandHost } from './island.svelte'

export const goto: (
  href: string | URL,
  opts?: {
    replaceState?: boolean
    noScroll?: boolean
    keepFocus?: boolean
    invalidateAll?: boolean
  },
) => Promise<void> = (href, opts) => islandHost().goto(String(href), opts)

export const invalidateAll = (): Promise<void> => islandHost().invalidateAll()

/**
 * The island host has no per-dependency invalidation (`IslandHostApi`), so `invalidate(dep)` reruns
 * every load, which is what invalidateAll does: more work, same result.
 */
export const invalidate = (_dep: string | URL | ((url: URL) => boolean)): Promise<void> =>
  islandHost().invalidateAll()

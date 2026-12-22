<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import { afterNavigate, beforeNavigate, onNavigate } from '$app/navigation'
  import { page } from '$app/state'
  import { htmlAttr as attr } from '$lib/module-host/html-attr'
  import { installIslandHost } from '$lib/module-host/island-host-api'
  import {
    createIslandMount,
    syncAllIslands,
    syncIslandsOnHistory,
  } from '$lib/module-host/island-mount'
  import { islandNavigation } from '$lib/module-host/island-navigation'
  import type { IslandPayload } from '$lib/module-host/page'

  /**
   * An official module's page (plan/phase-module-releases.md §9): the server HTML of its island,
   * hydrated in the browser by the island's own client entry. New core data (navigation,
   * invalidation, a form result) goes to the island as `update(props)`; another entry (another
   * page of the module, another version) is destroyed and the new one hydrated on fresh HTML.
   */
  let { island, form }: { island: IslandPayload; form: unknown } = $props()

  // The island owns this markup once hydrated: Svelte prints it once and never re-renders it.
  // Printed INSIDE its own element: the module's server render carries Svelte's own hydration
  // markers (`<!---->`), and the core's {@html} ends at the first empty comment among its
  // top-level nodes, so bare module html ended the block early (hydration_mismatch: the whole
  // layout re-rendered). Wrapped, the block is one element followed by the core's anchor.
  const initialHtml = untrack(() => `<div data-island="${attr(island.id)}">${island.html}</div>`)

  let shell: HTMLElement
  /** The module's root: the element the wrapped server html put first in `shell`. */
  const target = () => shell.firstElementChild as HTMLElement
  const mount = createIslandMount({
    target,
    // The page's `[data-island]` element: `data-hydrated` once the module's entry owns it.
    hydratedOn: target,
    current: () => ({ ...island, props: { ...island.props, form: form ?? null } }),
  })

  onMount(() => {
    const uninstall = installIslandHost(
      () => syncAllIslands(),
      () => page.data as Record<string, unknown>,
    )
    // Back/Forward over a shallow entry (pushState) is no navigation: the island re-reads page.state.
    const stopHistory = syncIslandsOnHistory(window)
    void mount.sync()
    return () => {
      stopHistory()
      uninstall()
      mount.destroy()
    }
  })

  // §13: the core router's lifecycle reaches the islands through the page's one hub.
  beforeNavigate((nav) => islandNavigation.before(nav))
  onNavigate((nav) => islandNavigation.on(nav))
  afterNavigate((nav) => {
    void mount.sync()
    void islandNavigation.after(nav, () => syncAllIslands())
  })
</script>

<svelte:head>
  {#if island.uiKit}
    <link rel="modulepreload" href={island.uiKit} />
    <link rel="modulepreload" href={island.client} />
  {/if}
  {#each island.css as href (href)}
    <link rel="stylesheet" {href} />
  {/each}
  <!-- eslint-disable-next-line svelte/no-at-html-tags -- the module's own server render -->
  {@html island.head}
</svelte:head>

<div bind:this={shell} class="contents">
  <!-- eslint-disable-next-line svelte/no-at-html-tags -- the module's own server render -->
  {@html initialHtml}
</div>

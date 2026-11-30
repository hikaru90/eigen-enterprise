<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import { afterNavigate, beforeNavigate, onNavigate } from '$app/navigation'
  import { page } from '$app/state'
  import { installIslandHost } from '$lib/module-host/island-host-api'
  import { createIslandMount, syncAllIslands } from '$lib/module-host/island-mount'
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
  const initialHtml = untrack(() => island.html)

  let target: HTMLElement
  const mount = createIslandMount({
    target: () => target,
    current: () => ({ ...island, props: { ...island.props, form: form ?? null } }),
  })

  onMount(() => {
    const uninstall = installIslandHost(
      () => syncAllIslands(),
      () => page.data as Record<string, unknown>,
    )
    void mount.sync()
    return () => {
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
  {#each island.css as href (href)}
    <link rel="stylesheet" {href} />
  {/each}
  <!-- eslint-disable-next-line svelte/no-at-html-tags -- the module's own server render -->
  {@html island.head}
</svelte:head>

<div bind:this={target} data-island={island.id}>
  <!-- eslint-disable-next-line svelte/no-at-html-tags -- the module's own server render -->
  {@html initialHtml}
</div>

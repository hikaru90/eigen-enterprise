<script lang="ts">
  import type { IslandInstance } from '../../../contracts/official-module'
  import { onMount, tick, untrack } from 'svelte'
  import { afterNavigate } from '$app/navigation'
  import { page } from '$app/state'
  import { importIslandEntry, installIslandHost } from '$lib/module-host/island-host-api'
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
  let instance: IslandInstance | null = null
  let entryUrl: string | null = null
  let queue: Promise<void> = Promise.resolve()

  async function apply(): Promise<void> {
    await tick()
    const next = island
    const props = { ...next.props, form: form ?? null }
    if (instance && entryUrl === next.client) {
      instance.update(props)
      return
    }
    if (instance) {
      instance.destroy()
      instance = null
      // eslint-disable-next-line svelte/no-dom-manipulating -- the island owns this subtree, not the core runtime
      target.innerHTML = next.html
    }
    entryUrl = next.client
    const entry = await importIslandEntry(next.client)
    instance = entry.hydrate(target, props)
  }

  /** Bring the island in line with the current props; calls run one after another. */
  function sync(): Promise<void> {
    // A failed run still rejects for its caller; the next run starts regardless.
    const run = queue.catch(() => undefined).then(apply)
    queue = run
    return run
  }

  onMount(() => {
    const uninstall = installIslandHost(sync, () => page.data as Record<string, unknown>)
    void sync()
    return () => {
      uninstall()
      instance?.destroy()
      instance = null
    }
  })

  afterNavigate(() => {
    void sync()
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

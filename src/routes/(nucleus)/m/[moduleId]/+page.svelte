<script lang="ts">
  import type { PageProps } from './$types'
  import IslandHost from '$lib/components/island-host.svelte'
  import ModuleOverview from './module-overview.svelte'
  import { docTitle } from '$lib/shell/title'

  /**
   * /m/<id>: an official module's own page there (its island, plan/phase-module-releases.md §9),
   * else the module's overview.
   */
  let { data, form }: PageProps = $props()
</script>

<!-- A module's own page titles itself (shell-guard checks modules/*/routes); the overview is titled here. -->
<svelte:head>
  {#if !data.island}<title>{docTitle(data.module.name)}</title>{/if}
</svelte:head>

{#if data.island}
  <IslandHost island={data.island} {form} />
{:else}
  <ModuleOverview {data} />
{/if}

<style>
  /* Support's desk is an app pane like Messages (owner 2026-12-21): its root is flex-1/h-full, so the island's
     box stays out of the layout — the desk fills the pane's height, its chat list rail stretches to the bottom
     and only the list, the chat and the details scroll, never the whole pane. */
  :global(div[data-island='support']) {
    display: contents;
  }
</style>

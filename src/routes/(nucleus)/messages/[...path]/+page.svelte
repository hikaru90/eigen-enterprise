<script lang="ts">
  import type { PageProps } from './$types'
  import IslandHost from '$lib/components/island-host.svelte'

  /** Messages (/messages, the full-bleed chat): an official module (plan/phase-module-releases.md §10), served by the page host. */
  let { data, form }: PageProps = $props()
</script>

<IslandHost island={data.island} {form} />

<style>
  /* The chat fills the shell's main area (its root is flex-1/h-full): the island's box stays out of the layout. */
  :global(div[data-island='messages']) {
    display: contents;
  }
</style>

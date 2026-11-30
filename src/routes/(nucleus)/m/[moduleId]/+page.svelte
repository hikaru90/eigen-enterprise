<script lang="ts">
  import type { PageProps } from './$types'
  import IslandHost from '$lib/components/island-host.svelte'
  import ModuleOverview from './module-overview.svelte'

  /**
   * /m/<id>: an official module's own page there (its island, plan/phase-module-releases.md §9),
   * else the module's overview.
   */
  let { data, form }: PageProps = $props()
</script>

{#if data.island}
  <IslandHost island={data.island} {form} />
{:else}
  <ModuleOverview {data} />
{/if}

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

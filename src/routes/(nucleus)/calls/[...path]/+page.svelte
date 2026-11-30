<script lang="ts">
  import type { PageProps } from './$types'
  import IslandHost from '$lib/components/island-host.svelte'

  /** Calls (/calls, a call's tab, its transcript): an official module (plan/phase-module-releases.md §10), served by the page host. */
  let { data, form }: PageProps = $props()
</script>

<IslandHost island={data.island} {form} />

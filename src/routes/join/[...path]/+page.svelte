<script lang="ts">
  import type { PageProps } from './$types'
  import IslandHost from '$lib/components/island-host.svelte'

  /** A guest's call link /join/<token> (Calls, an official module, plan/phase-module-releases.md §10), outside the shell. */
  let { data, form }: PageProps = $props()
</script>

<IslandHost island={data.island} {form} />

<script lang="ts">
  import type { PageProps } from './$types'
  import IslandHost from '$lib/components/island-host.svelte'

  /** Contribute → Modules, the module hub (an official module, plan/phase-module-releases.md step 3), served by the page host. */
  let { data, form }: PageProps = $props()
</script>

<IslandHost island={data.island} {form} />

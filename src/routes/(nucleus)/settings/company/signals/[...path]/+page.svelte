<script lang="ts">
  import type { PageProps } from './$types'
  import IslandHost from '$lib/components/island-host.svelte'

  /** Settings → Company → What was sent: Product signals (an official module, plan/phase-module-releases.md §10), served by the page host inside the Settings layout. */
  let { data, form }: PageProps = $props()
</script>

<IslandHost island={data.island} {form} />

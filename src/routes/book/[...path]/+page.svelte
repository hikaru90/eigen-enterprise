<script lang="ts">
  import type { PageProps } from './$types'
  import IslandHost from '$lib/components/island-host.svelte'

  /** A member's public booking page /book/<slug> (Calendar, an official module, Contribute 70ec4809), outside the shell. */
  let { data, form }: PageProps = $props()
</script>

<IslandHost island={data.island} {form} />

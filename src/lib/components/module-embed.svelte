<script lang="ts">
  import type { EmbedPayload } from '$lib/module-host/embed'
  import ModuleEmbedIsland from './module-embed-island.svelte'

  /**
   * One official module's embed inside a host page (plan/phase-module-releases.md §11). `embed` is
   * what the host's load got from `loadEmbed(event, '<id>.<name>')`: null (module not loaded or
   * switched off) renders nothing, like a switched-off plugin.
   */
  let { embed }: { embed: EmbedPayload | null } = $props()
</script>

{#if embed}
  <ModuleEmbedIsland {embed} />
{/if}

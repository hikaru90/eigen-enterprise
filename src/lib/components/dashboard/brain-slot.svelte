<script lang="ts">
  /**
   * The dashboard's Company brain section (wish 57d4249f × the eigenMesh port): the next
   * lightning question and what the brain noticed (patterns). Both components fetch once on
   * mount (GET /api/memory/lightning, /api/memory/patterns → memory.lightning_next /
   * memory.patterns), so their AI calls never hold up the dashboard's load.
   * `live` is off in harnesses and specs that render the dashboard without those routes.
   */
  import BrainPatterns from '$lib/components/memory/brain-patterns.svelte'
  import LightningCard from '$lib/components/memory/lightning-card.svelte'

  let { live = false }: { live?: boolean } = $props()
</script>

{#if live}
  <div class="flex flex-col gap-3" data-testid="dashboard-brain-slot">
    <LightningCard />
    <BrainPatterns limit={2} />
  </div>
{/if}

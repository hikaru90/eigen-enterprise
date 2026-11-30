<script lang="ts">
  import { page } from '$app/state'

  let { data }: { data: { text: string } } = $props()
</script>

<p class="text-lg">{data.text}</p>
<!-- page.data is the core's layout data + the module's, as SvelteKit gives a page. -->
{#if page.data.shell}<p data-testid="hello-in-shell">inside the shell</p>{/if}

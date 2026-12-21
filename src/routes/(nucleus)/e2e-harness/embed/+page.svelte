<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import type { PageProps } from './$types'
  import ModuleEmbed from '$lib/components/module-embed.svelte'
  import { docTitle } from '$lib/shell/title'

  /** Dev/e2e only: a core page with the hello.card embed (see +page.server.ts). */
  let { data }: PageProps = $props()
</script>

<svelte:head>
  <title>{docTitle('Embed harness')}</title>
</svelte:head>

<section class="flex flex-col gap-4 p-6">
  <Heading level={1} class="text-foreground">Embed harness</Heading>
  <p data-testid="host-loads">Host loads: {data.hostLoads}</p>
  {#if !data.card}<p data-testid="no-card">No hello card</p>{/if}
  <ModuleEmbed embed={data.card} />
</section>

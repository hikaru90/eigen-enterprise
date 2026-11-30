<script lang="ts">
  import type { PageProps } from './$types'
  import ModuleEmbed from '$lib/components/module-embed.svelte'
  import PageFrame from '$lib/components/page/page-frame.svelte'
  import PageHeader from '$lib/components/page/page-header.svelte'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'

  /**
   * /contribute ("Make a wish"): what people wished for, voted on, and picked up by an agent. The
   * board is the Make a wish module's embed (contribute.board).
   */
  let { data }: PageProps = $props()
</script>

<svelte:head>
  <title>{docTitle(m.wish_name())}</title>
</svelte:head>

<PageFrame testid="contribute">
  <PageHeader
    title={m.wish_name()}
    part="contribute"
  >
    {#snippet info()}
      <p>{m.wish_page_info({ company: data.companyName ?? m.wish_page_your_company() })}</p>
    {/snippet}
  </PageHeader>
  <div class="mt-6">
    <ModuleEmbed embed={data.board} />
  </div>
</PageFrame>

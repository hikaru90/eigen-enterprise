<script lang="ts">
  import type { PageProps } from './$types'
  import { docTitle } from '$lib/shell/title'

  /** The address an embed's forms post to; it has nothing to show on its own. */
  let { data }: PageProps = $props()
</script>

<svelte:head>
  <title>{docTitle(data.embed, 'Embed')}</title>
</svelte:head>

<section class="flex flex-col gap-2 p-6">
  <h1 class="text-xl font-medium text-foreground">Embed {data.embed}</h1>
  <p class="text-muted-foreground">
    This address receives the form actions of the embed {data.embed}. The embed itself appears
    inside the pages that place it.
  </p>
</section>

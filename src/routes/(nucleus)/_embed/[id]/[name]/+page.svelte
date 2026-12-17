<script lang="ts">
  import type { PageProps } from './$types'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'

  /** The address an embed's forms post to; it has nothing to show on its own. */
  let { data }: PageProps = $props()
</script>

<svelte:head>
  <title>{docTitle(data.embed, m.embed_title())}</title>
</svelte:head>

<section class="flex flex-col gap-2 p-6">
  <h1 class="text-xl font-medium text-foreground">{m.embed_heading({ embed: data.embed })}</h1>
  <p class="text-muted-foreground">
    {m.embed_body({ embed: data.embed })}
  </p>
</section>

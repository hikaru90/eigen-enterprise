<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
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
  <Heading level={1}>{m.embed_heading({ embed: data.embed })}</Heading>
  <p class="text-muted-foreground">
    {m.embed_body({ embed: data.embed })}
  </p>
</section>

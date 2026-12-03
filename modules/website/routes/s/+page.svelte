<script lang="ts">
  import type { load } from './+page.server'
  import { resolve } from '$app/paths'
  import PublicSurface from '$lib/components/page/public-surface.svelte'
  import type { PageProps } from '$lib/module-kit/types'
  import { m } from '$lib/paraglide/messages.js'

  /** The public company site's index: for visitors, named after the company. */
  let { data }: PageProps<typeof load> = $props()
  const siteName = $derived(data.companyName ?? m.website_public_our_website())
</script>

<svelte:head>
  <title
    >{data.companyName
      ? m.website_public_pages_title({ company: data.companyName })
      : m.website_public_pages()}</title
  >
</svelte:head>

<PublicSurface>
  <main class="mx-auto w-full max-w-3xl px-4 py-10 sm:px-5">
    <h1 class="text-2xl font-semibold tracking-tight">{siteName}</h1>
    <p class="mt-1 text-sm text-muted-foreground">{m.website_public_pages()}</p>
    {#if data.pages.length === 0}
      <p class="mt-6 text-muted-foreground">{m.website_public_no_pages()}</p>
    {:else}
      <ul class="mt-6 space-y-2">
        {#each data.pages as page (page.slug)}
          <li>
            <a class="underline underline-offset-4" href={resolve(`/s/${page.slug}`)}
              >{page.title}</a
            >
            {#if page.draft}<span class="ml-2 text-sm text-muted-foreground"
                >{m.website_public_draft_note()}</span
              >{/if}
          </li>
        {/each}
      </ul>
    {/if}
  </main>
</PublicSurface>

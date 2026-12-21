<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import { resolve } from '$app/paths'
  import { page } from '$app/state'
  import PublicSurface from '$lib/components/page/public-surface.svelte'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * Errors on the public company site: for site visitors, so no "Sign in"
   * and no app chrome — just the way back to the site's pages.
   */
  const isNotFound = $derived(page.status === 404)
  const heading = $derived(isNotFound ? m.ui_error_not_found() : m.ui_error_something_wrong())
</script>

<svelte:head><title>{heading}</title></svelte:head>

<PublicSurface>
  <main
    class="mx-auto flex w-full max-w-md flex-col items-center px-4 pt-16 pb-16 text-center"
    data-testid="site-error"
  >
    <p class="text-xs text-muted-foreground tabular-nums">{m.ui_error_status({ status: page.status })}</p>
    <Heading level={1} class="mt-2">{heading}</Heading>
    <p class="mt-2 text-sm text-muted-foreground">
      {isNotFound ? m.auth_site_error_gone() : m.auth_site_error_retry()}
    </p>
    <a
      href={resolve('/s')}
      class="mt-8 text-sm font-medium underline underline-offset-4"
      data-testid="site-error-back">{m.auth_site_error_all_pages()}</a
    >
  </main>
</PublicSurface>

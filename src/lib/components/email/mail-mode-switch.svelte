<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- hrefs go through appHref(), which calls resolve() */
  import { m } from '$lib/paraglide/messages.js'
  import type { Pathname } from '$app/types'
  import { appHref } from '$lib/shell/href'

  /**
   * The Email area's "Mailbox | Studio" switch (wish round 12-10): the same two-segment control as the calendar's
   * "Work week | Full week" (modules/calendar/ui/week-view-toggle.svelte), as links. A click remembers the mode in
   * a cookie — a UI convenience only, so /m/email opens it next time.
   */
  type Mode = 'mailbox' | 'studio'
  let {
    mode,
    hrefs,
    cookie,
  }: { mode: Mode; hrefs: Record<Mode, Pathname>; cookie: string } = $props()
  const LABELS: Record<Mode, () => string> = { mailbox: m.email_mode_mailbox, studio: m.email_mode_studio }
  const MODES: readonly Mode[] = ['mailbox', 'studio']

  function remember(next: Mode) {
    document.cookie = `${cookie}=${next}; path=/; max-age=31536000; samesite=lax`
  }
</script>

<div class="flex w-fit rounded-md border border-border p-0.5" role="group" aria-label={m.email_mode_nav()} data-testid="email-mode">
  {#each MODES as md (md)}
    <a
      href={appHref(hrefs[md])}
      aria-current={mode === md ? 'page' : undefined}
      onclick={() => remember(md)}
      class="rounded px-3 py-1 text-xs focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none {mode === md
        ? 'bg-muted font-medium text-foreground'
        : 'text-muted-foreground hover:text-foreground'}"
      data-testid="email-mode-{md}">{LABELS[md]()}</a
    >
  {/each}
</div>

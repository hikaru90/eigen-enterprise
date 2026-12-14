<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- hrefs go through appHref(), which calls resolve() */
  import Inbox from '@lucide/svelte/icons/inbox'
  import Palette from '@lucide/svelte/icons/palette'
  import { m } from '$lib/paraglide/messages.js'
  import type { Pathname } from '$app/types'
  import { appHref } from '$lib/shell/href'

  /**
   * The Email area's "Mailbox | Studio" switch (wish round 12-10): the same two-segment control as the calendar's
   * "Work week | Full week" (modules/calendar/ui/week-view-toggle.svelte), as links. A click remembers the mode in
   * a cookie — a UI convenience only, so /m/email opens it next time. It is the area's first choice, so it sits
   * left under the title as the larger pill track (PageHeader `lead`); the mode's tabs sit quieter below it.
   */
  type Mode = 'mailbox' | 'studio'
  let {
    mode,
    hrefs,
    cookie,
  }: { mode: Mode; hrefs: Record<Mode, Pathname>; cookie: string } = $props()
  const LABELS: Record<Mode, () => string> = { mailbox: m.email_mode_mailbox, studio: m.email_mode_studio }
  const MODES: readonly Mode[] = ['mailbox', 'studio']
  const ICONS = { mailbox: Inbox, studio: Palette } as const

  function remember(next: Mode) {
    document.cookie = `${cookie}=${next}; path=/; max-age=31536000; samesite=lax`
  }
</script>

<div class="flex w-fit gap-0.5 rounded-full bg-muted p-1" role="group" aria-label={m.email_mode_nav()} data-testid="email-mode">
  {#each MODES as md (md)}
    {@const Icon = ICONS[md]}
    <a
      href={appHref(hrefs[md])}
      aria-current={mode === md ? 'page' : undefined}
      onclick={() => remember(md)}
      class="inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring {mode ===
      md
        ? 'bg-card text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.08)]'
        : 'text-muted-foreground hover:text-foreground'}"
      data-testid="email-mode-{md}"><Icon class="size-4" aria-hidden="true" />{LABELS[md]()}</a
    >
  {/each}
</div>

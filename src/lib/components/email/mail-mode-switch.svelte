<script lang="ts">
  import Inbox from '@lucide/svelte/icons/inbox'
  import Palette from '@lucide/svelte/icons/palette'
  import { m } from '$lib/paraglide/messages.js'
  import type { Pathname } from '$app/types'
  import PillTabs from '$lib/components/page/pill-tabs.svelte'

  /**
   * The Email area's "Mailbox | Studio" switch (wish round 12-10): the one sliding segmented control (PillTabs),
   * as links. A click remembers the mode in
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

<PillTabs
  role="group"
  label={m.email_mode_nav()}
  testId="email-mode"
  tabTestId={(md) => `email-mode-${md}`}
  current={mode}
  tabs={MODES.map((md) => ({ id: md, label: LABELS[md](), href: hrefs[md], icon: ICONS[md], onclick: () => remember(md) }))}
/>

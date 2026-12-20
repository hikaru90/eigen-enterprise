<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- data-held hrefs go through appHref(), which calls resolve() */
  import type { Snippet } from 'svelte'
  import CircleAlert from '@lucide/svelte/icons/circle-alert'
  import Menu from '@lucide/svelte/icons/menu'
  import PanelLeftClose from '@lucide/svelte/icons/panel-left-close'
  import PanelLeftOpen from '@lucide/svelte/icons/panel-left-open'
  import X from '@lucide/svelte/icons/x'
  import { onDestroy, onMount } from 'svelte'
  import { fade, fly } from 'svelte/transition'
  import { afterNavigate, replaceState } from '$app/navigation'
  import { resolve } from '$app/paths'
  import { navigating } from '$app/state'
  import AssistantBar from '$lib/components/assistant/assistant-bar.svelte'
  import { AssistantController } from '$lib/components/assistant/assistant-controller.svelte'
  import AssistantPanel from '$lib/components/assistant/assistant-panel.svelte'
  import { provideAssistant } from '$lib/components/assistant/context'
  import ModuleEmbed from '$lib/components/module-embed.svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import HomeSettingsMenu from '$lib/components/home-settings-menu.svelte'
  import SettingsSidebar from '$lib/components/settings/settings-sidebar.svelte'
  import NotificationBell from '$lib/components/notification-bell.svelte'
  import { dashboardCache } from '$lib/dashboard/dashboard-cache.svelte'
  import { browserWhenIdle, IdlePrefetch } from '$lib/dashboard/idle-prefetch'
  import { motionDuration, prefersReducedMotion } from '$lib/gestures/panel-slide'
  import { drawerFollow, peekOffset, sideMove, type SidePanels } from '$lib/gestures/side-swipe'
  import { sideSwipe } from '$lib/gestures/side-swipe-action'
  import type { SwipeDirection } from '$lib/gestures/swipe'
  import { presenceLabel } from '$lib/messages/presence'
  import PresenceDot from '$lib/messages/presence-dot.svelte'
  import PresenceNav from '$lib/messages/presence-nav.svelte'
  import type { SelfPresence } from '$lib/messages/self-presence.svelte'
  import * as Popover from '$lib/components/ui/popover'
  import { m } from '$lib/paraglide/messages.js'
  import type { CompanyPresence, PresencePerson } from '$lib/presence/company-presence.svelte'
  import PresenceStack from '$lib/presence/presence-stack.svelte'
  import { DASHBOARD_AREA, type WhereReport } from '$lib/presence/where'
  import { appHref } from '$lib/shell/href'
  import { currentSettingsSection } from '$lib/shell/settings-nav'
  import { iconFor } from '$lib/shell/module-icon'
  import { currentNavId, type ShellData, type ShellNavItem } from '$lib/shell/nav'
  import {
    isSidebarToggleKey,
    readSidebarCollapsed,
    writeSidebarCollapsed,
  } from '$lib/shell/sidebar-pref'
  import { cancelSpeak, speak } from '$lib/speech/tts'

  /**
   * Brand-wide (C3): every chrome colour is a semantic token — primary for
   * the highlight, badge and focus, sidebar/border/foreground for the frame,
   * overlay for the scrim — so an active visual set re-skins the whole
   * shell. In the app's own style primary == foreground (#111), so with no
   * active set the frame looks exactly as before.
   *
   * The signed-in app frame: a left sidebar on desktop (company = the
   * dashboard link, nav, user), a drawer on phones. The content column has
   * the assistant's top bar ("Ask the company brain…", ⌘K) and, below it, the
   * page next to the assistant panel (polish P-1) — both only while the
   * Assistant plugin is on (shell.assistant). The page area is a
   * fixed-height column so full-height pages keep their own scroll container.
   *
   * One scroll container (Contribute df2f73e7): the frame is exactly the
   * viewport (h-dvh) and clips; every flex parent down to the content column
   * may shrink (min-h-0) and the content column is the one that scrolls. The
   * frame, the panel and the content column are positioned, so absolutely
   * placed descendants are clipped by them — unpositioned, their containing
   * block is the page itself and they stretch the document past the frame
   * (the blank scrollable space under the content).
   *
   * The desktop sidebar collapses (Contribute ff714496) from the top bar or
   * ⌘\ / Ctrl+\, remembered per browser; phones keep the drawer.
   *
   * Scrolling sideways anywhere in the frame (owner, 2026-11-23) — a finger
   * flick on touch, a horizontal trackpad scroll on desktop — pulls in the
   * sides: right brings the nav (the phone drawer, or the collapsed desktop
   * sidebar), left brings the assistant panel; toward an open side it puts
   * that side away first (side-swipe.ts).
   *
   * Multiplayer (plan/phase-multiplayer-presence.md): every sidebar entry —
   * and the company badge for the dashboard — carries the small avatars of
   * the people working there right now; the top bar shows who is "Here with
   * you" (same page or item). The collapsed sidebar's toggle says how many
   * are at work; the phone drawer is the sidebar, so it shows the same.
   */
  let {
    shell,
    pathname,
    user,
    presence,
    company = null,
    where = null,
    navCounts = {},
    inkFrame = true,
    notice,
    children,
  }: {
    shell: ShellData
    pathname: string
    user: { id?: string; name?: string | null; email?: string | null; image?: string | null } | null
    /**
     * My own status (Contribute e4ef6be1), shown at the foot of the nav and
     * on the phone's menu button; null while Messages, which owns presence,
     * is off — then there is no status anywhere (off means off).
     */
    presence: SelfPresence | null
    /** Where everyone is working (the live presence feed); null while Messages, which owns presence, is off. */
    company?: CompanyPresence | null
    /** Where this tab is (what its heartbeat reports): "Here with you" are the people at the same place. */
    where?: WhereReport | null
    /** A live count per nav entry id (Messages' unread, wish f397009a): a right-aligned pill, hidden at 0. */
    navCounts?: Readonly<Record<string, number>>
    /**
     * The app's own style: the frame follows the theme (.frame-night /
     * .frame-scope — near-white in light mode, the board's ink in dark mode), the
     * page a panel inside it. With an active brand style the
     * frame keeps the brand's sidebar tokens (C3) instead.
     */
    inkFrame?: boolean
    /**
     * Pinned at the top of the page panel, above the page (the scroll
     * container's first child, sticky): e.g. "Notifications are blocked".
     */
    notice?: Snippet
    children: Snippet
  } = $props()

  let drawerOpen = $state(false)
  // Read on mount: the server cannot know this browser's choice.
  let sidebarCollapsed = $state(false)
  // Enable sidebar transitions only after initial mount so stored collapsed state never flash-animates.
  let mounted = $state(false)
  let swipeOffset = $state(0)
  let swipeSettling = $state(false)
  /**
   * The phone drawer under a finger (Contribute 1bb6c0e5): its translateX while
   * a horizontal touch drags it in or out, null when no finger drives it. The
   * drawer is mounted while dragged in, so it follows the finger and eases the
   * rest of the way when the swipe lands (or back when it is let go short).
   */
  let drawerDrag = $state<number | null>(null)
  let drawerSettling = $state(false)
  let drawerTimer: ReturnType<typeof setTimeout> | undefined
  const DRAWER_EASE = 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1)'
  let settleTimer: ReturnType<typeof setTimeout> | undefined
  const SPRING_BACK = 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)'

  function clearSettleTimer(): void {
    if (settleTimer !== undefined) {
      clearTimeout(settleTimer)
      settleTimer = undefined
    }
  }

  // The one assistant: shared by the top bar, the panel and the pages inside the shell.
  // Only while the Assistant plugin is on (round 5): switched off there is no
  // assistant at all — no top bar field, no panel, nothing loaded. The page
  // data of the load decides; a switch takes effect on the next full load.
  // svelte-ignore state_referenced_locally
  const assistant = shell.assistant
    ? new AssistantController({
        fetch: (input, init) => fetch(input, init),
        speak,
        cancelSpeak,
        storage: () => localStorage,
        sessionStorage: () => sessionStorage,
        viewportWidth: () => window.innerWidth,
      })
    : null
  provideAssistant(assistant)

  // The dashboard stays warm while this tab is quiet (lib/dashboard/idle-prefetch.ts): visible, no page
  // change running, the assistant's thread idle or empty, not on the dashboard itself. Clicking Dashboard
  // then shows it at once (the dashboard cache).
  // svelte-ignore state_referenced_locally
  const dashboardWarmth = user?.id
    ? new IdlePrefetch({
        quiet: () =>
          document.visibilityState === 'visible' &&
          navigating.to === null &&
          pathname !== '/' &&
          !(assistant?.chat.busy || assistant?.chat.background),
        prefetch: () => dashboardCache.ensure(user.id as string),
        whenIdle: browserWhenIdle,
        after: (run, ms) => {
          const id = window.setTimeout(run, ms)
          return () => window.clearTimeout(id)
        },
      })
    : null

  onMount(() => {
    dashboardWarmth?.start()
    sidebarCollapsed = readSidebarCollapsed(() => localStorage)
    queueMicrotask(() => {
      mounted = true
    })
    // Client-side navigation keeps this shell, so the panel and the voice reading a reply stay.
    // A full page load (reload, the first navigation after an update) starts it afresh: the panel
    // comes back as this tab left it, the conversation from the server — only the voice cannot resume.
    assistant?.restoreSession()
    // The welcome wizard's hand-off (handoff.ts): the agent's greeting streams into the panel.
    assistant?.startPendingHandoff()
  })

  onDestroy(() => {
    clearSettleTimer()
    dashboardWarmth?.stop()
  })

  // A deep-linked draft (?prefill=, e.g. from the Apps "+" dialog) lands in the
  // assistant's composer for the member to review and send — never auto-sent.
  // With the Assistant off the draft stays in the address: there is no composer.
  afterNavigate(({ to }) => {
    const prefill = to?.url.searchParams.get('prefill')
    if (!to || !prefill || !assistant) return
    assistant.prefill(prefill)
    const clean = new URL(to.url)
    clean.searchParams.delete('prefill')
    replaceState(clean, {})
  })

  const currentId = $derived(currentNavId(shell.nav.items, pathname))
  // In a settings section the sidebar is the settings sidebar (owner, 2026-12-20);
  // "Back to main menu" returns to the last page outside settings (the dashboard on a fresh load).
  const settingsCurrent = $derived(currentSettingsSection(pathname))
  let settingsBack = $state(resolve('/'))
  afterNavigate(({ from, to }) => {
    if (!from || !to) return
    if (currentSettingsSection(from.url.pathname) === null && currentSettingsSection(to.url.pathname) !== null)
      settingsBack = from.url.pathname + from.url.search
  })
  const mainItems = $derived(shell.nav.items.filter((i) => i.id !== 'settings'))
  const footerItems = $derived(shell.nav.items.filter((i) => i.id === 'settings'))
  const onDashboard = $derived(pathname === '/')

  const companyName = $derived(shell.companyName ?? m.nav_shell_your_company())
  const initial = $derived(companyName.slice(0, 1).toUpperCase())
  // Settings → Company: the logo replaces the initial badge.
  const companyLogo = $derived(shell.companyLogo)
  const userLabel = $derived(user?.name || user?.email || m.nav_shell_signed_in())
  const userImage = $derived(user?.image?.trim() || null)
  const myStatus = $derived(presence?.view ?? null)
  const menuLabel = $derived.by(() => {
    const base = drawerOpen ? m.nav_shell_close_menu() : m.nav_shell_open_menu()
    return myStatus
      ? m.nav_shell_menu_with_status({ menu: base, status: presenceLabel(myStatus, new Date()) })
      : base
  })

  const hereWithYou = $derived(company?.hereWithMe(where) ?? [])
  const atWork = $derived(company?.others.length ?? 0)
  const toggleLabel = $derived(
    sidebarCollapsed && atWork > 0
      ? atWork === 1
        ? m.nav_shell_expand_sidebar_at_work_one({ count: atWork })
        : m.nav_shell_expand_sidebar_at_work_other({ count: atWork })
      : sidebarCollapsed
        ? m.nav_shell_expand_sidebar()
        : m.nav_shell_collapse_sidebar(),
  )
  /** The rail link's accessible name: the entry, its unread count, whether it is off. */
  function railLabel(name: string, count: number, off: boolean): string {
    const withCount = count > 0 ? m.nav_shell_rail_unread({ name, count }) : name
    return off ? m.nav_shell_rail_off({ name: withCount }) : withCount
  }
  const peopleIn = (area: string): PresencePerson[] => company?.peopleIn(area) ?? []
  /** Room for the avatar stack at the right end of a pill (20px avatars overlapping by 6px, +n chip). */
  const stackRoom = (n: number) => 12 + 20 + (Math.min(n, 3) - 1) * 14 + (n > 3 ? 20 : 0)

  function closeDrawer(): void {
    drawerOpen = false
  }
  function toggleDrawer(): void {
    skipDrawerOutro = false
    drawerOpen = !drawerOpen
  }
  function toggleSidebar(): void {
    sidebarCollapsed = !sidebarCollapsed
    writeSidebarCollapsed(() => localStorage, sidebarCollapsed)
  }
  /** Tailwind's `md`: the docked sidebar instead of the drawer. */
  const DESKTOP = '(min-width: 48rem)'
  const drawerSwipeStyle = $derived.by(() => {
    const ease = drawerSettling ? ` transition: ${DRAWER_EASE};` : ''
    if (drawerDrag !== null) return `transform: translateX(${drawerDrag}px);${ease}`
    return drawerSettling ? `transform: translateX(0px);${ease}` : undefined
  })
  /** The drawer's width on this screen (w-72, at most 85vw). */
  function drawerWidth(): number {
    return Math.min(288, window.innerWidth * 0.85)
  }
  /** A drawer already eased out of sight is unmounted without a second slide. */
  let skipDrawerOutro = $state(false)
  function hideDraggedDrawer(): void {
    skipDrawerOutro = true
    drawerDrag = null
  }
  function settleDrawer(after?: () => void): void {
    drawerSettling = true
    if (drawerTimer !== undefined) clearTimeout(drawerTimer)
    drawerTimer = setTimeout(() => {
      drawerTimer = undefined
      drawerSettling = false
      after?.()
    }, 220)
  }
  const columnSwipeStyle = $derived.by(() => {
    if (drawerOpen) return undefined
    if (swipeOffset !== 0) return `transform: translateX(${swipeOffset}px);`
    return swipeSettling ? `transform: translateX(0px); transition: ${SPRING_BACK};` : undefined
  })
  function currentSidePanels(): SidePanels {
    const desktop = window.matchMedia(DESKTOP).matches
    return {
      leftShown: desktop ? !sidebarCollapsed : drawerOpen,
      leftOverlays: !desktop,
      rightShown: assistant?.open ?? false,
      hasRight: assistant !== null,
    }
  }
  function onSwipeProgress(dx: number): void {
    if (prefersReducedMotion()) return
    clearSettleTimer()
    swipeSettling = false
    if (!window.matchMedia(DESKTOP).matches) {
      const move = sideMove(dx > 0 ? 'right' : 'left', currentSidePanels())
      if (
        move === 'open-left' ||
        move === 'close-left' ||
        (drawerDrag !== null && !drawerSettling)
      ) {
        // The phone drawer follows the finger, in or out.
        swipeOffset = 0
        drawerSettling = false
        skipDrawerOutro = false
        drawerDrag = drawerFollow(dx, drawerWidth(), drawerOpen)
        return
      }
    }
    swipeOffset = peekOffset(dx, currentSidePanels())
  }
  function onSwipeCancel(): void {
    if (drawerDrag !== null) {
      // Let go short: the drawer eases back where it was.
      if (drawerOpen) {
        drawerDrag = null
        settleDrawer()
      } else {
        drawerDrag = -drawerWidth()
        settleDrawer(hideDraggedDrawer)
      }
      return
    }
    if (swipeOffset === 0) return
    swipeSettling = true
    swipeOffset = 0
    clearSettleTimer()
    settleTimer = setTimeout(() => {
      settleTimer = undefined
      swipeSettling = false
    }, 220)
  }
  function onSwipeTransitionEnd(event: TransitionEvent): void {
    if (
      event.target === event.currentTarget &&
      event.propertyName === 'transform' &&
      swipeOffset === 0
    ) {
      clearSettleTimer()
      swipeSettling = false
    }
  }
  function onSideSwipe(direction: SwipeDirection): void {
    clearSettleTimer()
    swipeSettling = false
    swipeOffset = 0
    const desktop = window.matchMedia(DESKTOP).matches
    const move = sideMove(direction, currentSidePanels())
    if (drawerDrag !== null && (move === 'open-left' || move === 'close-left')) {
      // The swipe landed: the drawer eases on from where the finger left it.
      drawerOpen = move === 'open-left'
      if (drawerOpen) {
        drawerDrag = null
        settleDrawer()
      } else {
        drawerDrag = -drawerWidth()
        settleDrawer(hideDraggedDrawer)
      }
      return
    }
    drawerDrag = null
    if (move === 'open-left') {
      if (desktop) toggleSidebar()
      else drawerOpen = true
    } else if (move === 'close-left') drawerOpen = false
    else if (move === 'open-right') assistant?.openPanel()
    else if (move === 'close-right') assistant?.close()
  }
  function onKeydown(event: KeyboardEvent): void {
    if (isSidebarToggleKey(event)) {
      event.preventDefault()
      toggleSidebar()
      return
    }
    if (event.key === 'Escape' && drawerOpen) {
      drawerOpen = false
      event.preventDefault()
    }
  }
</script>

<svelte:window onkeydown={onKeydown} />

<!-- Nav links switch colors without a transition: the old item fading out while the new one
     fades in read as two current items at once. -->
{#snippet navLink(item: ShellNavItem, rail: boolean)}
  {@const Icon = iconFor(item.id)}
  {@const current = currentId === item.id}
  {@const dimmed = !item.active}
  {@const here = rail ? [] : peopleIn(item.id)}
  {@const count = navCounts[item.id] ?? 0}
  <!-- Controls are pills (the board): the current page is the white pill with the coral dot.
       In the collapsed rail (wish 89aa9432) the pill is the icon alone; its name is the link's
       accessible name and its tooltip. -->
  <a
    href={appHref(item.href)}
    onclick={closeDrawer}
    aria-current={current ? 'page' : undefined}
    aria-label={rail ? railLabel(item.name, count, dimmed) : undefined}
    title={rail ? item.name : undefined}
    data-testid="shell-nav-{item.id}"
    style={here.length > 0 ? `padding-right: ${stackRoom(here.length)}px;` : undefined}
    class="group relative flex h-8 min-w-0 items-center rounded-full text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring
      {rail ? 'mx-auto w-8 justify-center' : 'gap-2.5 px-3'}
      {current
      ? 'bg-primary font-medium text-primary-foreground dark:bg-accent dark:text-accent-foreground'
      : dimmed
        ? 'text-muted-foreground hover:bg-accent'
        : 'text-foreground hover:bg-accent'}"
  >
    <Icon
      class="size-4 shrink-0 {current ? '' : 'text-muted-foreground group-hover:text-foreground'}"
      aria-hidden="true"
      strokeWidth={1.75}
    />
    {#if rail}
      {#if count > 0}
        <span
          class="pointer-events-none absolute top-0.5 right-0.5 size-2 rounded-full bg-coral ring-2 ring-sidebar"
          aria-hidden="true"
          data-testid="shell-nav-count-{item.id}"
        ></span>
      {/if}
    {:else}
      <span class="min-w-0 truncate">{item.name}</span>
      {#if count > 0}
        <span
          class="ml-auto min-w-5 shrink-0 rounded-full bg-coral px-1.5 text-center text-[13px] leading-5 font-semibold tabular-nums text-white"
          aria-label={m.nav_shell_unread({ count: navCounts[item.id] })}
          data-testid="shell-nav-count-{item.id}"
          >{navCounts[item.id] > 99 ? '99+' : navCounts[item.id]}</span
        >
      {:else if current}<span
          class="ml-auto size-1.5 shrink-0 rounded-full bg-coral"
          aria-hidden="true"
        ></span>{/if}
      {#if dimmed}<span class="chip chip-line ml-auto shrink-0">{m.nav_shell_off()}</span>{/if}
    {/if}
  </a>
  {#if here.length > 0}
    <!-- Beside the link, not inside it (no button in a link): who is working in this entry now. -->
    <PresenceStack
      people={here}
      title={m.nav_shell_presence_in({ name: item.name })}
      class="absolute top-1/2 right-1.5 -translate-y-1/2"
      testid="shell-nav-presence-{item.id}"
    />
  {/if}
{/snippet}

{#snippet sidebar(rail: boolean)}
  {@const onDash = rail ? [] : peopleIn(DASHBOARD_AREA)}
  <div class="flex h-full min-h-0 flex-col">
    {#if settingsCurrent}
      <div class="min-h-0 flex-1">
        <SettingsSidebar
          capabilities={shell.capabilities}
          hosted={shell.hosted ?? false}
          current={settingsCurrent}
          backHref={settingsBack}
          {rail}
          onnavigate={closeDrawer}
        />
      </div>
    {:else}
    <div class="relative flex shrink-0 items-center pt-3 pb-1 {rail ? 'px-2' : 'px-3'}">
      <!-- The company is the way home: its dashboard at / (polish P-2). -->
      <a
        href={resolve('/')}
        onclick={closeDrawer}
        aria-current={onDashboard ? 'page' : undefined}
        aria-label={rail ? m.nav_shell_company_dashboard({ company: companyName }) : undefined}
        data-testid="shell-company-link"
        title={m.nav_shell_dashboard()}
        style={onDash.length > 0 ? `padding-right: ${stackRoom(onDash.length)}px;` : undefined}
        class="group flex h-11 min-w-0 items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring
          {rail ? 'mx-auto w-11 justify-center' : 'flex-1 gap-2.5 pr-3 pl-1.5'}
          {onDashboard ? 'bg-accent' : 'hover:bg-accent'}"
      >
        {#if companyLogo}
          <img
            src={companyLogo}
            alt=""
            data-testid="shell-company-logo"
            class="size-8 shrink-0 rounded-full object-contain"
          />
        {:else}
          <span
            data-testid="shell-company-badge"
            class="flex size-8 shrink-0 items-center justify-center font-mono text-sm {inkFrame
              ? 'ring-face text-[#111111]'
              : 'rounded-md bg-primary text-primary-foreground'}"
            aria-hidden="true">{initial}</span
          >
        {/if}
        <span class="min-w-0 flex-col leading-tight {rail ? 'sr-only' : 'flex'}">
          <span class="truncate text-sm font-medium tracking-tight" data-testid="shell-company"
            >{companyName}</span
          >
          <span class="truncate font-mono text-xs text-muted-foreground"
            >{m.nav_shell_dashboard()}</span
          >
        </span>
      </a>
      {#if onDash.length > 0}
        <PresenceStack
          people={onDash}
          title={m.nav_shell_on_dashboard()}
          class="absolute top-1/2 right-5 -translate-y-[calc(50%-0.125rem)]"
          testid="shell-nav-presence-dashboard"
        />
      {/if}
    </div>
    <nav
      class="min-h-0 flex-1 overflow-x-hidden overflow-y-auto pt-2 pb-4 {rail ? 'px-2' : 'px-3'}"
      aria-label={m.nav_shell_main()}
      data-testid="shell-nav-scroll"
    >
      <ul class="flex flex-col gap-0.5" data-testid="shell-nav">
        {#each mainItems as item (item.id)}<li class="relative">
            {@render navLink(item, rail)}
          </li>{/each}
      </ul>
      <ul class="mt-5 flex flex-col gap-0.5">
        {#each footerItems as item (item.id)}<li class="relative">
            {@render navLink(item, rail)}
          </li>{/each}
      </ul>
      {#if rail}
        <!-- Expand again from the rail itself, not only from the top bar. -->
        <button
          type="button"
          class="mx-auto mt-5 flex size-8 items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={m.nav_shell_expand_sidebar()}
          title={m.nav_shell_expand_sidebar()}
          onclick={toggleSidebar}
          data-testid="shell-rail-expand"
        >
          <PanelLeftOpen class="size-4" aria-hidden="true" strokeWidth={1.75} />
        </button>
      {/if}
    </nav>
    {/if}
    <!-- Me and my preferences (wish 8ac386b0): kept inside the sidebar's width (the name
         truncates), the menus float above the page. In the rail: the avatar over the menu. -->
    <div
      class="mb-3 flex min-w-0 shrink-0 items-center gap-2.5 overflow-hidden rounded-full bg-card p-1.5 {rail
        ? 'mx-auto flex-col gap-1.5'
        : 'mx-3'}"
      data-testid="shell-user-footer"
    >
      {#if presence}
        <PresenceNav
          self={presence}
          name={userLabel}
          email={user?.name && user.email ? user.email : null}
          image={userImage}
          compact={rail}
        />
      {:else if userImage}
        <img
          src={userImage}
          alt={rail ? userLabel : ''}
          title={rail ? userLabel : undefined}
          class="size-8 shrink-0 rounded-full object-cover"
          data-testid="shell-user-avatar"
        />
      {:else}
        <span
          class="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary font-mono text-xs text-primary-foreground"
          data-testid="shell-user-initial"
          title={rail ? userLabel : undefined}
          aria-hidden="true">{userLabel.slice(0, 1).toUpperCase()}</span
        >
      {/if}
      {#if !presence}
        <div class={rail ? 'sr-only' : 'min-w-0 flex-1'}>
          <p class="truncate text-[13px] font-medium" data-testid="shell-user">{userLabel}</p>
          {#if user?.name && user.email}<p class="truncate text-xs text-muted-foreground">
              {user.email}
            </p>{/if}
        </div>
      {/if}
      <HomeSettingsMenu side={rail ? 'right' : 'top'} />
    </div>
  </div>
{/snippet}

<!-- The app frame (.frame-night): a near-white stage in light mode, the website's night in
     dark mode. Sidebar and top bar sit on it (.frame-scope), the page is a panel inside. -->
<div
  class="relative flex h-dvh w-full flex-row overflow-hidden text-foreground {inkFrame
    ? 'frame-night'
    : 'bg-sidebar'}"
  data-testid="app-shell"
  use:sideSwipe={{ onswipe: onSideSwipe, onprogress: onSwipeProgress, oncancel: onSwipeCancel }}
>
  <!-- Desktop sidebar (collapsible; phones use the drawer below) -->
  <!-- Collapsed, it stays as a rail of icons (wish 89aa9432): every entry still one click away. -->
  <aside
    id="shell-sidebar"
    class="hidden min-h-0 shrink-0 overflow-hidden text-foreground md:block {sidebarCollapsed
      ? 'w-14'
      : 'w-56'} {mounted
      ? 'transition-[width] duration-200 ease-out motion-reduce:transition-none'
      : ''} {inkFrame ? 'frame-scope' : 'bg-sidebar'}"
    data-testid="shell-sidebar"
    data-collapsed={sidebarCollapsed ? 'true' : 'false'}
  >
    <div class="h-full min-h-0 w-full">
      {@render sidebar(sidebarCollapsed)}
    </div>
  </aside>

  {#if drawerOpen || drawerDrag !== null}
    <div class="fixed inset-0 z-40 md:hidden">
      <button
        type="button"
        class="absolute inset-0 bg-overlay/30"
        aria-label={m.nav_shell_close_menu()}
        tabindex="-1"
        onclick={closeDrawer}
        transition:fade={{ duration: motionDuration(160) }}
      ></button>
      <aside
        id="shell-drawer"
        class="absolute inset-y-0 left-0 w-72 max-w-[85vw] rounded-r-2xl pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-foreground shadow-xl {inkFrame
          ? 'frame-scope bg-sidebar'
          : 'bg-sidebar'}"
        data-testid="shell-drawer"
        style={drawerSwipeStyle}
        ontransitionend={onSwipeTransitionEnd}
        in:fly={{ x: -288, duration: drawerDrag !== null ? 0 : motionDuration(200) }}
        out:fly={{ x: -288, duration: skipDrawerOutro ? 0 : motionDuration(200) }}
      >
        {@render sidebar(false)}
      </aside>
    </div>
  {/if}

  <div
    class="flex min-h-0 min-w-0 flex-1 flex-col"
    data-testid="shell-column"
    style={columnSwipeStyle}
    ontransitionend={onSwipeTransitionEnd}
  >
    <!-- The assistant's top bar, on every signed-in page (on phones with the menu). -->
    <header
      class="box-content flex h-14 shrink-0 items-center gap-2 px-2 pt-[env(safe-area-inset-top)] text-foreground sm:px-3 {inkFrame
        ? 'frame-scope'
        : ''}"
      data-testid="shell-topbar"
    >
      <button
        type="button"
        class="relative flex size-9 shrink-0 items-center justify-center rounded-full bg-card text-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring md:hidden"
        aria-label={menuLabel}
        aria-expanded={drawerOpen}
        aria-controls="shell-drawer"
        onclick={toggleDrawer}
        data-testid="shell-menu-toggle"
      >
        {#if drawerOpen}<X class="size-5" aria-hidden="true" />{:else}<Menu
            class="size-5"
            aria-hidden="true"
          />{/if}
        <!-- Phones: the nav is in the drawer, so my status rides on its button. -->
        {#if myStatus}
          <PresenceDot
            presence={myStatus}
            now={new Date()}
            size={10}
            class="pointer-events-none absolute top-0.5 right-0.5"
            testid="shell-menu-presence"
          />
        {/if}
      </button>
      <!-- Desktop: collapse / expand the sidebar (⌘\ / Ctrl+\). -->
      <button
        type="button"
        class="relative hidden size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring md:flex"
        aria-label={toggleLabel}
        aria-expanded={!sidebarCollapsed}
        aria-controls="shell-sidebar"
        aria-keyshortcuts="Meta+Backslash Control+Backslash"
        title={sidebarCollapsed ? m.nav_shell_expand_sidebar() : m.nav_shell_collapse_sidebar()}
        onclick={toggleSidebar}
        data-testid="shell-sidebar-toggle"
      >
        {#if sidebarCollapsed}
          <PanelLeftOpen class="size-4" aria-hidden="true" strokeWidth={1.75} />
          <!-- The sidebar's avatars are put away with it: how many are at work stays on its toggle. -->
          {#if atWork > 0}
            <span
              class="pointer-events-none absolute -top-0.5 -right-0.5 inline-grid h-4 min-w-4 place-items-center rounded-full bg-card px-1 font-mono text-xs leading-none text-foreground ring-2 ring-sidebar"
              data-testid="shell-sidebar-presence"
              aria-hidden="true">{atWork}</span
            >
          {/if}
        {:else}
          <PanelLeftClose class="size-4" aria-hidden="true" strokeWidth={1.75} />
        {/if}
      </button>
      <div class="flex min-w-0 flex-1 justify-center">
        {#if assistant}
          <div class="flex w-full max-w-2xl min-w-0">
            <AssistantBar {assistant} />
          </div>
        {/if}
      </div>
      {#if company?.error}
        <!-- Where everyone is could not be loaded or went stale: said, never hidden. -->
        <Popover.Root>
          <Popover.Trigger
            class="flex size-9 shrink-0 items-center justify-center rounded-full text-destructive outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={m.nav_shell_presence_error()}
            data-testid="shell-presence-error"
          >
            <CircleAlert class="size-4" aria-hidden="true" strokeWidth={1.75} />
          </Popover.Trigger>
          <Popover.Content align="end" sideOffset={8} class="w-72 p-3">
            <ErrorNotice
              class="text-xs"
              error={company.error}
              attempted={m.nav_shell_presence_attempted()}
            />
          </Popover.Content>
        </Popover.Root>
      {/if}
      {#if hereWithYou.length > 0}
        <PresenceStack
          people={hereWithYou}
          title={m.nav_shell_here_with_you()}
          side="bottom"
          testid="shell-here-with-you"
        />
      {/if}
      <!-- What needs me: questions asked of me, tasks, co-worker results (the bell). -->
      <NotificationBell />
      <!-- Top right: anyone proposes an improvement to the app (the Make a wish board; the
           Make a wish module's embed contribute.wish-button, nothing while it is not loaded). -->
      <ModuleEmbed embed={shell.wish} />
    </header>

    <div
      class="relative mx-2 mb-[max(0.5rem,env(safe-area-inset-bottom))] flex min-h-0 min-w-0 flex-1 flex-row overflow-hidden rounded-xl bg-background md:ml-0"
      data-testid="shell-panel"
    >
      <div
        class="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-contain"
        data-testid="shell-content"
      >
        {@render notice?.()}
        {@render children()}
      </div>
      {#if assistant}<AssistantPanel {assistant} />{/if}
    </div>
  </div>
</div>

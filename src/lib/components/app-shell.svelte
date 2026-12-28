<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- data-held hrefs go through appHref(), which calls resolve() */
  import type { Snippet } from 'svelte'
  import ChevronDown from '@lucide/svelte/icons/chevron-down'
  import CircleAlert from '@lucide/svelte/icons/circle-alert'
  import CircleQuestionMark from '@lucide/svelte/icons/circle-question-mark'
  import Menu from '@lucide/svelte/icons/menu'
  import PanelLeftClose from '@lucide/svelte/icons/panel-left-close'
  import PanelLeftOpen from '@lucide/svelte/icons/panel-left-open'
  import PanelRightClose from '@lucide/svelte/icons/panel-right-close'
  import PanelRightOpen from '@lucide/svelte/icons/panel-right-open'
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
  import NotificationBell from '$lib/components/notification-bell.svelte'
  import { Button, buttonVariants } from '$lib/components/ui/button'
  import { Badge } from '$lib/components/ui/badge'
  import { warmDashboard } from '$lib/dashboard/dashboard-reads.svelte'
  import { browserWhenIdle, IdlePrefetch } from '$lib/dashboard/idle-prefetch'
  import { motionDuration, prefersReducedMotion } from '$lib/gestures/panel-slide'
  import { drawerFollow, peekOffset, sideMove, type SidePanels } from '$lib/gestures/side-swipe'
  import { sideSwipe } from '$lib/gestures/side-swipe-action'
  import type { SwipeDirection } from '$lib/gestures/swipe'
  import { presenceLabel } from '$lib/messages/presence'
  import PresenceDot from '$lib/messages/presence-dot.svelte'
  import type { SelfPresence } from '$lib/messages/self-presence.svelte'
  import * as Popover from '$lib/components/ui/popover'
  import { m } from '$lib/paraglide/messages.js'
  import type { CompanyPresence, PresencePerson } from '$lib/presence/company-presence.svelte'
  import PresenceStack from '$lib/presence/presence-stack.svelte'
  import CursorLayer from '$lib/presence/cursor-layer.svelte'
  import type { LiveCursors } from '$lib/presence/live-cursors.svelte'
  import { DASHBOARD_AREA, type WhereReport } from '$lib/presence/where'
  import { appHref } from '$lib/shell/href'
  import { iconFor } from '$lib/shell/module-icon'
  import { currentNavId, sidebarGroups, type ShellData, type ShellNavItem } from '$lib/shell/nav'
  import {
    isSidebarToggleKey,
    readInactiveOpen,
    readSidebarCollapsed,
    writeInactiveOpen,
    writeSidebarCollapsed,
  } from '$lib/shell/sidebar-pref'
  import { cancelSpeak, speak } from '$lib/speech/tts'

  /**
   * Every chrome colour is a semantic token — primary for the highlight and
   * focus, sidebar/border/foreground for the frame, overlay for the scrim. The
   * frame is the app's own: a company's brand style never reaches it (owner 2026-12-22).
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
   * A sideways finger flick anywhere in the frame on touch (owner,
   * 2026-11-23) pulls in the sides — trackpad/wheel scrolling does not
   * (owner, 2026-12-21): right brings the nav (the phone drawer, or the collapsed desktop
   * sidebar), left brings the assistant panel; toward an open side it puts
   * that side away first (side-swipe.ts).
   *
   * Multiplayer (plan/phase-multiplayer-presence.md): every sidebar entry —
   * and the company badge for the dashboard — carries the small avatars of
   * the people working there right now; the top bar shows who is "Here with
   * you" (same page or item). The collapsed sidebar's toggle says how many
   * are at work; the phone drawer is the sidebar, so it shows the same.
   *
   * The sidebar (owner, 2026-12-20): the active entries in the fixed order, Marketing under its
   * heading (wish 2f3e5c60), then the switched-off modules in a "Not active" group that opens and closes
   * (remembered per browser), Settings pinned at the foot above me. Counts are
   * small black-and-white ghost pills on every entry that has one; coral means
   * "waiting" only, so the current entry is the black pill alone.
   */
  let {
    shell,
    pathname,
    user,
    presence,
    company = null,
    cursors = null,
    where = null,
    navCounts = {},
    navAttention = [],
    onHelp = null,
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
    /** The others' live cursors on this page; null while Messages, which owns presence, is off. */
    cursors?: LiveCursors | null
    /** Where this tab is (what its heartbeat reports): "Here with you" are the people at the same place. */
    where?: WhereReport | null
    /**
     * A live count per nav entry id (Messages' unread, wish f397009a): a ghost pill at the row's
     * right end (99 at most; its words say the real count), hidden at 0.
     */
    navCounts?: Readonly<Record<string, number>>
    /**
     * Entry ids that need you without a number (Website: a failed deploy, a domain or certificate
     * problem): the same pill with "!" in it. It wins over a count on the same entry.
     */
    navAttention?: readonly string[]
    /** Opens "Help from eigenEnterprise": a row in the menu on phones and touch screens (with a mouse there is the bubble); null = no help chat here. */
    onHelp?: (() => void) | null
    /**
     * The app's own style: the frame follows the theme (.frame-night /
     * .frame-scope — near-white in light mode, the board's ink in dark mode), the
     * page a panel inside it. With an active brand style the
     * frame keeps the brand's sidebar tokens (C3) instead.
     */
    children: Snippet
  } = $props()

  let drawerOpen = $state(false)
  // Read on mount: the server cannot know this browser's choice.
  let sidebarCollapsed = $state(false)
  // The "Not active" group: open until this browser closes it (read on mount, like the rail).
  let inactiveOpen = $state(true)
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
  // then shows it whole at once (the dashboard cache and its own reads, lib/dashboard/dashboard-reads).
  // svelte-ignore state_referenced_locally
  const dashboardWarmth = user?.id
    ? new IdlePrefetch({
        quiet: () =>
          document.visibilityState === 'visible' &&
          navigating.to === null &&
          pathname !== '/' &&
          !(assistant?.chat.busy || assistant?.chat.background),
        prefetch: () => warmDashboard(user.id as string),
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
    inactiveOpen = readInactiveOpen(() => localStorage)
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
  const groups = $derived(sidebarGroups(shell.nav.items))
  /** The switched-off entries shown: all while the group is open, else only the current one (never hide where I am). */
  const inactiveShown = $derived(
    inactiveOpen ? groups.inactive : groups.inactive.filter((i) => i.id === currentId),
  )
  const attentionIds = $derived(new Set(navAttention))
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
  /** The rail link's accessible name: the entry, whether it needs me or its unread count, whether it is off. */
  function railLabel(name: string, count: number, attention: boolean, off: boolean): string {
    const withCount = attention
      ? m.nav_shell_rail_attention({ name })
      : count > 0
        ? m.nav_shell_rail_unread({ name, count })
        : name
    return off ? m.nav_shell_rail_off({ name: withCount }) : withCount
  }
  /**
   * A row's presence avatars sit on the row: their dots' ring is the row's ground
   * (the black current pill, the hover tint), else the sidebar's.
   */
  const rowRing = (current: boolean) =>
    current
      ? '[--presence-ring:var(--primary)] dark:[--presence-ring:var(--accent)]'
      : 'has-[a:hover]:[--presence-ring:var(--accent)]'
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
  function toggleInactive(): void {
    inactiveOpen = !inactiveOpen
    writeInactiveOpen(() => localStorage, inactiveOpen)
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
  // My live cursor (live-cursors.svelte.ts): x a share of the content's width, y pixels down the
  // scrolled content, so the others see it on the same thing whatever their window. Mouse and pen
  // only: a finger has no pointer to show.
  function onContentPointer(event: PointerEvent): void {
    if (!cursors || event.pointerType === 'touch') return
    const el = event.currentTarget as HTMLElement
    const box = el.getBoundingClientRect()
    if (box.width <= 0) return
    const x = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width))
    const y = Math.max(0, event.clientY - box.top + el.scrollTop)
    cursors.move({ x, y })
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
  {@const here = peopleIn(item.id)}
  {@const count = navCounts[item.id] ?? 0}
  {@const attention = attentionIds.has(item.id)}
  {@const pill = attention ? '!' : count > 0 ? String(Math.min(count, 99)) : null}
  <!-- Controls are pills (the board): the current page is the black pill, nothing more (coral
       means "waiting" only). In the collapsed rail (wish 89aa9432) the pill is the icon alone; its
       name is the link's accessible name and its tooltip. -->
  <a
    href={appHref(item.href)}
    onclick={closeDrawer}
    aria-current={current ? 'page' : undefined}
    aria-label={rail ? railLabel(item.name, count, attention, dimmed) : undefined}
    title={rail ? item.name : undefined}
    data-testid="shell-nav-{item.id}"
    style={!rail && here.length > 0 ? `padding-right: ${stackRoom(here.length)}px;` : undefined}
    class="group relative flex h-(--control-h) min-w-0 items-center rounded-full type-body outline-none focus-visible:ring-2 focus-visible:ring-ring
      {rail ? 'mx-auto w-(--control-h) justify-center' : `gap-2 pl-1 ${pill ? 'pr-1' : 'pr-3'}`}
      {current
      ? 'bg-primary font-medium text-primary-foreground dark:bg-accent dark:text-accent-foreground'
      : dimmed
        ? 'text-muted-foreground hover:bg-accent'
        : 'text-foreground hover:bg-accent'}"
  >
    <!-- The shell grid's icon slot (owner 2026-12-21): every sidebar row starts with the same 32px slot —
         the company's mark fills it, a nav icon sits centred in it — so icons and labels line up. -->
    <span class="flex size-(--control-h) shrink-0 items-center justify-center" aria-hidden="true">
      <Icon
        class="size-(--icon) {current ? '' : 'text-muted-foreground group-hover:text-foreground'}"
        aria-hidden="true"
        strokeWidth={1.75}
      />
    </span>
    {#if !rail}<span class="min-w-0 truncate">{item.name}</span>{/if}
    {#if pill}
      <!-- The count is a kit Badge (outline, in the row's own text colour — white on the current row).
           In the rail it rides on the icon's corner on the sidebar's ground, at 75 %. -->
      <Badge
        variant="outline"
        class="pointer-events-none border-current {rail
          ? 'absolute -top-2 -right-3 origin-top-right scale-75 bg-sidebar text-sidebar-foreground'
          : 'ml-auto text-inherit'}"
        aria-label={rail
          ? undefined
          : attention
            ? m.nav_shell_needs_attention()
            : m.nav_shell_unread({ count })}
        aria-hidden={rail ? 'true' : undefined}
        title={attention ? m.nav_shell_needs_attention() : m.nav_shell_unread({ count })}
        data-testid={attention ? `shell-nav-attention-${item.id}` : `shell-nav-count-${item.id}`}
        >{pill}</Badge
      >
    {/if}
  </a>
  {#if here.length > 0}
    <!-- Beside the link, not inside it (no button in a link): who is working in this entry now.
         In the collapsed rail one small avatar (+n) sits on the icon's lower corner, the whole
         list on hover — collapsing the sidebar never hides where people are (owner 2026-12-21). -->
    <PresenceStack
      people={here}
      max={rail ? 1 : 3}
      title={m.nav_shell_presence_in({ name: item.name })}
      class={rail
        ? 'absolute -right-1 -bottom-1 origin-bottom-right scale-75'
        : 'absolute top-1/2 right-1.5 -translate-y-1/2'}
      testid="shell-nav-presence-{item.id}"
    />
  {/if}
{/snippet}

{#snippet sidebar(rail: boolean)}
  {@const onDash = peopleIn(DASHBOARD_AREA)}
  <!-- Preloaded (owner wish 2026-12-21: "pages should be preloaded"): every page the sidebar links to
       has its code fetched once the link is on screen, and its data on hover or touch (app.html's
       hover default), so a click shows the page whole instead of waiting for it. -->
  <div class="flex h-full min-h-0 flex-col" data-sveltekit-preload-code="viewport">
    <div
      class="relative box-content flex h-(--shell-bar-h) shrink-0 items-center pt-[env(safe-area-inset-top)] {rail ? 'px-2' : 'px-3'} {rowRing(false)} {onDashboard
        ? '[--presence-ring:var(--accent)]'
        : ''}"
    >
      <!-- The company is the way home: its dashboard at / (polish P-2). Its row is the top bar's
           row (--shell-bar-h, the same safe-area inset), so company and Menu share one centre line; its
           mark fills the rows' 32px icon slot, its name starts where the nav labels start. -->
      <a
        href={resolve('/')}
        onclick={closeDrawer}
        aria-current={onDashboard ? 'page' : undefined}
        aria-label={rail ? m.nav_shell_company_dashboard({ company: companyName }) : undefined}
        data-testid="shell-company-link"
        title={m.nav_shell_dashboard()}
        style={!rail && onDash.length > 0 ? `padding-right: ${stackRoom(onDash.length)}px;` : undefined}
        class="group my-2 flex min-w-0 items-center self-stretch rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring
          {rail ? 'mx-auto aspect-square justify-center' : 'flex-1 gap-2 pr-3 pl-1'}
          {onDashboard ? 'bg-accent' : 'hover:bg-accent'}"
      >
        {#if companyLogo}
          <img
            src={companyLogo}
            alt=""
            data-testid="shell-company-logo"
            class="size-(--control-h) shrink-0 rounded-full object-contain"
          />
        {:else}
          <span
            data-testid="shell-company-badge"
            class="flex size-(--control-h) shrink-0 items-center justify-center type-mono ring-face text-[#111111]"
            aria-hidden="true">{initial}</span
          >
        {/if}
        <span class="min-w-0 flex-col justify-center {rail ? 'sr-only' : 'flex'}">
          <span class="truncate type-label" data-testid="shell-company"
            >{companyName}</span
          >
          <span class="truncate type-mono text-muted-foreground"
            >{m.nav_shell_dashboard()}</span
          >
        </span>
      </a>
      {#if onDash.length > 0}
        <PresenceStack
          people={onDash}
          max={rail ? 1 : 3}
          title={m.nav_shell_on_dashboard()}
          class={rail
            ? 'absolute right-1 bottom-1.5 origin-bottom-right scale-75'
            : 'absolute top-1/2 right-5 -translate-y-[calc(50%-0.125rem)]'}
          testid="shell-nav-presence-dashboard"
        />
      {/if}
    </div>
    <nav
      class="min-h-0 flex-1 overflow-x-hidden overflow-y-auto pt-(--shell-gutter) pb-4 {rail ? 'px-2' : 'px-3'}"
      aria-label={m.nav_shell_main()}
      data-testid="shell-nav-scroll"
    >
      <ul class="flex flex-col gap-0.5" data-testid="shell-nav">
        {#each groups.active as item (item.id)}<li class="relative {rowRing(currentId === item.id)}">
            {@render navLink(item, rail)}
          </li>{/each}
      </ul>
      {#if groups.marketing.length > 0}
        <!-- Marketing (wish 2f3e5c60): the words start where the nav labels start; the rail has a line instead. -->
        {#if rail}
          <div class="mx-auto my-2 h-px w-(--icon) bg-border" aria-hidden="true"></div>
        {:else}
          <div class="mt-4 mb-0.5 flex h-(--control-h) items-center gap-2 pr-3 pl-1 type-small font-medium text-muted-foreground">
            <span class="size-(--control-h) shrink-0" aria-hidden="true"></span>
            <span>{m.nav_shell_marketing()}</span>
          </div>
        {/if}
        <ul class="flex flex-col gap-0.5" aria-label={m.nav_shell_marketing()} data-testid="shell-nav-marketing">
          {#each groups.marketing as item (item.id)}<li class="relative {rowRing(currentId === item.id)}">
              {@render navLink(item, rail)}
            </li>{/each}
        </ul>
      {/if}
      {#if groups.inactive.length > 0}
        <!-- The switched-off modules, after the active ones (owner, 2026-12-20): dimmed, no chip. -->
        <button
          type="button"
          class="mt-4 mb-0.5 flex h-(--control-h) items-center gap-2 rounded-full type-small font-medium text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring {rail
            ? 'mx-auto w-(--control-h) justify-center'
            : 'w-full pr-3 pl-1'}"
          aria-expanded={inactiveOpen}
          aria-label={rail ? m.nav_shell_not_active_group({ count: groups.inactive.length }) : undefined}
          title={m.nav_shell_not_active_group({ count: groups.inactive.length })}
          onclick={toggleInactive}
          data-testid="shell-nav-inactive-toggle"
        >
          {#if !rail}
            <!-- The rows' 32px icon slot is empty here, so the words start where the nav labels start. -->
            <span class="size-(--control-h) shrink-0" aria-hidden="true"></span>
            <span>{m.nav_shell_not_active()}</span>
            <span class="type-mono">{groups.inactive.length}</span>
          {/if}
          <ChevronDown
            class="size-3 shrink-0 transition-transform duration-150 motion-reduce:transition-none {rail
              ? ''
              : 'ml-auto'} {inactiveOpen ? '' : '-rotate-90'}"
            aria-hidden="true"
            strokeWidth={1.75}
          />
        </button>
        {#if inactiveShown.length > 0}
          <ul class="flex flex-col gap-0.5" data-testid="shell-nav-inactive">
            {#each inactiveShown as item (item.id)}<li class="relative {rowRing(currentId === item.id)}">
                {@render navLink(item, rail)}
              </li>{/each}
          </ul>
        {/if}
      {/if}
      {#if rail}
        <!-- Expand again from the rail itself, not only from the top bar. -->
        <Button
          variant="ghost"
          size="icon"
          class="mx-auto mt-5 text-muted-foreground"
          aria-label={m.nav_shell_expand_sidebar()}
          title={m.nav_shell_expand_sidebar()}
          onclick={toggleSidebar}
          data-testid="shell-rail-expand"
        >
          <PanelLeftOpen class="size-4" aria-hidden="true" strokeWidth={1.75} />
        </Button>
      {/if}
    </nav>
    {#if onHelp}
      <!-- Phones (owner 2026-12-23) and every touch screen (wish 1fd889d3: a phone on its side and a tablet
           have the docked sidebar): the floating help bubble lies on a composer's send button. -->
      <div class="shrink-0 pt-1 {rail ? 'px-2' : 'px-3'} md:not-pointer-coarse:hidden">
        <button
          type="button"
          aria-label={rail ? m.nav_shell_help() : undefined}
          title={rail ? m.nav_shell_help() : undefined}
          class="group flex h-(--control-h) min-w-0 items-center rounded-full text-left {rail
            ? 'mx-auto w-(--control-h) justify-center'
            : 'w-full gap-2 pr-3 pl-1'} type-body text-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
          onclick={() => {
            closeDrawer()
            onHelp()
          }}
          data-testid="shell-help"
        >
          <span class="flex size-(--control-h) shrink-0 items-center justify-center" aria-hidden="true">
            <CircleQuestionMark
              class="size-(--icon) text-muted-foreground group-hover:text-foreground"
              aria-hidden="true"
              strokeWidth={1.75}
            />
          </span>
          {#if !rail}<span class="min-w-0 truncate">{m.nav_shell_help()}</span>{/if}
        </button>
      </div>
    {/if}
    <!-- Settings, pinned at the foot outside the scrolling list: its cog is the only cog. -->
    {#if groups.pinned.length > 0}
      <ul class="flex shrink-0 flex-col gap-0.5 pt-1 pb-1 {rail ? 'px-2' : 'px-3'}" data-testid="shell-nav-pinned">
        {#each groups.pinned as item (item.id)}<li class="relative {rowRing(currentId === item.id)}">
            {@render navLink(item, rail)}
          </li>{/each}
      </ul>
    {/if}
    <!-- Me and my preferences (wish 8ac386b0, owner 2026-12-20): one button inside the sidebar's
         width (the name truncates); my status, AI use and preferences open in one menu above it,
         portaled over the page. In the rail: the avatar only, the menu to the right. -->
    <div
      class="mb-2 flex min-w-0 shrink-0 overflow-hidden p-1 {rail ? 'mx-auto' : 'mx-2'}"
      data-testid="shell-user-footer"
    >
      <HomeSettingsMenu
        me={{
          name: userLabel,
          email: user?.name && user.email ? user.email : null,
          image: userImage,
          presence,
          compact: rail,
        }}
      />
    </div>
  </div>
{/snippet}

<!-- The app frame (.frame-night): a near-white stage in light mode, the website's night in
     dark mode. Sidebar and top bar sit on it (.frame-scope), the page is a panel inside. -->
<div
  class="relative flex h-dvh w-full flex-row overflow-clip text-foreground frame-night"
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
      : ''} frame-scope [--presence-ring:var(--sidebar)]"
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
        class="absolute inset-y-0 left-0 w-72 max-w-[85vw] rounded-r-2xl pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-foreground shadow-xl [--presence-ring:var(--sidebar)] frame-scope bg-sidebar"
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
    <!-- The assistant's top bar, on every signed-in page (on phones with the menu). The shell grid
         (owner 2026-12-21): its side insets are the page's (--shell-gutter from the pane's edge; the pane
         sits 8px in on the right), so Menu starts where the page's mark starts and the last control ends
         where the page's actions end. On phones the bar's sides are the pane's own edges (8px, owner
         2026-12-23), so the Ask field gets the room. Every control in it is a kit Button (32px). -->
    <header
      class="box-content flex h-(--shell-bar-h) shrink-0 items-center gap-2 px-2 pt-[env(safe-area-inset-top)] text-foreground md:pl-(--shell-gutter) md:pr-[calc(var(--shell-gutter)+0.5rem)] frame-scope"
      data-testid="shell-topbar"
    >
      <Button
        variant="secondary"
        size="icon"
        class="relative md:hidden"
        aria-label={menuLabel}
        aria-expanded={drawerOpen}
        aria-controls="shell-drawer"
        onclick={toggleDrawer}
        data-testid="shell-menu-toggle"
      >
        {#if drawerOpen}<X aria-hidden="true" />{:else}<Menu aria-hidden="true" />{/if}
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
      </Button>
      {#snippet sidebarToggleBody(withLabel: boolean)}
        {#if sidebarCollapsed}
          <PanelLeftOpen aria-hidden="true" strokeWidth={1.75} />
          <!-- The sidebar's avatars are put away with it: how many are at work stays on its toggle. -->
          {#if atWork > 0}
            <Badge
              variant="outline"
              class="pointer-events-none absolute -top-2 -right-2 bg-card"
              data-testid={withLabel ? 'shell-sidebar-presence' : undefined}
              aria-hidden="true">{atWork}</Badge
            >
          {/if}
        {:else}
          <PanelLeftClose aria-hidden="true" strokeWidth={1.75} />
        {/if}
        {#if withLabel}<span aria-hidden="true">{m.nav_shell_menu_label()}</span>{/if}
      {/snippet}
      <!-- Tablets (md..lg, owner 2026-12-22: the Ask field read "Ask t" on an iPad): the sidebar toggle's icon alone. -->
      <Button
        variant="outline"
        size="icon"
        class="relative hidden md:inline-flex lg:hidden"
        aria-label={toggleLabel}
        aria-expanded={!sidebarCollapsed}
        aria-controls="shell-sidebar"
        aria-keyshortcuts="Meta+Backslash Control+Backslash"
        title={sidebarCollapsed ? m.nav_shell_expand_sidebar() : m.nav_shell_collapse_sidebar()}
        onclick={toggleSidebar}
        data-testid="shell-sidebar-toggle-icon"
      >
        {@render sidebarToggleBody(false)}
      </Button>
      <!-- Desktop: collapse / expand the sidebar (⌘\ / Ctrl+\). The mirror of the Chat toggle on the
           right (owner 2026-12-20): a kit Button, icon then "Menu". -->
      <Button
        variant="outline"
        class="relative hidden lg:inline-flex"
        aria-label={toggleLabel}
        aria-expanded={!sidebarCollapsed}
        aria-controls="shell-sidebar"
        aria-keyshortcuts="Meta+Backslash Control+Backslash"
        title={sidebarCollapsed ? m.nav_shell_expand_sidebar() : m.nav_shell_collapse_sidebar()}
        onclick={toggleSidebar}
        data-testid="shell-sidebar-toggle"
      >
        {@render sidebarToggleBody(true)}
      </Button>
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
            class={buttonVariants({ variant: 'ghost', size: 'icon' }) + ' text-destructive'}
            aria-label={m.nav_shell_presence_error()}
            data-testid="shell-presence-error"
          >
            <CircleAlert aria-hidden="true" strokeWidth={1.75} />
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
      {#if assistant}
        <!-- Shows or hides the conversation beside the page (owner 2026-12-23: the brain and the chat are
             one thing, so it carries no "Chat" name). Phones have none: the Ask field opens the chat. -->
        <Button
          variant="outline"
          size="icon"
          class="hidden md:inline-flex"
          aria-label={assistant.open ? m.chat_panel_close() : m.chat_panel_open()}
          title={assistant.open ? m.chat_panel_close() : m.chat_panel_open()}
          aria-expanded={assistant.open}
          aria-controls="assistant-panel"
          onclick={() => assistant.toggle()}
          data-testid="assistant-toggle"
        >
          {#if assistant.open}
            <PanelRightClose aria-hidden="true" strokeWidth={1.75} />
          {:else}
            <PanelRightOpen aria-hidden="true" strokeWidth={1.75} />
          {/if}
        </Button>
      {/if}
      <!-- What needs me: questions asked of me, tasks, co-worker results (the bell). -->
      <NotificationBell />
      <!-- Top right: anyone proposes an improvement to the app (the Make a wish board; the
           Make a wish module's embed contribute.wish-button, nothing while it is not loaded). -->
      <ModuleEmbed embed={shell.wish} />
    </header>

    <div
      class="relative mx-2 mb-[max(0.5rem,env(safe-area-inset-bottom))] flex min-h-0 min-w-0 flex-1 flex-row overflow-clip rounded-xl bg-background md:ml-0"
      data-testid="shell-panel"
    >
      <!-- The page's own width is the query container: pages lay out by @-variants (@3xl:, @5xl:),
           never by the window's breakpoints, because the nav and the assistant panel narrow it.
           No rubber-band bounce (owner 2026-12-20): pulled past its end the pane stays put instead
           of showing the panel's ground behind a page that paints its own (the dashboard's tiles). -->
      <div
        class="@container relative flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-none"
        data-testid="shell-content"
        onpointermove={cursors ? onContentPointer : undefined}
        onpointerleave={cursors ? () => cursors.move(null) : undefined}
      >
        {#if cursors}<CursorLayer {cursors} />{/if}
        {@render children()}
      </div>
      {#if assistant}<AssistantPanel {assistant} />{/if}
    </div>
  </div>
</div>

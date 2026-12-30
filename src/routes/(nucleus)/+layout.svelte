<script lang="ts">
  import { onDestroy, onMount } from 'svelte'
  import { browser } from '$app/environment'
  import { afterNavigate, goto, invalidate } from '$app/navigation'
  import { navigating, page } from '$app/state'
  import { browserPresenceChannel, CallPresence, setCallPresence } from '$lib/calls/call-presence.svelte'
  import { callsClient } from '$lib/calls/client'
  import IncomingCallToast from '$lib/calls/incoming-call-toast.svelte'
  import { LiveCalls, setLiveCalls } from '$lib/calls/live-calls.svelte'
  import AppShell from '$lib/components/app-shell.svelte'
  import ModuleEmbed from '$lib/components/module-embed.svelte'
  import { COWORKER_PROFILE_EVENT, type CoworkerProfileRequest } from '$lib/coworkers/open-profile'
  import { live } from '$lib/live/live-signals'
  import { moduleLiveTopic } from '../../../contracts/sdk/official/live'
  import { PageRefresh } from '$lib/live/page-refresh'
  import { syncAllIslands } from '$lib/module-host/island-mount'
  import { PresenceHeartbeat } from '$lib/messages/presence'
  import { SelfPresence, setSelfPresence } from '$lib/messages/self-presence.svelte'
  import { MessagesUnread } from '$lib/messages/unread-count.svelte'
  import { appUpdate } from '$lib/app-update/state.svelte'
  import { registerCoreClientServices } from '$lib/module-host/core-client-services'
  import { CompanyPresence, setCompanyPresence } from '$lib/presence/company-presence.svelte'
  import { PresenceFocus, setPresenceFocus } from '$lib/presence/focus.svelte'
  import { cursorRoomFor } from '$lib/presence/cursor-room'
  import { LiveCursors } from '$lib/presence/live-cursors.svelte'
  import { whereOf } from '$lib/presence/report'
  import { DASHBOARD_AREA } from '$lib/presence/where'
  import { m } from '$lib/paraglide/messages.js'
  import NotificationsBanner from '$lib/pwa/notifications-banner.svelte'
  import { helpChat } from '$lib/support/help-chat.svelte'
  import SupportBubble from '$lib/support/support-bubble.svelte'
  import { shellVisible } from '$lib/shell/nav'
  import NavProgress from '$lib/shell/nav-progress.svelte'
  import { navAttentionOf, navCountsOf } from '$lib/shell/nav-attention'
  import { NavAttention } from '$lib/shell/nav-attention.svelte'
  import { ShellFeeds } from '$lib/shell/shell-feeds'
  import ClosureToast from '$lib/tasks/closure-toast.svelte'
  import { ClosureToasts } from '$lib/tasks/closure-toasts.svelte'

  let { data, children } = $props()

  // Ring everywhere (plan/video-calls.md owner decision 5): one call feed for
  // every nucleus page — opened here on mount, closed on destroy — feeding the
  // incoming-call toast and the Messages call button.
  const liveCalls = setLiveCalls(new LiveCalls())
  const calls = callsClient()
  // A call runs in its own tab (the call page owns it); every tab knows which
  // call this browser is in — one call at a time across tabs.
  const callPresence = setCallPresence(new CallPresence())
  // The sidebar's Messages counter (wish f397009a): seeded by the load, live from the messages stream.
  // svelte-ignore state_referenced_locally
  const unread = data.user && data.messagesUnread ? new MessagesUnread(data.messagesUnread) : null
  // The sidebar's other numbers and marks (owner, 2026-12-20; shell.attention): asked for after every
  // navigation and when the tab comes back (GET /api/shell/attention; never streamed from the layout
  // load, which would turn a page's 404 into a 200). Messages keeps its live counter above.
  const attention = new NavAttention()
  const onAttentionVisible = () => {
    if (document.visibilityState === 'visible') attention.refresh()
  }
  const navCounts = $derived(navCountsOf(attention.view, unread ? unread.total : null))
  const navAttention = $derived(navAttentionOf(attention.view))
  // The live channel (owner 2026-12-25; $lib/live): the server says what changed the moment it does.
  // The bell listens itself; here a module's page whose load named `live:<topic>` is read again (an
  // invalidation is no navigation: the island is told apart), and the sidebar's figures with it.
  const pageRefresh = new PageRefresh({
    topic: () => {
      const island = (page.data as { island?: { id: string } | null }).island
      return island ? moduleLiveTopic(island.id) : null
    },
    busy: () => navigating.to !== null || Object.keys(page.state).length > 0,
    refresh: async (topic) => {
      await invalidate(({ href }) => href === `live:${topic}`)
      await syncAllIslands()
    },
  })
  const onLive = (topics: ReadonlySet<string>) => {
    attention.refresh()
    void pageRefresh.changed(topics)
  }
  // After SvelteKit is done with the event itself: only then is the navigation (or shallow entry) over.
  const liveSettled = () => setTimeout(() => void pageRefresh.settled(), 0)
  let dropLive = () => {}
  const resume = () => {
    live.resume()
    unread?.resume()
    liveCalls.resume()
    company?.resume()
  }
  const onVisible = () => {
    if (document.visibilityState === 'visible') resume()
  }

  // Presence (plan/contribute-round-3.md W5): this tab beats on every
  // nucleus page, not only in Messages — someone elsewhere in the app is
  // still online. Started on mount, stopped on destroy; no effects.
  // Each beat answers my own status, which the nav shows on every page
  // (Contribute e4ef6be1). Only while Messages, which owns presence, is on:
  // off means off — no beat, no status (round 4 W7).
  let presenceBeat: PresenceHeartbeat | null = null
  // Page data of the first load decides, like the beat: a switch takes effect on the next full load.
  // Colleagues' task closes (plan/phase-projects-gtd.md "Delivery of toasts") ride on the same beat.
  // svelte-ignore state_referenced_locally
  const closureToasts = data.user && data.liveFeeds?.presence ? new ClosureToasts({ fetch: (input, init) => fetch(input, init), now: () => Date.now() }) : null
  // svelte-ignore state_referenced_locally
  const selfPresence = setSelfPresence(
    data.user && data.liveFeeds?.presence
      ? new SelfPresence({
          fetch: (input, init) => fetch(input, init),
          hidden: () => document.visibilityState === 'hidden',
          closures: closureToasts ?? undefined,
        })
      : null,
  )

  // Where everyone is working (plan/phase-multiplayer-presence.md): every beat
  // says where this tab is — the sidebar entry, the page, and the one item
  // the page declared open (PresenceFocus) — and a navigation or a new item
  // beats at once (moved), so others' sidebars follow within about a second.
  // The live feed of everyone's place opens with the beat: only while
  // Messages, which owns presence, is on.
  const focus = setPresenceFocus(new PresenceFocus(() => presenceBeat?.moved()))
  // Signed in means the shell's data is there (the layout load); signed out there is no beat at all.
  const navItems = $derived(data.shell?.nav.items ?? [])
  const myWhere = $derived(whereOf(navItems, page.url.pathname, focus.item))
  // svelte-ignore state_referenced_locally
  const company = setCompanyPresence(
    data.user && data.liveFeeds?.presence
      ? new CompanyPresence({
          me: data.user.id,
          open: () => new EventSource('/api/messages/presence/stream'),
          win: () => window,
          fetch: (input, init) => fetch(input, init),
          areaName: (area) =>
            area === DASHBOARD_AREA ? m.nav_shell_dashboard() : (navItems.find((i) => i.id === area)?.name ?? null),
        })
      : null,
  )
  // Live cursors (owner 2026-12-21): this page's room is open only while the presence feed shows
  // someone else on the same page, the shell shows and the tab is visible — synced after a
  // navigation, on every presence change and when the tab is shown or hidden (no effect).
  // svelte-ignore state_referenced_locally
  const cursors = company
    ? new LiveCursors({
        open: (room) => new EventSource(`/api/presence/cursors?room=${encodeURIComponent(room)}`),
        post: (room, point) =>
          fetch('/api/presence/cursors', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ room, point }),
          }),
        save: (shared) =>
          fetch('/api/profile/cursor-sharing', {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ shared }),
          }),
        now: () => Date.now(),
        onError: (message, err) => console.error(`[cursors] ${message}`, err),
      }, data.cursorShared !== false)
    : null
  // Not while I am in a call in another tab: the room's connection is the one the call tab needs (cursor-room.ts).
  const cursorRoom = (): string | null =>
    company
      ? cursorRoomFor({
          shell: withShell,
          visible: document.visibilityState === 'visible',
          inCallElsewhere: callPresence.current !== null,
          path: page.url.pathname,
          others: company.others,
        })
      : null
  const syncCursors = () => cursors?.sync(cursorRoom())
  let dropCursorSync = () => {}
  let dropCursorCallSync = () => {}

  // Module islands (their own Svelte runtime, outside these contexts) reach the same keepers as
  // client services (plan/phase-module-releases.md §13); registered in the browser only, before
  // any island hydrates (IslandHost hydrates after mount), removed on destroy.
  const dropClientServices = browser
    ? registerCoreClientServices({ liveCalls, callPresence, selfPresence, company, focus, appUpdate })
    : () => {}
  // The shell's own feeds (unread counter, everyone's presence) open once the
  // shell shows — not in a full-screen call tab (lib/shell/shell-feeds.ts).
  const shellFeeds = new ShellFeeds([unread && { connect: () => unread.connect(), close: () => unread.close() }, company])
  afterNavigate(() => {
    liveSettled()
    if (browser) syncCursors()
    presenceBeat?.moved()
    shellFeeds.sync(withShell)
    attention.refresh()
  })

  // A co-worker's profile panel, opened from anywhere on the page (an island too: $lib/coworkers/open-profile).
  // The panel is co-workers' embed `coworkers.profile-panel`: the address names the co-worker
  // (`?coworker=<id>`), the layout's load places the embed, closing it drops the name again.
  const onOpenProfile = (e: Event) => {
    const next = new URL(page.url)
    next.searchParams.set('coworker', (e as CustomEvent<CoworkerProfileRequest>).detail.coworkerId)
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- this page's own address plus `coworker`
    void goto(`${next.pathname}${next.search}${next.hash}`, { replaceState: true, keepFocus: true, noScroll: true })
  }

  onMount(() => {
    if (!data.user) return
    window.addEventListener(COWORKER_PROFILE_EVENT, onOpenProfile)
    callPresence.connect(browserPresenceChannel)
    window.addEventListener('online', resume)
    document.addEventListener('visibilitychange', onVisible)
    dropLive = live.onChange(onLive)
    window.addEventListener('popstate', liveSettled)
    live.connect()
    // Only for plugins that are on: the plugin gate answers 409 otherwise, and
    // a feed would retry forever. A switch takes effect on the next full load.
    document.addEventListener('visibilitychange', onAttentionVisible)
    if (cursors && company) {
      dropCursorSync = company.changes.subscribe(syncCursors)
      dropCursorCallSync = callPresence.changes.subscribe(syncCursors)
      document.addEventListener('visibilitychange', syncCursors)
    }
    if (data.liveFeeds?.calls) liveCalls.connect(() => new EventSource('/api/calls/stream'))
    shellFeeds.sync(withShell)
    if (selfPresence) {
      presenceBeat = new PresenceHeartbeat({
        clientId: crypto.randomUUID(),
        post: selfPresence.beat,
        doc: document,
        win: window,
        now: () => Date.now(),
        where: () => myWhere,
      })
      presenceBeat.start()
      closureToasts?.start()
    }
  })

  onDestroy(() => {
    dropClientServices()
    dropLive()
    live.close()
    liveCalls.close()
    shellFeeds.close()
    callPresence.close()
    presenceBeat?.stop()
    closureToasts?.stop()
    dropCursorSync()
    dropCursorCallSync()
    cursors?.close()
    if (typeof window === 'undefined') return
    document.removeEventListener('visibilitychange', syncCursors)
    window.removeEventListener(COWORKER_PROFILE_EVENT, onOpenProfile)
    window.removeEventListener('online', resume)
    window.removeEventListener('popstate', liveSettled)
    document.removeEventListener('visibilitychange', onVisible)
    document.removeEventListener('visibilitychange', onAttentionVisible)
  })

  // Decided from page data, no effect: the welcome tour and the first-run
  // provider gate on / set showWelcome / needsOnboarding and run full-screen;
  // so does a call's own tab (callTab).
  const pageFlags = $derived(page.data as { showWelcome?: boolean; needsOnboarding?: boolean; callTab?: boolean })
  const withShell = $derived(shellVisible({ shell: data.shell, ...pageFlags }))
</script>

<svelte:head>
  <title>eigenEnterprise</title>
</svelte:head>

<!--
  The nucleus: the signed-in company surface. The root layout still wraps
  this group but hides its header for `/(nucleus)` route ids.
  It follows the person's theme (light / dark / system, wish b8ee8878): the
  :root and .dark tokens apply as-is (a brand style never re-skins the app, owner 2026-12-22).
-->
<div class="flex min-h-dvh flex-col bg-background text-foreground">
  <!-- A page change waiting for its data shows a bar across the top (after 200 ms). -->
  <NavProgress />
  {#if withShell && data.shell}
    <AppShell
      shell={data.shell}
      pathname={page.url.pathname}
      user={data.user}
      presence={selfPresence}
      {company}
      {cursors}
      where={myWhere}
      {navCounts}
      {navAttention}
      onHelp={data.support && helpChat.available ? () => helpChat.open() : null}
    >
      {@render children()}
    </AppShell>
  {:else}
    {@render children()}
  {/if}
  {#if data.user && withShell && !page.url.pathname.startsWith('/messages')}
    <!-- The installed app's own "Turn on notifications on this device" (bug 87f5b9f8); Messages has it in its sidebar. -->
    <NotificationsBanner variant="floating" standaloneOnly />
  {/if}
  {#if data.user}
    <IncomingCallToast
      live={liveCalls}
      client={calls}
      inCall={callPresence.current?.id ?? null}
      me={data.callWaitingAlerts ? data.user.id : null}
      quiet={() => selfPresence?.view?.doNotDisturb === true}
    />
  {/if}
  {#if data.user && data.support}
    <!-- "Help from eigenEnterprise": hosted boxes with a support pass only (self-hosted never has one). -->
    <SupportBubble support={data.support} />
  {/if}
  {#if closureToasts}
    <ClosureToast toasts={closureToasts} />
  {/if}
  {#if data.coworkerProfile}
    {#key page.url.searchParams.get('coworker')}
      <ModuleEmbed embed={data.coworkerProfile} />
    {/key}
  {/if}
</div>

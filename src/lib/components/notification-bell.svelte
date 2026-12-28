<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  /* eslint-disable svelte/no-navigation-without-resolve -- data-held hrefs go through appHref(), which calls resolve() */
  import Bell from '@lucide/svelte/icons/bell'
  import { onMount } from 'svelte'
  import { afterNavigate } from '$app/navigation'
  import { resolve } from '$app/paths'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Badge } from '$lib/components/ui/badge'
  import { Button } from '$lib/components/ui/button'
  import * as Popover from '$lib/components/ui/popover'
  import { live } from '$lib/live/live-signals'
  import { BELL_TOPIC } from '$lib/live/wire'
  import { m } from '$lib/paraglide/messages.js'
  import {
    pushPromptDismissKey,
    pushPromptState,
    readPushEnvironment,
    type PushEnvironment,
  } from '$lib/pwa/push-prompt'
  import { appHref } from '$lib/shell/href'

  /**
   * The top bar's bell (wishes f3fc516e, 3c1481b9): what needs me — team
   * questions asked of me, tasks given to me, news on tasks I gave out, my AI
   * co-workers' results, and the Messages that @mentioned me — with the unread count. A client of
   * notifications.inbox / notifications.mark_read (GET / POST /api/notifications).
   * The server says so the moment something is new for me, read elsewhere or withdrawn
   * ($lib/live, owner 2026-12-25), and the bell reloads at once; also on every navigation
   * and when the tab comes back into view. While the tab is in view it also reloads every
   * REFRESH_MS, for what appears by the clock alone (a reminder falling due).
   *
   * While this device blocks notifications, the bell says so in its first row
   * (owner 2026-12-22; was a bar on every page). Only the browser knows it, so the
   * row and its "seen" (localStorage, per device) live here, not in the inbox. It
   * counts as unread until seen, stays listed until notifications are allowed again
   * (re-read on focus), and a later block counts anew.
   */
  let { readEnv = readPushEnvironment }: { readEnv?: () => Promise<PushEnvironment> } = $props()

  const REFRESH_MS = 30_000
  type Item = {
    key: string
    kind: string
    title: string
    detail: string
    href: string
    at: string
    unread: boolean
    /** Only Cloud's notices (kind cloud): something broke. */
    urgent?: boolean
  }
  type Inbox = { items: Item[]; mentions: Item[]; reminders: Item[]; releases: Item[]; serverAlerts: Item[]; securityAlerts: Item[]; cloudNotices: Item[]; unread: number }

  let open = $state(false)
  let inbox = $state<Inbox | null>(null)
  let error = $state<string | null>(null)
  const LOADING = 'Loading your notifications (GET /api/notifications)'
  const MARKING = 'Marking notifications read (POST /api/notifications)'
  /** What failed, for the error notice. */
  let attempted = $state(LOADING)

  async function apply(res: Response) {
    const body = await res.json()
    if (!res.ok) throw new Error(body?.message ?? m.notification_bell_inbox_answered({ status: res.status }))
    inbox = body as Inbox
    error = null
  }

  async function load() {
    try {
      await apply(await fetch('/api/notifications'))
    } catch (e) {
      attempted = LOADING
      error = e instanceof Error ? e.message : String(e)
    }
  }

  async function markRead(keys: string[]) {
    if (keys.length === 0) return
    try {
      await apply(
        await fetch('/api/notifications', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ keys }),
        }),
      )
    } catch (e) {
      attempted = MARKING
      error = e instanceof Error ? e.message : String(e)
    }
  }

  let blocked = $state(false)
  let blockedSeen = $state(false)
  let standalone = $state(false)

  async function readBlocked() {
    try {
      const env = await readEnv()
      standalone = env.standalone
      blocked = pushPromptState(env) === 'denied'
      const key = pushPromptDismissKey('denied', standalone)
      if (!blocked) localStorage.removeItem(key)
      blockedSeen = localStorage.getItem(key) === '1'
    } catch (err) {
      console.error('[pwa] could not read the notification state', err)
    }
  }

  function seeBlocked() {
    if (!blocked) return
    blockedSeen = true
    try {
      localStorage.setItem(pushPromptDismissKey('denied', standalone), '1')
    } catch (err) {
      console.error('[pwa] could not remember the seen notice', err)
    }
  }

  function onFocus() {
    void readBlocked()
  }

  function onVisible() {
    if (document.visibilityState !== 'visible') return
    void load()
    void readBlocked()
  }

  onMount(() => {
    void load()
    void readBlocked()
    document.addEventListener('visibilitychange', onVisible)
    // Allowing notifications happens in the browser's or phone's settings, outside the page.
    window.addEventListener('focus', onFocus)
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load()
    }, REFRESH_MS)
    const dropLive = live.on(BELL_TOPIC, () => void load())
    return () => {
      dropLive()
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onFocus)
    }
  })
  afterNavigate(() => void load())

  /** The items, mentions, reminders and releases, one list newest first (as the inbox sorts each). */
  const entries = $derived(
    inbox ? [...inbox.items, ...inbox.mentions, ...inbox.reminders, ...inbox.releases, ...inbox.serverAlerts, ...inbox.securityAlerts, ...inbox.cloudNotices].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)) : [],
  )
  const unreadKeys = $derived(entries.filter((i) => i.unread).map((i) => i.key))
  const blockedUnread = $derived(blocked && !blockedSeen)
  const count = $derived((inbox?.unread ?? 0) + (blockedUnread ? 1 : 0))
  const when = (at: string) =>
    new Date(at).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })
</script>

<Popover.Root bind:open>
  <Popover.Trigger
    class="surface-light relative flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-(--button-radius) outline-none focus-visible:ring-2 focus-visible:ring-ring"
    aria-label={count > 0 ? m.memory_bell_label_unread({ count }) : m.memory_bell_label()}
    data-testid="notification-bell"
  >
    <Bell class="size-4" aria-hidden="true" strokeWidth={1.75} />
    {#if count > 0}
      <span
        class="pointer-events-none absolute -top-0.5 -right-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1 type-mono text-white"
        data-testid="notification-bell-count"
        aria-hidden="true">{count > 99 ? '99+' : count}</span
      >
    {/if}
  </Popover.Trigger>
  <Popover.Content
    align="end"
    side="bottom"
    sideOffset={6}
    class="w-[min(24rem,calc(100vw-1.5rem))] p-0"
  >
    <div class="flex items-center justify-between gap-2 border-b px-4 py-3">
      <Heading level={3} as="h2">{m.memory_bell_title()}</Heading>
      {#if unreadKeys.length > 0 || blockedUnread}
        <Button
          variant="ghost"
          size="xs"
          class="text-muted-foreground"
          data-testid="notification-bell-mark-all"
          onclick={() => {
            seeBlocked()
            void markRead(unreadKeys)
          }}>{m.memory_bell_mark_all()}</Button
        >
      {/if}
    </div>
    {#if blocked}
      <a
        href={resolve('/settings')}
        class="flex gap-3 border-b px-4 py-2.5 hover:bg-accent"
        data-testid="notification-bell-blocked"
        data-unread={blockedUnread}
        onclick={() => {
          open = false
          seeBlocked()
        }}
      >
        <span
          class="mt-1.5 size-2 shrink-0 rounded-full {blockedUnread ? 'bg-destructive' : 'bg-transparent'}"
          aria-hidden="true"
        ></span>
        <span class="min-w-0 flex-1">
          <span class="block text-sm {blockedUnread ? 'font-medium' : ''}">{m.pwa_banner_blocked_title()}</span>
          <span class="block text-sm text-muted-foreground">
            {standalone ? m.pwa_banner_allow_app_long() : m.pwa_banner_allow_site_long()}
          </span>
        </span>
      </a>
    {/if}
    {#if error}
      <div class="p-3">
        <ErrorNotice
          class="text-xs"
          {error}
          {attempted}
        />
      </div>
    {:else if inbox && entries.length === 0 && !blocked}
      <p class="px-4 py-6 text-center text-sm text-muted-foreground">
        {m.memory_bell_empty()}
      </p>
    {:else if inbox && entries.length > 0}
      <ul class="max-h-[60vh] overflow-y-auto py-1" data-testid="notification-bell-list">
        {#each entries as item (item.key)}
          <li>
            <!-- A Cloud notice opens in eigenEnterprise Cloud (its in-app link answers with a redirect there): a new tab. -->
            <a
              href={appHref(item.href as Parameters<typeof appHref>[0])}
              class="flex gap-3 px-4 py-2.5 hover:bg-accent"
              data-testid="notification-bell-item"
              data-kind={item.kind}
              data-unread={item.unread}
              data-urgent={item.urgent === true ? 'true' : undefined}
              target={item.kind === 'cloud' ? '_blank' : undefined}
              rel={item.kind === 'cloud' ? 'noopener' : undefined}
              data-sveltekit-reload={item.kind === 'cloud' ? true : undefined}
              onclick={() => {
                open = false
                if (item.unread) void markRead([item.key])
              }}
            >
              <span
                class="mt-1.5 size-2 shrink-0 rounded-full {item.unread
                  ? 'bg-destructive'
                  : 'bg-transparent'}"
                aria-hidden="true"
              ></span>
              <span class="min-w-0 flex-1">
                {#if item.urgent}
                  <span class="flex min-w-0 items-center gap-2">
                    <Badge variant="destructive" data-testid="notification-bell-urgent">{m.notification_bell_urgent()}</Badge>
                    <span class="min-w-0 text-sm {item.unread ? 'font-medium' : ''}">{item.title}</span>
                  </span>
                {:else}
                  <span class="block text-sm {item.unread ? 'font-medium' : ''}">{item.title}</span>
                {/if}
                {#if item.kind === 'update'}
                  <!-- An upgrade lists what changed, one change per line (the full list on What's new). -->
                  <span
                    class="mt-0.5 block text-sm text-muted-foreground"
                    data-testid="notification-bell-changes"
                  >
                    {#each item.detail.split('\n').slice(0, 4) as change, i (i)}
                      <span class="block truncate">• {change}</span>
                    {/each}
                    {#if item.detail.split('\n').length > 4}
                      <span class="block">{m.notification_bell_more_changes({ count: item.detail.split('\n').length - 4 })}</span>
                    {/if}
                  </span>
                {:else}
                  <!-- A release says when it installs and that nobody has to do anything: never cut off. -->
                  <span class={['block text-sm text-muted-foreground', item.kind !== 'release' && 'truncate']}>{item.detail}</span>
                {/if}
                <span class="block text-xs text-muted-foreground">{when(item.at)}</span>
              </span>
            </a>
          </li>
        {/each}
      </ul>
      <div class="border-t px-4 py-2 text-right">
        <a
          href={resolve('/m/memory/questions')}
          class="text-xs text-muted-foreground hover:text-foreground"
          onclick={() => (open = false)}>{m.memory_bell_all_questions()}</a
        >
      </div>
    {/if}
  </Popover.Content>
</Popover.Root>

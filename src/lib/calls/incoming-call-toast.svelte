<script lang="ts">
  import type { LiveCalls } from './live-calls.svelte'
  import Phone from '@lucide/svelte/icons/phone'
  import PhoneOff from '@lucide/svelte/icons/phone-off'
  import X from '@lucide/svelte/icons/x'
  import { onDestroy, onMount } from 'svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import UserAvatar from '$lib/components/user-avatar.svelte'
  import type { ShownError } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'
  import { openCallTab, type OpenWindow } from './call-tab'
  import { shownProblemOf, type CallDto, type CallsClient } from './client'
  import { webAudioJingle, webAudioRinger, type Jingle, type Ringer } from './ringtone'
  import { inTheRoom, waitingForMe } from './waiting'

  /**
   * "Ring everywhere" (plan/video-calls.md owner decision 5): mounted once in
   * the nucleus layout, so it is on every page of the app. Wish bfee466e: a
   * card fixed at the bottom right on every screen size, above everything,
   * saying plainly it is an eigenEnterprise call (not another platform's), with
   * Join / Decline as labelled buttons; several calls stack. Outside the app the
   * same ring arrives as an OS notification with Join (modules/calls/ring-push.ts). Shows every call ringing for me with Accept / Decline
   * and plays the ringtone while anything rings. The feed (LiveCalls) hides a
   * call when it stops ringing for me — answered elsewhere, cancelled, missed.
   *
   * Accept opens the call in its own tab (call-tab.ts) right in the click and
   * the call tab answers it (ActiveCall accepts before joining): a refused
   * accept ("this call is over") is shown there, in the tab I am looking at.
   * Here the ring stops at once. A blocked tab is said here and the call keeps
   * ringing, so Accept can be tried again once pop-ups are allowed.
   */
  let {
    live,
    client,
    inCall = null,
    ringer = webAudioRinger(),
    open,
    me = null,
    quiet = () => false,
    jingle = webAudioJingle(),
  }: {
    live: LiveCalls
    client: Pick<CallsClient, 'decline'>
    /** The call I am in right now, in any tab (one call at a time: another one cannot be accepted). */
    inCall?: string | null
    ringer?: Ringer
    /** window.open (a spec's fake in component specs). */
    open?: OpenWindow
    /** My user id: who "waiting for me" is about (wish round 12-10); null: no waiting cards. */
    me?: string | null
    /** Do not disturb is on: the card shows, the jingle does not. */
    quiet?: () => boolean
    jingle?: Jingle
  } = $props()

  /**
   * Wish round 12-10: a scheduled call I am invited to has people in it and I am not — a card with
   * Join and one short jingle, once per call (this page's memory; the push to my devices is once per
   * call on the server). Switched off in Settings → Notifications (me = null): no card, no jingle.
   */
  let waiting = $state<CallDto[]>([])
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, never rendered
  const alerted = new Set<string>()

  function syncWaiting() {
    if (me === null) return
    const now = live.calls.filter((c) => waitingForMe(c, me) && c.id !== inCall && !live.ringing.some((r) => r.id === c.id))
    const fresh = now.filter((c) => !alerted.has(c.id))
    for (const c of fresh) alerted.add(c.id)
    const shown = new Set(waiting.map((c) => c.id))
    waiting = now.filter((c) => shown.has(c.id) || fresh.some((f) => f.id === c.id))
    if (fresh.length > 0 && !quiet()) jingle()
  }

  function joinWaiting(c: CallDto) {
    try {
      openCallTab(c.id, open)
    } catch (err) {
      fail(c, err)
      return
    }
    waiting = waiting.filter((w) => w.id !== c.id)
  }

  let busy = $state<Record<string, 'decline'>>({})
  /** A refused decline or a blocked tab stays visible until dismissed, even after the call stops ringing. */
  let failed = $state<Array<{ call: CallDto; problem: ShownError }>>([])

  const ringing = $derived(live.ringing)

  function syncRingtone() {
    if (live.ringing.length > 0) ringer.start()
    else ringer.stop()
  }

  let unsubscribe = () => {}
  const onLive = () => {
    syncRingtone()
    syncWaiting()
  }
  onMount(() => {
    unsubscribe = live.subscribe(onLive)
    onLive()
  })
  onDestroy(() => {
    unsubscribe()
    ringer.stop()
  })

  const caller = (c: CallDto) => c.startedByName
  const where = (c: CallDto) =>
    c.contextKind === 'dm'
      ? m.calls_ring_dm()
      : c.contextKind === 'channel'
        ? m.calls_ring_channel({ title: c.title })
        : c.title

  const blocked = (c: CallDto) => inCall !== null && inCall !== c.id

  const fail = (c: CallDto, err: unknown) =>
    (failed = [
      ...failed.filter((f) => f.call.id !== c.id),
      { call: c, problem: shownProblemOf(err) },
    ])

  /** Synchronous on purpose: the tab must open within the click. */
  function accept(c: CallDto) {
    if (busy[c.id] || blocked(c)) return
    try {
      openCallTab(c.id, open)
    } catch (err) {
      fail(c, err)
      return
    }
    failed = failed.filter((f) => f.call.id !== c.id)
    live.dismiss(c.id)
    syncRingtone()
  }

  async function decline(c: CallDto) {
    if (busy[c.id]) return
    busy = { ...busy, [c.id]: 'decline' }
    try {
      await client.decline(c.id)
      live.dismiss(c.id)
      syncRingtone()
    } catch (err) {
      live.dismiss(c.id)
      syncRingtone()
      fail(c, err)
    } finally {
      busy = Object.fromEntries(Object.entries(busy).filter(([id]) => id !== c.id))
    }
  }
</script>

{#if ringing.length > 0 || failed.length > 0 || waiting.length > 0}
  <div
    class="pointer-events-none fixed right-0 bottom-0 z-[70] flex w-full max-w-sm flex-col items-end gap-2 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:p-5"
    data-testid="incoming-calls"
  >
    {#each ringing as c (c.id)}
      <div
        class="pointer-events-auto w-full rounded-xl border border-border bg-popover p-3 text-popover-foreground shadow-lg"
        role="alertdialog"
        aria-label={m.calls_ring_aria({ caller: caller(c) })}
        data-testid="incoming-call"
        data-call-id={c.id}
      >
        <p
          class="mb-2 flex items-center gap-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase"
          data-testid="incoming-call-origin"
        >
          <Phone class="size-3 animate-pulse" aria-hidden="true" />{m.calls_ring_origin()}
        </p>
        <div class="flex items-center gap-3">
          <UserAvatar name={caller(c)} size="lg" round />
          <div class="min-w-0 flex-1">
            <p class="truncate text-sm font-semibold" data-testid="incoming-call-caller">
              {caller(c)}
            </p>
            <p class="truncate text-xs text-muted-foreground" data-testid="incoming-call-where">
              {where(c)}
            </p>
          </div>
        </div>
        {#if blocked(c)}
          <p class="mt-2 text-xs font-medium text-foreground" data-testid="incoming-call-busy">
            {m.calls_ring_busy()}
          </p>
        {/if}
        <div class="mt-3 flex gap-2">
          <button
            type="button"
            class="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full bg-destructive text-sm font-medium text-white hover:bg-destructive/90 disabled:opacity-60"
            disabled={busy[c.id] !== undefined}
            data-testid="incoming-call-decline"
            onclick={() => decline(c)}><PhoneOff class="size-4" aria-hidden="true" />{m.calls_ring_decline()}</button
          >
          <button
            type="button"
            class="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full bg-success text-sm font-medium text-background hover:bg-success/90 disabled:opacity-60"
            disabled={busy[c.id] !== undefined || blocked(c)}
            data-testid="incoming-call-accept"
            onclick={() => accept(c)}><Phone class="size-4" aria-hidden="true" />{m.calls_ring_join()}</button
          >
        </div>
      </div>
    {/each}
    {#each waiting as c (c.id)}
      <div
        class="pointer-events-auto w-full rounded-xl border border-border bg-popover p-3 text-popover-foreground shadow-lg"
        role="alert"
        data-testid="waiting-call"
        data-call-id={c.id}
      >
        <div class="flex items-start gap-3">
          <Phone class="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <div class="min-w-0 flex-1">
            <p class="truncate text-sm font-semibold">{c.title}</p>
            <p class="truncate text-xs text-muted-foreground" data-testid="waiting-call-who">
              {m.calls_waiting_who({ names: inTheRoom(c, me ?? '') })}
            </p>
          </div>
          <button
            type="button"
            class="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
            aria-label={m.calls_ring_dismiss()}
            data-testid="waiting-call-dismiss"
            onclick={() => (waiting = waiting.filter((w) => w.id !== c.id))}><X class="size-4" /></button
          >
        </div>
        <button
          type="button"
          class="mt-3 inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-full bg-success text-sm font-medium text-background hover:bg-success/90 disabled:opacity-60"
          disabled={blocked(c)}
          data-testid="waiting-call-join"
          onclick={() => joinWaiting(c)}><Phone class="size-4" aria-hidden="true" />{m.calls_ring_join()}</button
        >
      </div>
    {/each}
    {#each failed as f (f.call.id)}
      <div
        class="pointer-events-auto flex w-full items-start gap-3 rounded-xl border border-destructive/40 bg-popover p-3 text-popover-foreground shadow-lg"
        data-testid="incoming-call-error"
      >
        <div class="min-w-0 flex-1">
          <p class="truncate text-sm font-semibold">{m.calls_ring_failed_title({ caller: caller(f.call) })}</p>
          <ErrorNotice
            class="text-xs"
            error={f.problem.error}
            agent={f.problem.agent}
            attempted={m.calls_ring_failed_attempted()}
          />
        </div>
        <button
          type="button"
          class="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
          aria-label={m.calls_ring_dismiss()}
          onclick={() => (failed = failed.filter((x) => x.call.id !== f.call.id))}
          ><X class="size-4" /></button
        >
      </div>
    {/each}
  </div>
{/if}

<script lang="ts" module>
  import { m as msg } from '$lib/paraglide/messages.js'

  export type MemberHandoff = 'brain' | 'messages'

  /** Ends the first-run server-side (POST /api/onboarding/member-welcome) and says where the handoff goes. */
  async function postMemberWelcome(): Promise<MemberHandoff> {
    const res = await fetch('/api/onboarding/member-welcome', { method: 'POST' })
    const body = (await res.json().catch(() => null)) as {
      handoff?: MemberHandoff
      error?: string
    } | null
    if (!res.ok)
      throw new Error(body?.error ?? msg.welcome_member_finish_failed({ status: res.status }))
    if (body?.handoff !== 'brain' && body?.handoff !== 'messages')
      throw new Error(msg.welcome_member_no_handoff())
    return body.handoff
  }
</script>

<script lang="ts">
  import Bell from '@lucide/svelte/icons/bell'
  import Check from '@lucide/svelte/icons/check'
  import ChevronRight from '@lucide/svelte/icons/chevron-right'
  import Download from '@lucide/svelte/icons/download'
  import LoaderCircle from '@lucide/svelte/icons/loader-circle'
  import { onMount } from 'svelte'
  import { fly } from 'svelte/transition'
  import BootOpening from '$lib/components/boot-opening.svelte'
  import BootOrb from '$lib/components/boot-orb.svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import FirstRunContinue from '$lib/components/first-run-continue.svelte'
  import FirstRunSecondary from '$lib/components/first-run-secondary.svelte'
  import type { ShownError } from '$lib/errors/agent-report'
  import {
    BOOT_MS,
    HELLO_MS,
    bootTimers,
    openBootSequence,
    watchReducedMotion,
  } from '$lib/onboarding/boot-sequence'
  import { m } from '$lib/paraglide/messages.js'
  import { postSubscribe, postTestPush, shownPushFailure, subscribeToPush } from '$lib/push/client'
  import { onInstallChange, readInstallEnvironment } from '$lib/pwa/install'
  import InstallAppDialog from '$lib/pwa/install-app-dialog.svelte'
  import { installGuide, type InstallGuide } from '$lib/pwa/install-prompt'
  import { pushPromptState, readPushEnvironment, type PushEnvironment } from '$lib/pwa/push-prompt'
  import { isSoundEnabled, playActPulse, playConnectChime } from '$lib/sound/boot-sound'

  type Teammate = { id: string; name: string; image: string | null; title: string | null }

  let {
    firstName,
    companyName,
    inviterName,
    team,
    bootMs = BOOT_MS,
    helloMs = HELLO_MS,
    readInstall = () => installGuide(readInstallEnvironment()),
    watchInstall = onInstallChange,
    readPush = readPushEnvironment,
    enablePush = async () => postSubscribe(await subscribeToPush()),
    testPush = () => postTestPush(),
    finish = postMemberWelcome,
    onhandoff,
  }: {
    firstName: string | null
    companyName: string | null
    /** Null: no inviter line (open join, or the inviter left). */
    inviterName: string | null
    team: Teammate[]
    /** How long the boot light holds before the greeting (tests shorten it). */
    bootMs?: number
    /** How long the greeting holds before the lines (tests shorten it). */
    helloMs?: number
    /** This browser's install state (src/lib/pwa/install-prompt.ts). */
    readInstall?: () => InstallGuide
    /** Calls back when the browser offers or reports an install; returns the unsubscribe. */
    watchInstall?: (callback: () => void) => () => void
    readPush?: () => Promise<PushEnvironment>
    /** Subscribes this device (the permission prompt comes from the person's tap). */
    enablePush?: () => Promise<void>
    /** A test notification (notifications.test through POST /api/push/test). */
    testPush?: () => Promise<unknown>
    finish?: () => Promise<MemberHandoff>
    /** Where the person goes once it is done: the brain's chat, or Messages without a provider. */
    onhandoff: (to: MemberHandoff) => void | Promise<void>
  } = $props()

  /**
   * The member first-run (plan/member-first-run.md): the owner's boot language
   * (orb, one line at a time, sound, reduced motion, any key or click advances,
   * a muted Skip in the corner) for a person who joined. Every act carries a
   * tangible purpose (.pi/skills/tangible-purpose-ui):
   *   boot → hello (the name is known; never asked) → two lines → the team →
   *   stay reachable (install, notifications; never a gate) → handoff.
   * Finishing and skipping mean the same thing: never again.
   */
  type Act = 'boot' | 'hello' | 'lines' | 'team' | 'reachable' | 'leaving'

  // svelte-ignore state_referenced_locally
  const lines = [
    companyName
      ? m.member_welcome_to_company({ company: companyName })
      : m.member_welcome_to_unnamed(),
    m.member_welcome_what_lives_here(),
  ]
  // svelte-ignore state_referenced_locally
  const greeting = firstName
    ? m.member_welcome_hello({ name: firstName })
    : m.member_welcome_hello_unnamed()

  let act = $state<Act>('boot')
  let lineIndex = $state(0)
  let reducedMotion = $state(false)
  const motion = $derived(reducedMotion ? 0 : 1)

  /** Install: hidden when already installed; done once the browser reports it. */
  let install = $state<'offer' | 'done' | 'hidden'>('offer')
  /** Notifications on this device, from what the browser can do (push-prompt.ts). */
  let push = $state<'ask' | 'on' | 'tested' | 'denied' | 'install-first' | 'hidden'>('hidden')
  let pushBusy = $state(false)
  let pushError = $state<ShownError | null>(null)
  let installDialog = $state<ReturnType<typeof InstallAppDialog> | null>(null)

  let finishing = $state(false)
  let finishError = $state<string | null>(null)

  const timers = bootTimers()

  const reachableOffers = $derived(install !== 'hidden' || push !== 'hidden')
  const reachableDone = $derived(
    (install === 'hidden' || install === 'done') && push !== 'ask' && push !== 'install-first',
  )

  /** Up to two initials for a person without a picture. */
  function initials(name: string): string {
    const parts = name.trim().split(/\s+/).filter(Boolean)
    return (
      (parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts.at(-1)?.[0] ?? '') : '')
    ).toUpperCase()
  }

  function pulse(): void {
    if (isSoundEnabled()) playActPulse()
  }

  function go(next: Act): void {
    if (act === next) return
    act = next
    if (next === 'hello') timers.later(() => act === 'hello' && go('lines'), helloMs)
    if (next === 'lines') lineIndex = 0
    pulse()
  }

  /** On from the lines: the team when there is one, then reachable when it offers anything, then the handoff. */
  function afterLines(): void {
    if (team.length > 0) go('team')
    else afterTeam()
  }

  function afterTeam(): void {
    if (reachableOffers) go('reachable')
    else void done()
  }

  function advance(): void {
    if (finishing) return
    if (act === 'boot') go('hello')
    else if (act === 'hello') go('lines')
    else if (act === 'lines') {
      if (lineIndex < lines.length - 1) {
        lineIndex += 1
        pulse()
      } else afterLines()
    }
  }

  const IGNORED_KEYS = new Set(['Tab', 'Shift', 'Control', 'Alt', 'Meta', 'Escape', 'CapsLock'])

  /** Any key advances the opening and the lines — not while a control has focus (it handles its own key). */
  function onKeydown(e: KeyboardEvent): void {
    if (IGNORED_KEYS.has(e.key) || e.metaKey || e.ctrlKey || e.altKey) return
    if (
      e.target instanceof HTMLElement &&
      e.target.closest('button, a, input, textarea, select, [role="dialog"]')
    )
      return
    if (act === 'boot' || act === 'hello' || act === 'lines') advance()
  }

  function readInstallState(): void {
    let guide: InstallGuide
    try {
      guide = readInstall()
    } catch (err) {
      // The dialog says what went wrong when opened; the offer stays.
      console.error('[member-welcome] reading the install state failed', err)
      return
    }
    if (guide.kind === 'installed' || guide.kind === 'just-installed') {
      if (install === 'offer') {
        install = 'done'
        if (isSoundEnabled()) playConnectChime()
      }
    }
  }

  async function readPushState(): Promise<void> {
    const state = pushPromptState(await readPush())
    push = state === 'unsupported' ? 'hidden' : state
  }

  async function turnOnNotifications(): Promise<void> {
    if (pushBusy) return
    pushBusy = true
    pushError = null
    try {
      await enablePush()
      await testPush()
      push = 'tested'
      if (isSoundEnabled()) playConnectChime()
    } catch (err) {
      pushError = shownPushFailure(err)
      await readPushState().catch((e) =>
        console.error('[member-welcome] re-reading notifications failed', e),
      )
    } finally {
      pushBusy = false
    }
  }

  async function done(): Promise<void> {
    if (finishing) return
    finishing = true
    finishError = null
    try {
      const to = await finish()
      act = 'leaving'
      // The orb dissolves into the app.
      await new Promise((r) => setTimeout(r, 600 * motion))
      await onhandoff(to)
    } catch (err) {
      finishError = err instanceof Error ? err.message : String(err)
      finishing = false
    }
  }

  onMount(() => {
    openBootSequence()
    const stopMotion = watchReducedMotion((reduced) => (reducedMotion = reduced))
    // Already installed at the start: nothing to offer, the row is not shown.
    try {
      if (readInstall().kind === 'installed') install = 'hidden'
    } catch (err) {
      console.error('[member-welcome] reading the install state failed', err)
    }
    const stopInstall = watchInstall(readInstallState)
    readPushState().catch((err) =>
      console.error('[member-welcome] reading notifications failed', err),
    )
    timers.later(() => act === 'boot' && go('hello'), bootMs)
    return () => {
      timers.clear()
      stopMotion()
      stopInstall()
    }
  })

  // The owner tour's tokens (welcome-wizard.svelte), one scale for every act: the lines' type
  // (sentences), its quiet line, its Continue buttons (text on the lines, filled on content
  // acts as in its domain/mail acts) and its muted Skip.
  const lineClass = 'text-2xl font-light tracking-tight text-balance sm:text-3xl'
  const quietClass = 'text-base leading-relaxed text-balance text-muted-foreground sm:text-lg'
  /** One row of the reachable list: icon · label · state — every row the same width and height. */
  const rowClass =
    'grid h-14 w-full grid-cols-[1.25rem_1fr_1.25rem] items-center gap-3 px-3 text-left text-sm'
</script>

<svelte:window onkeydown={onKeydown} />

{#snippet skip()}
  <FirstRunSecondary busy={finishing} onclick={() => void done()} data-testid="member-welcome-skip">
    {m.member_welcome_skip()}
  </FirstRunSecondary>
{/snippet}

<!--
  One centered column, one vertical scale: orb → (eyebrow 8px) heading → 24px content → 32px
  actions (Continue, then Skip 8px under it). The whole act is centered vertically as one unit.
-->
<div
  class="flex w-full flex-1 flex-col items-center justify-center px-4 py-10 sm:px-6"
  data-testid="member-welcome"
>
  <BootOrb dissolving={act === 'leaving'} />

  <div class="flex w-full max-w-xl flex-col items-center text-center" aria-live="polite">
    {#if act === 'boot' || act === 'hello' || act === 'leaving'}
      {#if act !== 'leaving'}
        <BootOpening
          {act}
          {greeting}
          {motion}
          continueLabel={m.member_welcome_continue()}
          onadvance={advance}
        />
      {/if}
      <div class="mt-8 flex flex-col items-center" class:invisible={act === 'leaving'}>
        {@render skip()}
      </div>
    {:else if act === 'lines'}
      {#key lineIndex}
        <button type="button" class="cursor-pointer text-inherit" onclick={advance}>
          <span
            class="block {lineIndex === 0 ? lineClass : quietClass}"
            in:fly={{ y: 10 * motion, duration: 700 * motion }}
          >
            {lines[lineIndex]}
          </span>
        </button>
      {/key}
      <div class="mt-8 flex flex-col items-center gap-3">
        <FirstRunContinue onclick={advance} data-testid="member-welcome-continue">
          {m.member_welcome_continue()}
        </FirstRunContinue>
        {@render skip()}
      </div>
    {:else if act === 'team'}
      <section
        class="flex w-full flex-col items-center"
        in:fly={{ y: 10 * motion, duration: 700 * motion }}
      >
        {#if inviterName}
          <p class="text-sm text-muted-foreground" data-testid="member-welcome-inviter">
            {m.member_welcome_invited_by({ inviter: inviterName })}
          </p>
        {/if}
        <h1 class="{lineClass} {inviterName ? 'mt-2' : ''}">{m.member_welcome_team()}</h1>
        <ul
          class="mt-6 flex w-fit max-w-full flex-col gap-1 text-left"
          data-testid="member-welcome-team"
        >
          {#each team as person (person.id)}
            <li class="flex h-12 min-w-0 items-center gap-3">
              {#if person.image}
                <img
                  src={person.image}
                  alt={person.name}
                  class="size-9 shrink-0 rounded-full object-cover"
                />
              {:else}
                <span
                  class="grid size-9 shrink-0 place-items-center rounded-full bg-muted text-xs font-medium text-muted-foreground"
                  aria-hidden="true">{initials(person.name)}</span
                >
              {/if}
              <span class="flex min-w-0 flex-col">
                <span class="truncate text-sm leading-5 font-medium">{person.name}</span>
                {#if person.title}
                  <span class="truncate text-xs leading-4 text-muted-foreground"
                    >{person.title}</span
                  >
                {/if}
              </span>
            </li>
          {/each}
        </ul>
        <div class="mt-8 flex flex-col items-center gap-3">
          <FirstRunContinue onclick={afterTeam} data-testid="member-welcome-continue">
            {m.member_welcome_continue()}
          </FirstRunContinue>
          {@render skip()}
        </div>
      </section>
    {:else if act === 'reachable'}
      <section
        class="flex w-full flex-col items-center"
        in:fly={{ y: 10 * motion, duration: 700 * motion }}
        data-testid="member-welcome-reachable"
      >
        <h1 class={lineClass}>{m.member_welcome_reachable()}</h1>
        <div
          class="mt-6 flex w-full max-w-xs flex-col divide-y divide-border border-y border-border"
        >
          {#if install !== 'hidden'}
            {#if install === 'done'}
              <div class={rowClass} data-testid="member-welcome-install" data-done="true">
                <Download
                  class="size-5 text-muted-foreground"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <span>{m.member_welcome_installed()}</span>
                <Check class="size-5" strokeWidth={1.75} aria-hidden="true" />
              </div>
            {:else}
              <button
                type="button"
                class="{rowClass} hover:bg-muted/50"
                onclick={() => installDialog?.show()}
                data-testid="member-welcome-install"
              >
                <Download
                  class="size-5 text-muted-foreground"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <span class="font-medium">{m.member_welcome_install()}</span>
                <ChevronRight
                  class="size-5 text-muted-foreground"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
              </button>
            {/if}
          {/if}
          {#if push !== 'hidden'}
            {#if push === 'ask'}
              <button
                type="button"
                class="{rowClass} hover:bg-muted/50 disabled:opacity-50"
                disabled={pushBusy}
                onclick={() => void turnOnNotifications()}
                data-testid="member-welcome-notifications"
              >
                <Bell class="size-5 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
                <span class="font-medium">{m.member_welcome_notifications()}</span>
                {#if pushBusy}
                  <LoaderCircle
                    class="size-5 animate-spin text-muted-foreground"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                {:else}
                  <ChevronRight
                    class="size-5 text-muted-foreground"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                {/if}
              </button>
            {:else}
              <div
                class="{rowClass} {push === 'on' || push === 'tested'
                  ? ''
                  : 'h-auto min-h-14 py-3'}"
                data-testid="member-welcome-notifications"
                data-done={push === 'on' || push === 'tested'}
              >
                <Bell class="size-5 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
                {#if push === 'on' || push === 'tested'}
                  <span
                    >{push === 'tested'
                      ? m.member_welcome_notifications_tested()
                      : m.member_welcome_notifications_on()}</span
                  >
                  <Check class="size-5" strokeWidth={1.75} aria-hidden="true" />
                {:else}
                  <span class="text-xs leading-5 text-muted-foreground">
                    {push === 'install-first'
                      ? m.member_welcome_notifications_install_first()
                      : m.member_welcome_notifications_blocked()}
                  </span>
                  <span aria-hidden="true"></span>
                {/if}
              </div>
            {/if}
          {/if}
        </div>
        {#if pushError}
          <ErrorNotice
            class="mt-4 w-full max-w-xs text-left"
            error={pushError.error}
            agent={pushError.agent}
            attempted="Turning on notifications in the member welcome (subscribe, then POST /api/push/test)"
          />
        {/if}
        <div class="mt-8 flex flex-col items-center gap-3">
          <FirstRunContinue
            busy={finishing}
            onclick={() => void done()}
            data-testid="member-welcome-continue"
          >
            {reachableDone ? m.member_welcome_continue() : m.member_welcome_later()}
          </FirstRunContinue>
          {@render skip()}
        </div>
      </section>
    {/if}

    {#if finishError}
      <ErrorNotice
        class="mt-6 items-center text-center leading-relaxed"
        error={finishError}
        attempted="Finishing the member welcome (POST /api/onboarding/member-welcome)"
      />
    {/if}
  </div>
</div>

<InstallAppDialog bind:this={installDialog} />

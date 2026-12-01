<script lang="ts" module>
  export type MemberHandoff = 'brain' | 'messages'

  /** Ends the first-run server-side (POST /api/onboarding/member-welcome) and says where the handoff goes. */
  async function postMemberWelcome(): Promise<MemberHandoff> {
    const res = await fetch('/api/onboarding/member-welcome', { method: 'POST' })
    const body = (await res.json().catch(() => null)) as { handoff?: MemberHandoff; error?: string } | null
    if (!res.ok) throw new Error(body?.error ?? `Saving that the welcome is done failed (HTTP ${res.status}).`)
    if (body?.handoff !== 'brain' && body?.handoff !== 'messages')
      throw new Error('The server did not say where the welcome hands off to.')
    return body.handoff
  }
</script>

<script lang="ts">
  import Check from '@lucide/svelte/icons/check'
  import LoaderCircle from '@lucide/svelte/icons/loader-circle'
  import { onMount } from 'svelte'
  import { fly } from 'svelte/transition'
  import BootOpening from '$lib/components/boot-opening.svelte'
  import BootOrb from '$lib/components/boot-orb.svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import type { ShownError } from '$lib/errors/agent-report'
  import { BOOT_MS, HELLO_MS, bootTimers, openBootSequence, watchReducedMotion } from '$lib/onboarding/boot-sequence'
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
    companyName ? m.member_welcome_to_company({ company: companyName }) : m.member_welcome_to_unnamed(),
    m.member_welcome_what_lives_here(),
  ]
  // svelte-ignore state_referenced_locally
  const greeting = firstName ? m.member_welcome_hello({ name: firstName }) : m.member_welcome_hello_unnamed()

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
    if (e.target instanceof HTMLElement && e.target.closest('button, a, input, textarea, select, [role="dialog"]')) return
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
      await readPushState().catch((e) => console.error('[member-welcome] re-reading notifications failed', e))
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
    readPushState().catch((err) => console.error('[member-welcome] reading notifications failed', err))
    timers.later(() => act === 'boot' && go('hello'), bootMs)
    return () => {
      timers.clear()
      stopMotion()
      stopInstall()
    }
  })

  const rowClass = 'flex min-h-11 items-center justify-between gap-4 border-b border-border py-2 text-sm'
  const actionClass =
    'text-sm font-medium text-foreground underline-offset-4 hover:underline disabled:opacity-50'
</script>

<svelte:window onkeydown={onKeydown} />

<div
  class="flex w-full flex-1 flex-col items-center justify-center px-4 py-10 sm:px-6"
  data-testid="member-welcome"
>
  <BootOrb dissolving={act === 'leaving'} />

  <div class="relative w-full max-w-xl" aria-live="polite">
    {#if act === 'boot' || act === 'hello'}
      <BootOpening {act} {greeting} {motion} continueLabel={m.member_welcome_continue()} onadvance={advance} />
    {:else if act === 'lines'}
      <div class="text-center">
        {#key lineIndex}
          <p
            class="text-2xl font-light tracking-tight text-balance sm:text-3xl"
            in:fly={{ y: 10 * motion, duration: 700 * motion }}
          >
            <button type="button" class="cursor-pointer text-inherit" onclick={advance}>{lines[lineIndex]}</button>
          </p>
        {/key}
        <button
          type="button"
          class="mt-10 h-10 px-8 text-sm font-medium text-foreground underline-offset-4 hover:underline"
          onclick={advance}
          data-testid="member-welcome-continue"
        >
          {m.member_welcome_continue()}
        </button>
      </div>
    {:else if act === 'team'}
      <div class="mx-auto max-w-md" in:fly={{ y: 10 * motion, duration: 700 * motion }}>
        <h1 class="text-center text-2xl font-light tracking-tight text-balance sm:text-3xl">
          {inviterName ? m.member_welcome_invited_by({ inviter: inviterName }) : m.member_welcome_people_here()}
        </h1>
        <ul class="mt-8 flex flex-col gap-3" data-testid="member-welcome-team">
          {#each team as person (person.id)}
            <li class="flex items-center gap-3">
              {#if person.image}
                <img src={person.image} alt={person.name} class="size-10 shrink-0 rounded-full object-cover" />
              {:else}
                <span
                  class="grid size-10 shrink-0 place-items-center rounded-full bg-muted text-sm font-medium text-muted-foreground"
                  aria-hidden="true">{person.name.trim().charAt(0).toUpperCase()}</span
                >
              {/if}
              <span class="flex min-w-0 flex-col">
                <span class="truncate text-sm font-medium">{person.name}</span>
                {#if person.title}
                  <span class="truncate text-xs text-muted-foreground">{person.title}</span>
                {/if}
              </span>
            </li>
          {/each}
        </ul>
        <div class="mt-10 text-center">
          <button
            type="button"
            class="h-10 px-8 text-sm font-medium text-foreground underline-offset-4 hover:underline"
            onclick={afterTeam}
            data-testid="member-welcome-continue"
          >
            {m.member_welcome_continue()}
          </button>
        </div>
      </div>
    {:else if act === 'reachable'}
      <div class="mx-auto max-w-md" in:fly={{ y: 10 * motion, duration: 700 * motion }} data-testid="member-welcome-reachable">
        <h1 class="text-center text-2xl font-light tracking-tight text-balance sm:text-3xl">
          {m.member_welcome_reachable()}
        </h1>
        <div class="mt-8 flex flex-col">
          {#if install !== 'hidden'}
            <div class={rowClass} data-testid="member-welcome-install">
              {#if install === 'done'}
                <span class="inline-flex items-center gap-2"><Check class="size-4" strokeWidth={1.75} />{m.member_welcome_installed()}</span>
              {:else}
                <button type="button" class={actionClass} onclick={() => installDialog?.show()}>
                  {m.member_welcome_install()}
                </button>
              {/if}
            </div>
          {/if}
          {#if push !== 'hidden'}
            <div class={rowClass} data-testid="member-welcome-notifications">
              {#if push === 'on' || push === 'tested'}
                <span class="inline-flex items-center gap-2"
                  ><Check class="size-4" strokeWidth={1.75} />{push === 'tested'
                    ? m.member_welcome_notifications_tested()
                    : m.member_welcome_notifications_on()}</span
                >
              {:else if push === 'ask'}
                <button type="button" class={actionClass} disabled={pushBusy} onclick={() => void turnOnNotifications()}>
                  {#if pushBusy}<LoaderCircle class="mr-1 inline size-4 animate-spin" strokeWidth={1.75} />{/if}
                  {m.member_welcome_notifications()}
                </button>
              {:else if push === 'install-first'}
                <span class="text-muted-foreground">{m.member_welcome_notifications_install_first()}</span>
              {:else if push === 'denied'}
                <span class="text-muted-foreground">{m.member_welcome_notifications_blocked()}</span>
              {/if}
            </div>
          {/if}
        </div>
        {#if pushError}
          <ErrorNotice
            class="mt-4"
            error={pushError.error}
            agent={pushError.agent}
            attempted="Turning on notifications in the member welcome (subscribe, then POST /api/push/test)"
          />
        {/if}
        <div class="mt-10 text-center">
          <button
            type="button"
            class="h-10 px-8 text-sm font-medium text-foreground underline-offset-4 hover:underline disabled:opacity-50"
            disabled={finishing}
            onclick={() => void done()}
            data-testid="member-welcome-continue"
          >
            {reachableDone ? m.member_welcome_continue() : m.member_welcome_later()}
          </button>
        </div>
      </div>
    {/if}
  </div>

  {#if finishError}
    <ErrorNotice
      class="mt-6 items-center text-center leading-relaxed"
      error={finishError}
      attempted="Finishing the member welcome (POST /api/onboarding/member-welcome)"
    />
  {/if}

  {#if act !== 'leaving'}
    <div class="fixed right-5 bottom-5">
      <button
        type="button"
        class="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-xs disabled:opacity-50"
        disabled={finishing}
        onclick={() => void done()}
        data-testid="member-welcome-skip"
      >
        {#if finishing}<LoaderCircle class="size-3 animate-spin" strokeWidth={1.75} />{/if}
        {m.member_welcome_skip()}
      </button>
    </div>
  {/if}
</div>

<InstallAppDialog bind:this={installDialog} />

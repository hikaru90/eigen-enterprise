<script lang="ts" module>
  import type { SelfPresence } from '$lib/messages/self-presence.svelte'
  import type { LiveCursors } from '$lib/presence/live-cursors.svelte'

  /** Me at the foot of the sidebar: who the card shows, and my status keeper (null while Messages is off). */
  export type MenuMe = {
    name: string
    email: string | null
    image: string | null
    presence: SelfPresence | null
    /** The live cursors, with my "Disable mouse movement sharing"; left out or null while Messages is off. */
    cursors?: LiveCursors | null
    /** The collapsed sidebar rail: the avatar only (the words stay for screen readers); the menu opens to the right. */
    compact?: boolean
  }
</script>

<script lang="ts">
  import AudioLines from '@lucide/svelte/icons/audio-lines'
  import ChevronDown from '@lucide/svelte/icons/chevron-down'
  import ChevronsUpDown from '@lucide/svelte/icons/chevrons-up-down'
  import Download from '@lucide/svelte/icons/download'
  import Gauge from '@lucide/svelte/icons/gauge'
  import LoaderCircle from '@lucide/svelte/icons/loader-circle'
  import LogOut from '@lucide/svelte/icons/log-out'
  import MapPin from '@lucide/svelte/icons/map-pin'
  import Moon from '@lucide/svelte/icons/moon'
  import MousePointer2Off from '@lucide/svelte/icons/mouse-pointer-2-off'
  import Palette from '@lucide/svelte/icons/palette'
  import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal'
  import Speech from '@lucide/svelte/icons/speech'
  import UserCog from '@lucide/svelte/icons/user-cog'
  import Volume2 from '@lucide/svelte/icons/volume-2'
  import { goto } from '$app/navigation'
  import { resolve } from '$app/paths'
  import { usageMeter, type AiUsageToday } from '$lib/ai-usage/usage'
  import { requestSignOut } from '$lib/auth/sign-out'
  import AudioDevicesSettings from '$lib/components/audio-devices-settings.svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import * as Popover from '$lib/components/ui/popover'
  import { Switch } from '$lib/components/ui/switch'
  import UserAvatar from '$lib/components/user-avatar.svelte'
  import { presenceLabel } from '$lib/messages/presence'
  import { m } from '$lib/paraglide/messages.js'
  import { isStandalone } from '$lib/pwa/install'
  import InstallAppDialog from '$lib/pwa/install-app-dialog.svelte'
  import { isSoundEnabled, setSoundEnabled } from '$lib/sound/boot-sound'
  import { isVoiceEnabled, setVoiceEnabled } from '$lib/speech/tts'
  import VoicePlaybackControls from '$lib/speech/voice-playback-controls.svelte'
  import ThemeSwitch from '$lib/theme/theme-switch.svelte'

  /**
   * Me and my preferences at the foot of the sidebar (owner, 2026-12-20): one
   * button — a pill on the card ground with my picture and its status dot, my
   * name, my status in words and ⇕ (no cog: Settings' cog in the nav is the only
   * one) — that opens one menu: upward, to the right from the collapsed rail.
   * The menu starts with me (picture, name, email), then my status (Do not
   * disturb, Share where I am, Disable mouse movement sharing), my AI use today (settings.my_ai_usage, as in the
   * assistant panel), then what is per person / per device: theme (Light ·
   * Dark · System), sound (boot sequence), assistant voice, audio devices
   * (shared with calls), the reading voice's speed and volume, "Install app"
   * (hidden inside the installed app), and sign out. Without Messages (no
   * presence) the same button and menu work without the status part.
   *
   * Without `me` (the first-run frame, which has no nav) the trigger is the
   * plain preferences icon in the corner and the menu holds the preferences only.
   */
  let { side = 'top', me = null }: { side?: 'top' | 'right'; me?: MenuMe | null } = $props()

  let menuOpen = $state(false)
  let signingOut = $state(false)
  /** Why signing out was held back (it would end the only way back in); null when it wasn't. */
  let lockout = $state<string | null>(null)
  let soundOn = $state(true)
  let voiceOn = $state(true)
  let devicesOpen = $state(false)
  let playbackOpen = $state(false)
  let error = $state<string | null>(null)
  let runningAsApp = $state(false)
  let installDialog = $state<ReturnType<typeof InstallAppDialog> | null>(null)
  /** My AI use today, read each time the menu opens; null until read. */
  let usage = $state<AiUsageToday | null>(null)
  let usageError = $state<string | null>(null)

  const self = $derived(me?.presence ?? null)
  const cursors = $derived(me?.cursors ?? null)
  const view = $derived(self?.view ?? null)
  const statusLabel = $derived(
    view
      ? presenceLabel(view, new Date())
      : self?.error
        ? m.presence_status_unavailable()
        : m.presence_checking(),
  )
  const meter = $derived(usage ? usageMeter(usage) : null)
  /** Ten segments, like a battery: how many are filled. */
  const filled = $derived(meter?.kind === 'capped' ? Math.round(meter.share * 10) : 0)
  const hot = $derived(meter?.kind === 'capped' && meter.zone !== 'ok')
  const menuSide = $derived(me ? (me.compact ? 'right' : 'top') : side)
  /** The picture's test id: what the footer showed before it was one avatar (status / picture / initial). */
  const avatarTestid = $derived(
    self ? 'shell-presence-avatar' : me?.image ? 'shell-user-avatar' : 'shell-user-initial',
  )

  const row =
    'flex w-full cursor-pointer items-center gap-3 rounded-[11px] border border-transparent px-2.5 h-9 text-left text-[13.5px] text-muted-foreground transition-colors hover:border-foreground/[0.06] hover:bg-foreground/[0.05] hover:text-foreground focus-visible:border-foreground/[0.06] focus-visible:bg-foreground/[0.05] focus-visible:text-foreground focus-visible:outline-none disabled:opacity-50'
  /** A row holding a switch: no hover box (the switch is the control), the words darken. */
  const toggleRow =
    'flex w-full cursor-pointer items-center gap-3 px-2.5 h-9 text-left text-[13.5px] text-muted-foreground transition-colors hover:text-foreground focus-within:text-foreground'
  const icon = 'size-4 shrink-0'

  function openInstall(): void {
    menuOpen = false
    installDialog?.show()
  }

  function setSound(on: boolean): void {
    soundOn = on
    setSoundEnabled(on)
  }

  function setVoice(on: boolean): void {
    voiceOn = on
    setVoiceEnabled(on)
  }

  async function readUsage(): Promise<void> {
    usageError = null
    try {
      const res = await fetch('/api/assistant/usage', { headers: { accept: 'application/json' } })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      usage = (await res.json()) as AiUsageToday
    } catch (err) {
      usage = null
      usageError = err instanceof Error ? err.message : String(err)
    }
  }

  function syncMenu(): void {
    soundOn = isSoundEnabled()
    voiceOn = isVoiceEnabled()
    devicesOpen = false
    playbackOpen = false
    runningAsApp = isStandalone()
    if (me) void readUsage()
  }

  async function signOut(confirmLockout = false): Promise<void> {
    if (signingOut) return
    signingOut = true
    error = null
    try {
      const r = await requestSignOut(confirmLockout)
      if (!r.ok) {
        lockout = r.lockout
        return
      }
      lockout = null
      await goto(resolve('/login'))
      menuOpen = false
    } catch (err) {
      error = err instanceof Error ? err.message : String(err)
    } finally {
      signingOut = false
    }
  }
</script>

<Popover.Root bind:open={menuOpen} onOpenChange={(open) => open && syncMenu()}>
  {#if me}
    <!-- One pill, 6px inset all round so the 32px picture is concentric in its 44px; the status
         dot's ring is the card it sits on. -->
    <Popover.Trigger
      class="group/me flex h-11 min-w-0 cursor-pointer items-center rounded-full bg-card p-1.5 text-left text-card-foreground outline-none [--presence-ring:var(--card)] hover:shadow-[inset_0_0_0_1px_var(--border)] focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:shadow-[inset_0_0_0_1px_var(--border)] {me.compact
        ? 'w-11 justify-center'
        : 'w-full gap-2.5 pr-3'}"
      data-testid="home-settings-trigger"
    >
      <UserAvatar
        name={me.name}
        image={me.image}
        size="default"
        round
        presence={view}
        testid={avatarTestid}
        dotTestid="shell-presence-dot"
      />
      <span class={me.compact ? 'sr-only' : 'min-w-0 flex-1'}>
        <span class="type-label block truncate text-foreground" data-testid="shell-user"
          >{me.name}</span
        >
        {#if self}
          <span
            class="block truncate text-xs {self.error && !view
              ? 'text-destructive'
              : 'text-muted-foreground'}"
            data-testid="shell-presence-label">{statusLabel}</span
          >
        {:else if me.email && me.email !== me.name}
          <span class="block truncate text-xs text-muted-foreground">{me.email}</span>
        {/if}
        <span class="sr-only">{m.nav_menu_preferences()}</span>
      </span>
      {#if !me.compact}
        <ChevronsUpDown
          class="size-4 shrink-0 text-muted-foreground transition-colors group-hover/me:text-foreground group-data-[state=open]/me:text-foreground"
          strokeWidth={1.75}
          aria-hidden="true"
        />
      {/if}
    </Popover.Trigger>
  {:else}
    <Popover.Trigger
      class="text-muted-foreground hover:text-foreground flex size-8 cursor-pointer items-center justify-center rounded-sm transition-colors focus-visible:outline-none focus-visible:ring-1 -ring"
      aria-label={m.nav_menu_preferences()}
      data-testid="home-settings-trigger"
    >
      <UserCog class="pointer-events-none size-5 shrink-0" aria-hidden="true" strokeWidth={1.75} />
    </Popover.Trigger>
  {/if}
  <Popover.Content
    align={me ? 'start' : 'end'}
    side={menuSide}
    sideOffset={8}
    collisionPadding={8}
    class="z-50 max-h-[calc(100dvh-1rem)] gap-0 overflow-x-hidden overflow-y-auto rounded-2xl p-1.5 text-sm [--presence-ring:var(--card)] {me &&
    !me.compact
      ? 'w-(--bits-popover-anchor-width) min-w-64'
      : 'w-64'}"
    data-testid="home-settings-menu"
  >
    {#if me}
      <!-- Me: picture (32) with its status dot, name and email. -->
      <div class="flex min-w-0 items-center gap-2.5 px-2 pt-2 pb-2.5" data-testid="menu-me">
        <UserAvatar
          name={me.name}
          image={me.image}
          size="default"
          round
          presence={view}
          testid="menu-avatar"
          dotTestid="menu-presence-dot"
        />
        <span class="min-w-0 flex-1">
          <span class="type-label block truncate text-foreground">{me.name}</span>
          {#if me.email}
            <span class="mt-0.5 type-small block truncate text-muted-foreground" data-testid="shell-presence-email"
              >{me.email}</span
            >
          {/if}
        </span>
      </div>
      <div class="mx-1.5 mb-1 h-px bg-foreground/[0.07]"></div>
      {#if self}
        <!-- My status (what the separate status card held): Do not disturb, Share where I am. -->
        {#if view}
          <label
            for="shell-presence-dnd"
            class={row}
            title={m.presence_dnd_hint()}
          >
            <Moon class={icon} strokeWidth={1.75} aria-hidden="true" />
            <span class="flex-1">{m.presence_dnd()}</span>
            <Switch
              id="shell-presence-dnd"
              size="sm"
              disabled={self.saving}
              data-testid="presence-dnd"
              bind:checked={() => view?.doNotDisturb ?? false, (on) => void self?.setDoNotDisturb(on)}
            />
          </label>
          {#if self.shareWhere !== null}
            <label for="shell-presence-dnd-share-where" class={row}>
              <MapPin class={icon} strokeWidth={1.75} aria-hidden="true" />
              <span class="flex-1">{m.presence_share_where()}</span>
              <Switch
                id="shell-presence-dnd-share-where"
                size="sm"
                disabled={self.saving}
                data-testid="presence-share-where"
                aria-describedby="shell-presence-share-where-hint"
                bind:checked={() => self?.shareWhere ?? false, (on) => void self?.setShareWhere(on)}
              />
            </label>
            <p
              id="shell-presence-share-where-hint"
              class="-mt-1 pr-2.5 pb-1 pl-[2.6rem] text-xs leading-snug text-muted-foreground"
              data-testid="presence-share-where-hint"
            >
              {m.presence_share_where_hint()}
            </p>
          {/if}
          {#if cursors}
            <!-- Only my pointer: the others' stay visible to me. -->
            <!-- The words take two lines at the menu's width: the row grows with them. -->
            <label for="menu-cursor-sharing-off" class="{row} h-auto! min-h-9 py-2 leading-snug">
              <MousePointer2Off class={icon} strokeWidth={1.75} aria-hidden="true" />
              <span class="flex-1">{m.presence_cursor_off()}</span>
              <Switch
                id="menu-cursor-sharing-off"
                size="sm"
                disabled={cursors.saving}
                data-testid="cursor-sharing-off"
                bind:checked={() => cursors?.sharing === false, (off) => void cursors?.setSharing(!off)}
              />
            </label>
            {#if cursors.error}
              <ErrorNotice
                class="px-2.5 py-1.5 text-xs leading-relaxed"
                error={cursors.error.error}
                agent={cursors.error.agent}
                attempted="Changing whether others see my mouse movements"
              />
            {/if}
          {/if}
        {:else if !self.error}
          <p class="px-2.5 py-2 text-xs text-muted-foreground">{m.presence_checking()}</p>
        {/if}
        {#if self.error}
          <ErrorNotice
            class="px-2.5 py-1.5 text-xs leading-relaxed"
            error={self.error.error}
            agent={self.error.agent}
            attempted="Keeping my status (presence) up to date"
          />
        {/if}
        <div class="mx-1.5 my-1 h-px bg-foreground/[0.07]"></div>
      {/if}

      <!-- My AI use today against the daily cap (settings.my_ai_usage). -->
      <div class="px-2.5 pt-2 pb-2.5" data-testid="menu-ai-usage">
        <div class="flex items-center gap-3">
          <Gauge class="{icon} text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
          <span class="type-label flex-1 text-foreground">{m.nav_menu_ai_today()}</span>
          {#if meter?.kind === 'capped'}
            <span
              class="flex gap-0.5"
              role="meter"
              aria-label={m.ui_ai_usage_meter_label()}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(meter.share * 100)}
              data-zone={meter.zone}
              data-testid="menu-ai-usage-bars"
            >
              {#each Array.from({ length: 10 }, (_, i) => i) as i (i)}
                <span
                  class="h-3 w-[5px] rounded-[2px] {i < filled
                    ? hot
                      ? 'bg-destructive'
                      : 'bg-foreground/80'
                    : 'bg-foreground/[0.12]'}"
                ></span>
              {/each}
            </span>
            <span
              class="min-w-8 text-right text-xs tabular-nums {hot
                ? 'text-destructive'
                : 'text-muted-foreground'}">{Math.round(meter.share * 100)}%</span
            >
          {/if}
        </div>
        {#if usageError}
          <ErrorNotice
            class="mt-1.5 text-xs leading-relaxed"
            error={usageError}
            attempted={m.nav_menu_ai_attempted()}
          />
        {:else}
          <p class="mt-1.5 text-xs leading-relaxed text-muted-foreground" data-testid="menu-ai-usage-note">
            {#if meter?.kind === 'capped'}
              {m.ui_ai_usage_spent_of_cap({ spent: meter.spent, cap: meter.cap })} ·
            {:else if meter}
              {m.ui_ai_usage_spent_today({ spent: meter.spent })} ·
            {/if}
            <a
              href={resolve('/settings/ai-usage')}
              class="text-foreground/80 underline decoration-1 underline-offset-[3px] hover:text-foreground"
              onclick={() => (menuOpen = false)}
              data-testid="menu-ai-usage-link">{m.nav_menu_ai_see_usage()}</a
            >
          </p>
        {/if}
      </div>
      <div class="mx-1.5 mb-1 h-px bg-foreground/[0.07]"></div>
    {/if}

    <div class="flex h-10 items-center gap-3 pr-1 pl-2.5 type-body text-muted-foreground">
      <Palette class={icon} strokeWidth={1.75} aria-hidden="true" />
      <span class="flex-1">{m.settings_theme_title()}</span>
      <ThemeSwitch testid="menu-theme-switch" iconsOnly />
    </div>
    <label for="menu-sound" class={toggleRow}>
      <Volume2 class={icon} strokeWidth={1.75} aria-hidden="true" />
      <span class="flex-1">{m.nav_menu_sound()}</span>
      <Switch
        id="menu-sound"
        size="xs"
        data-testid="sound-toggle"
        bind:checked={() => soundOn, (on) => setSound(on)}
      />
    </label>
    <label for="menu-voice" class={toggleRow} data-testid="voice-row">
      <Speech class={icon} strokeWidth={1.75} aria-hidden="true" />
      <span class="flex-1">{m.nav_menu_voice()}</span>
      <Switch
        id="menu-voice"
        size="xs"
        data-testid="voice-toggle"
        bind:checked={() => voiceOn, (on) => setVoice(on)}
      />
    </label>
    <button
      type="button"
      class={row}
      aria-expanded={devicesOpen}
      onclick={() => (devicesOpen = !devicesOpen)}
      data-testid="audio-devices-toggle"
    >
      <AudioLines class={icon} strokeWidth={1.75} aria-hidden="true" />
      <span class="flex-1">{m.nav_menu_audio_devices()}</span>
      <ChevronDown
        class="size-3 shrink-0 opacity-60 transition-transform {devicesOpen ? 'rotate-180' : ''}"
        strokeWidth={1.75}
      />
    </button>
    {#if devicesOpen}
      <AudioDevicesSettings />
    {/if}
    <button
      type="button"
      class={row}
      aria-expanded={playbackOpen}
      onclick={() => (playbackOpen = !playbackOpen)}
      data-testid="voice-playback-toggle"
    >
      <SlidersHorizontal class={icon} strokeWidth={1.75} aria-hidden="true" />
      <span class="flex-1">{m.nav_menu_voice_playback()}</span>
      <ChevronDown
        class="size-3 shrink-0 opacity-60 transition-transform {playbackOpen ? 'rotate-180' : ''}"
        strokeWidth={1.75}
      />
    </button>
    {#if playbackOpen}
      <VoicePlaybackControls />
    {/if}
    <div class="mx-1.5 my-1 h-px bg-foreground/[0.07]"></div>
    {#if !runningAsApp}
      <button type="button" class={row} onclick={openInstall} data-testid="install-app">
        <Download class={icon} strokeWidth={1.75} aria-hidden="true" />
        {m.nav_menu_install_app()}
      </button>
    {/if}
    <button
      type="button"
      class={row}
      disabled={signingOut}
      onclick={() => void signOut()}
      data-testid="sign-out"
    >
      {#if signingOut}
        <LoaderCircle class="{icon} animate-spin" strokeWidth={1.75} />
      {:else}
        <LogOut class={icon} strokeWidth={1.75} aria-hidden="true" />
      {/if}
      {m.nav_menu_sign_out()}
    </button>
    {#if lockout}
      <div
        class="mt-1 space-y-1.5 px-2.5 pb-1 text-xs leading-relaxed"
        role="alert"
        data-testid="sign-out-lockout"
      >
        <p class="text-destructive">{lockout}</p>
        <p class="flex gap-3">
          <a
            href={resolve('/settings/passkeys')}
            class="underline underline-offset-4"
            onclick={() => (menuOpen = false)}>{m.nav_menu_add_passkey()}</a
          >
          <Button
            variant="link"
            class="h-auto px-0 text-[length:inherit] text-inherit underline"
            onclick={() => void signOut(true)}
            data-testid="sign-out-anyway">{m.nav_menu_sign_out_anyway()}</Button
          >
        </p>
      </div>
    {/if}
    {#if error}
      <ErrorNotice
        class="mt-1 px-2.5 pb-1 text-xs leading-relaxed"
        {error}
        attempted={m.nav_menu_sign_out_attempted()}
      />
    {/if}
  </Popover.Content>
</Popover.Root>

<InstallAppDialog bind:this={installDialog} />

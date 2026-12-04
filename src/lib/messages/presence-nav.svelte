<script lang="ts">
  import type { SelfPresence } from './self-presence.svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import * as Popover from '$lib/components/ui/popover'
  import UserAvatar from '$lib/components/user-avatar.svelte'
  import { m } from '$lib/paraglide/messages.js'
  import { presenceLabel } from './presence'
  import PresenceDot from './presence-dot.svelte'
  import PresenceSelf from './presence-self.svelte'

  /**
   * Me at the foot of the main nav (Contribute e4ef6be1): my picture with its
   * status dot, my name and my status in words — on every page, where people
   * look for it, so Do not disturb is not forgotten. Clicking opens my status
   * card (the same one as in Messages) with the Do not disturb switch and
   * Share where I am (plan/phase-multiplayer-presence.md).
   */
  let {
    self,
    name,
    email,
    image,
    compact = false,
  }: {
    self: SelfPresence
    name: string
    email: string | null
    image: string | null
    /** The collapsed sidebar rail (wish 89aa9432): the avatar and its dot only; the words stay for screen readers. */
    compact?: boolean
  } = $props()

  const view = $derived(self.view)
  const label = $derived(
    view ? presenceLabel(view, new Date()) : self.error ? m.presence_status_unavailable() : m.presence_checking(),
  )
</script>

<Popover.Root>
  <Popover.Trigger
    class="flex min-w-0 cursor-pointer items-center gap-2.5 text-left {compact
      ? 'shrink-0 rounded-full'
      : 'flex-1 rounded-md'} outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
    aria-label={m.presence_change_status({ label })}
    data-testid="shell-presence-trigger"
  >
    <span class="relative shrink-0">
      <UserAvatar {name} {image} size="sm" round testid="shell-presence-avatar" />
      {#if view}
        <PresenceDot
          presence={view}
          now={new Date()}
          size={10}
          class="absolute -right-0.5 -bottom-0.5"
          testid="shell-presence-dot"
        />
      {/if}
    </span>
    <span class={compact ? 'sr-only' : 'min-w-0 flex-1'}>
      <span class="block truncate text-[13px] font-medium" data-testid="shell-user">{name}</span>
      <span
        class="block truncate text-xs {self.error && !view
          ? 'text-destructive'
          : 'text-muted-foreground'}"
        data-testid="shell-presence-label">{label}</span
      >
    </span>
  </Popover.Trigger>
  <Popover.Content
    align="start"
    side={compact ? 'right' : 'top'}
    sideOffset={8}
    class="w-64 gap-0 overflow-hidden p-0"
  >
    {#if email}
      <p
        class="truncate px-3 pt-2.5 text-xs text-muted-foreground"
        data-testid="shell-presence-email"
      >
        {email}
      </p>
    {/if}
    {#if view}
      <PresenceSelf
        {name}
        {image}
        presence={view}
        now={new Date()}
        saving={self.saving}
        error={self.error}
        ontoggle={(on) => void self.setDoNotDisturb(on)}
        switchId="shell-presence-dnd"
        share={self.shareWhere}
        onshare={(on) => void self.setShareWhere(on)}
      />
    {:else}
      {#if self.error}
        <ErrorNotice
          class="px-3 py-2.5 text-xs"
          error={self.error.error}
          agent={self.error.agent}
          attempted="Loading my status (presence)"
        />
      {:else}
        <p class="px-3 py-2.5 text-xs text-muted-foreground">{m.presence_checking()}</p>
      {/if}
    {/if}
  </Popover.Content>
</Popover.Root>

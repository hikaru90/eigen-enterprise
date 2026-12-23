<script lang="ts">
  import ChevronDown from '@lucide/svelte/icons/chevron-down'
  import type { Capabilities } from '$lib/access/capabilities'
  import { Button } from '$lib/components/ui/button'
  import * as Popover from '$lib/components/ui/popover'
  import { m } from '$lib/paraglide/messages.js'
  import type { SettingsSection } from '$lib/shell/settings-nav'
  import SettingsSidebar, { SETTINGS_ICONS } from './settings-sidebar.svelte'

  /**
   * The settings sidebar folded into a drop-down for a narrow pane (owner, 2026-12-23: on a phone
   * the wrapped links filled the screen before the section began). The button names the open
   * section; the drop-down holds the same sidebar, search included, and closes on a pick.
   */
  let {
    capabilities,
    hosted = false,
    current,
  }: {
    capabilities: Capabilities
    hosted?: boolean
    current: SettingsSection
  } = $props()

  let open = $state(false)
  let content = $state<HTMLElement | null>(null)
  const Icon = $derived(SETTINGS_ICONS[current.id])
</script>

<Popover.Root bind:open>
  <Popover.Trigger>
    {#snippet child({ props })}
      <Button
        {...props}
        variant="outline"
        class="w-full min-w-0 justify-start"
        aria-label="{m.settings_sections()}: {current.name}"
        data-testid="settings-menu"
      >
        <Icon aria-hidden="true" strokeWidth={1.75} />
        <span class="min-w-0 truncate">{current.name}</span>
        <ChevronDown class="ml-auto text-muted-foreground" aria-hidden="true" />
      </Button>
    {/snippet}
  </Popover.Trigger>
  <!-- A long list over the profile picture: more fill than the plain glass, so every row stays readable.
       Focus goes to the panel, not the search field: a phone's keyboard would cover the list. -->
  <Popover.Content
    bind:ref={content}
    align="start"
    class="bg-popover/85 max-h-(--bits-popover-content-available-height) w-(--bits-popover-anchor-width) max-w-none overflow-y-auto overscroll-contain"
    onOpenAutoFocus={(e) => {
      e.preventDefault()
      content?.focus()
    }}
    data-testid="settings-menu-content"
  >
    <SettingsSidebar {capabilities} {hosted} current={current.id} onpick={() => (open = false)} />
  </Popover.Content>
</Popover.Root>

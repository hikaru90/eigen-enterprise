<script lang="ts">
  import ChevronDown from '@lucide/svelte/icons/chevron-down'
  import { Button } from '$lib/components/ui/button'
  import * as Popover from '$lib/components/ui/popover'
  import SectionSidebar, { type SectionGroup } from './section-sidebar.svelte'

  /**
   * The second sidebar folded into a drop-down for a narrow pane (owner, 2026-12-23: on a phone the wrapped links
   * filled the screen before the section began). The button names the open section; the drop-down holds the same
   * sidebar, search included, and closes on a pick.
   */
  let {
    groups,
    current,
    label,
    searchPlaceholder,
    testId,
  }: {
    groups: readonly SectionGroup[]
    current: string | null
    label: string
    searchPlaceholder: string
    testId: string
  } = $props()

  let open = $state(false)
  let content = $state<HTMLElement | null>(null)
  const section = $derived(groups.flatMap((g) => g.items).find((s) => s.id === current) ?? null)
</script>

<Popover.Root bind:open>
  <Popover.Trigger>
    {#snippet child({ props })}
      <Button
        {...props}
        variant="outline"
        class="w-full min-w-0 justify-start"
        aria-label={section ? `${label}: ${section.label}` : label}
        data-testid="{testId}-menu"
      >
        {#if section}
          {@const Icon = section.icon}
          <Icon aria-hidden="true" strokeWidth={1.75} />
        {/if}
        <span class="min-w-0 truncate">{section?.label ?? label}</span>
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
    data-testid="{testId}-menu-content"
  >
    <SectionSidebar {groups} {current} {label} {searchPlaceholder} {testId} onpick={() => (open = false)} />
  </Popover.Content>
</Popover.Root>

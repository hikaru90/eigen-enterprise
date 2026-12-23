<script lang="ts">
  import ShieldCheck from '@lucide/svelte/icons/shield-check'
  import { APPROVAL_MODE_OPTIONS, type ApprovalMode } from '$lib/chat/approvals-client'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import * as Select from '$lib/components/ui/select'
  import { m } from '$lib/paraglide/messages.js'

  type Props = {
    /** The stored mode, or null when it could not be loaded. */
    mode: ApprovalMode | null
    /** Persists the mode (PUT /api/approvals/mode); rejects on failure. */
    save: (mode: ApprovalMode) => Promise<ApprovalMode>
  }

  let { mode, save }: Props = $props()

  // Seeded once from the prop; changes only after a confirmed save.
  // svelte-ignore state_referenced_locally
  let current = $state<ApprovalMode | null>(mode)
  let saving = $state(false)
  let error = $state<string | null>(null)

  const shown = $derived(APPROVAL_MODE_OPTIONS.find((o) => o.value === current))

  // shadcn Select whose options name themselves (owner 2026-12-20: no "Approvals" text, just
  // "Manual approval" / "Automatic approval"). It sits in the chat composer's one control row: the width of
  // the container (the panel) decides between the full label, the short one and the shield alone.
  async function handleChange(next: string) {
    const previous = current
    const wanted = next as ApprovalMode
    current = wanted
    saving = true
    error = null
    try {
      current = await save(wanted)
    } catch (err) {
      console.error('[nucleus] approval mode update failed', err)
      // No silent change: the selection goes back to the stored mode.
      current = previous
      error = m.ui_approval_mode_save_failed()
    } finally {
      saving = false
    }
  }
</script>

<!-- No box of its own: the control sits in the caller's (wrapping) row, a problem takes a full line under it. -->
<div class="contents">
  {#if current}
    <Select.Root type="single" value={current} onValueChange={(v) => void handleChange(v)} disabled={saving}>
      <!-- A select-only combobox (as the native select it replaced): bits-ui's trigger is a plain
           button, and a button's aria-label hides its text, so the current mode would go unheard.
           As a combobox, "Approvals" is its name and the shown mode its value. -->
      <Select.Trigger
        role="combobox"
        aria-label={m.ui_approval_mode_label()}
        title={shown?.label}
        data-testid="approval-mode"
        class="surface-light! min-w-0 text-xs font-medium"
      >
        <span class="flex min-w-0 items-center gap-1.5">
          <ShieldCheck class="size-4" strokeWidth={1.75} aria-hidden="true" />
          <span class="hidden truncate @[29rem]:inline">{shown?.label}</span>
          <span class="hidden truncate @[21rem]:inline @[29rem]:hidden">{shown?.short}</span>
          <span class="sr-only @[21rem]:hidden">{shown?.label}</span>
        </span>
      </Select.Trigger>
      <Select.Content side="top" align="start">
        {#each APPROVAL_MODE_OPTIONS as option (option.value)}
          <Select.Item value={option.value} label={option.label}>{option.label}</Select.Item>
        {/each}
      </Select.Content>
    </Select.Root>
  {:else}
    <ErrorNotice
      class="order-last basis-full text-xs"
      error={m.ui_approval_mode_load_failed()}
      attempted="Loading the chat approval mode (GET /api/approvals/mode)"
    />
  {/if}
  {#if error}
    <ErrorNotice
      class="order-last basis-full text-xs"
      {error}
      attempted="Changing the chat approval mode (PUT /api/approvals/mode)"
    />
  {/if}
</div>

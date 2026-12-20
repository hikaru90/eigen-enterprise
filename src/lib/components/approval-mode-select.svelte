<script lang="ts">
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

  const labelOf = (value: ApprovalMode) => APPROVAL_MODE_OPTIONS.find((o) => o.value === value)?.label ?? value

  // shadcn Select whose options name themselves (owner 2026-12-20: no "Approvals" text, just
  // "Manual approval" / "Automatic approval"), so it sits on one line with "Read replies aloud".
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

<div class="flex min-w-0 flex-row flex-wrap items-center gap-x-2 gap-y-1 text-xs">
  {#if current}
    <Select.Root type="single" value={current} onValueChange={(v) => void handleChange(v)} disabled={saving}>
      <!-- A select-only combobox (as the native <select> it replaced): bits-ui's trigger is a plain
           button, and a button's aria-label hides its text, so the current mode would go unheard.
           As a combobox, "Approvals" is its name and the shown mode its value. -->
      <Select.Trigger
        size="sm"
        role="combobox"
        aria-label={m.ui_approval_mode_label()}
        data-testid="approval-mode"
        class="surface-light h-7 gap-1 rounded-full border-0 bg-[#f4f4f4] pr-2 pl-3 text-xs font-medium dark:bg-[#2f3b47]"
      >
        {labelOf(current)}
      </Select.Trigger>
      <Select.Content side="top" align="end">
        {#each APPROVAL_MODE_OPTIONS as option (option.value)}
          <Select.Item value={option.value} label={option.label}>{option.label}</Select.Item>
        {/each}
      </Select.Content>
    </Select.Root>
  {:else}
    <ErrorNotice
      class="text-xs"
      error={m.ui_approval_mode_load_failed()}
      attempted="Loading the chat approval mode (GET /api/approvals/mode)"
    />
  {/if}
  {#if error}
    <ErrorNotice
      class="text-xs"
      {error}
      attempted="Changing the chat approval mode (PUT /api/approvals/mode)"
    />
  {/if}
</div>

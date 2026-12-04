<script lang="ts">
  import type { ApprovalDecision } from '$lib/chat/approvals-client'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { m } from '$lib/paraglide/messages.js'

  type Props = {
    /** The gated action in plain words. */
    action: string
    tool: string
    status: 'pending' | 'approved' | 'denied' | 'unavailable'
    /** Owner/admin, a request id, and still pending. */
    canDecide: boolean
    /** A decision is being sent: lock the buttons. */
    deciding: boolean
    /** Fixed, human failure text (never server text). */
    error: string | null
    ondecide: (decision: ApprovalDecision) => void
  }

  let { action, tool, status, canDecide, deciding, error, ondecide }: Props = $props()

  const decidedLabel: Record<'approved' | 'denied' | 'unavailable', () => string> = {
    approved: () => m.ui_approval_approved(),
    denied: () => m.ui_approval_denied(),
    unavailable: () => m.ui_approval_unavailable(),
  }
</script>

<div
  class="my-2 rounded-2xl border-2 border-foreground bg-card px-4 py-3 text-card-foreground"
  data-testid="approval-card"
>
  <p class="text-xs font-medium tracking-[0.2em] text-muted-foreground uppercase">
    {m.ui_approval_needs_you()}
  </p>
  <p class="mt-1 text-sm font-medium wrap-break-word">{action}</p>
  <p class="text-xs text-muted-foreground wrap-break-word">{m.ui_approval_not_run_yet({ tool })}</p>

  {#if status === 'pending'}
    {#if canDecide}
      <div class="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          class="rounded-full bg-primary px-4 py-1.5 text-sm text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          disabled={deciding}
          onclick={() => ondecide('approved')}
        >
          {m.ui_approval_approve()}
        </button>
        <button
          type="button"
          class="rounded-full border-2 border-primary bg-background px-4 py-1 text-sm text-primary hover:bg-primary/5 disabled:opacity-50"
          disabled={deciding}
          onclick={() => ondecide('denied')}
        >
          {m.ui_approval_deny()}
        </button>
      </div>
    {:else}
      <p class="mt-2 text-xs text-muted-foreground">{m.ui_approval_waiting()}</p>
    {/if}
  {:else}
    <p class="mt-2 text-xs font-medium" data-testid="approval-card-decision">
      {decidedLabel[status]()}
    </p>
  {/if}

  {#if error}
    <ErrorNotice
      class="mt-2 text-xs"
      {error}
      attempted={`Deciding the approval for the tool ${tool} in the chat`}
    />
  {/if}
</div>

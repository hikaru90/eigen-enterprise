<script lang="ts">
  import CheckIcon from '@lucide/svelte/icons/check'
  import ChevronRight from '@lucide/svelte/icons/chevron-right'
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw'
  import XIcon from '@lucide/svelte/icons/x'
  import { m } from '$lib/paraglide/messages.js'
  import { toolStepLabel, type ToolStepStatus } from '$lib/tool-steps/summary'

  /**
   * One tool the assistant ran, as a node of the chat's step tree: a connector from the
   * group's rail into a status mark (spinning ring, green check, red cross, grey retry), the tool in
   * words, what it was given on a nested line and what came back on the line below.
   * Opened, the step shows the tool's own name and the full input and result
   * (secret-free summaries, $lib/tool-steps/summary).
   */
  type Props = {
    tool: string
    /** null: a step stored before steps recorded how they ended. */
    status: ToolStepStatus | null
    inputSummary?: string | null
    resultSummary?: string | null
    /** The last step of the group: the rail stops at its connector. */
    last?: boolean
    testid?: string
  }

  let {
    tool,
    status,
    inputSummary = null,
    resultSummary = null,
    last = false,
    testid = 'tool-preview',
  }: Props = $props()

  let open = $state(false)

  const label = $derived(toolStepLabel(tool))
  const stateText: Record<ToolStepStatus, () => string> = {
    running: () => m.chat_step_running(),
    done: () => m.chat_step_done(),
    failed: () => m.chat_step_failed(),
    retried: () => m.chat_step_retried(),
    stopped: () => m.chat_step_stopped_long(),
  }
  /** The connector and nested lines take the step's state colour. */
  const tone = $derived(
    status === 'running'
      ? 'border-accent-wish'
      : status === 'done'
        ? 'border-success'
        : status === 'failed'
          ? 'border-destructive'
          : 'border-border',
  )
  const outcome = $derived(
    status === 'done' || status === 'failed'
      ? (resultSummary ?? (status === 'failed' ? m.chat_step_failed() : m.chat_step_nothing()))
      : status === 'retried'
        ? (resultSummary ?? m.chat_step_retried())
        : status === 'stopped'
          ? m.chat_step_stopped_long()
          : null,
  )
</script>

<div
  class="group/step relative min-w-0 pl-5"
  data-testid={testid}
  data-status={status ?? 'unknown'}
  data-open={open}
>
  {#if !last}
    <span class="absolute top-0 bottom-0 left-0 w-px bg-border" aria-hidden="true"></span>
  {/if}
  <span
    class={[
      'absolute top-0 left-0 h-3.5 w-4 rounded-bl-lg border-b-[1.5px] border-l-[1.5px]',
      tone,
    ]}
    aria-hidden="true"
  ></span>

  <button
    type="button"
    class="flex min-h-7 w-full min-w-0 cursor-pointer items-center gap-2 rounded-md pr-1 text-left text-[13px] select-none"
    aria-expanded={open}
    onclick={() => (open = !open)}
  >
    <span class="grid size-4 shrink-0 place-items-center" aria-hidden="true">
      {#if status === 'running'}
        <span
          class="size-3.5 animate-spin rounded-full border-[1.5px] border-muted border-t-accent-wish"
        ></span>
      {:else if status === 'done'}
        <span class="grid size-4 place-items-center rounded-full bg-success text-background">
          <CheckIcon class="size-2.5" strokeWidth={3.5} />
        </span>
      {:else if status === 'failed'}
        <span class="grid size-4 place-items-center rounded-full bg-destructive text-background">
          <XIcon class="size-2.5" strokeWidth={3.5} />
        </span>
      {:else if status === 'retried'}
        <span class="grid size-4 place-items-center rounded-full bg-muted text-muted-foreground">
          <RotateCcw class="size-2.5" strokeWidth={3} />
        </span>
      {:else}
        <span class="size-3.5 rounded-full border-[1.5px] border-dashed border-muted-foreground/50"
        ></span>
      {/if}
    </span>
    <span class="flex min-w-0 flex-1 items-baseline gap-1.5">
      <span class="min-w-0 truncate font-medium text-foreground" data-testid="{testid}-title"
        >{label.title}</span
      >
      {#if label.area}
        <span class="shrink-0 text-muted-foreground">· {label.area}</span>
      {/if}
    </span>
    {#if status}
      <span class="sr-only" data-testid="{testid}-state">{stateText[status]()}</span>
    {/if}
    <ChevronRight
      class="size-3.5 shrink-0 text-muted-foreground opacity-0 transition group-hover/step:opacity-100 group-data-[open=true]/step:rotate-90 group-data-[open=true]/step:opacity-100"
      aria-hidden="true"
    />
  </button>

  {#if inputSummary || status === 'running'}
    <div class="relative ml-2 pl-5" aria-hidden={!inputSummary}>
      <span
        class={[
          'absolute -top-1.5 left-0 h-[18px] w-3 rounded-bl-md border-b-[1.5px] border-l-[1.5px]',
          tone,
        ]}
        aria-hidden="true"
      ></span>
      {#if inputSummary}
        <p
          class="min-h-6 truncate py-0.5 text-[13px] leading-5 text-muted-foreground group-data-[open=true]/step:hidden"
          data-testid="{testid}-input-inline"
        >
          {inputSummary}
        </p>
      {/if}
    </div>
  {/if}

  {#if status === 'running'}
    <div class="flex min-h-6 items-center gap-2" aria-hidden="true">
      <span
        class="size-3.5 animate-spin rounded-full border-[1.5px] border-muted border-t-accent-wish"
      ></span>
      <span class="h-2 w-28 animate-pulse rounded-full bg-muted"></span>
    </div>
  {:else if outcome}
    <p
      class={[
        'flex min-h-6 min-w-0 items-center gap-2 text-[13px] leading-5 group-data-[open=true]/step:hidden',
        status === 'done'
          ? 'text-success'
          : status === 'failed'
            ? 'text-destructive'
            : 'text-muted-foreground',
      ]}
    >
      <span
        class={[
          'grid size-4 shrink-0 place-items-center rounded-full',
          status === 'done'
            ? 'bg-success/15'
            : status === 'failed'
              ? 'bg-destructive/15'
              : 'bg-muted',
        ]}
        aria-hidden="true"
      >
        {#if status === 'failed'}
          <XIcon class="size-2.5" strokeWidth={3} />
        {:else if status === 'retried'}
          <RotateCcw class="size-2.5" strokeWidth={3} />
        {:else}
          <CheckIcon class="size-2.5" strokeWidth={3} />
        {/if}
      </span>
      <span class="min-w-0 truncate">{outcome}</span>
    </p>
  {/if}

  {#if open}
    <dl
      class="my-1 grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-lg bg-muted/50 px-3 py-2 text-[13px]"
      data-testid="{testid}-details"
    >
      <dt class="text-muted-foreground">{m.chat_step_tool()}</dt>
      <dd class="min-w-0 font-mono break-all text-foreground">{tool}</dd>
      <dt class="text-muted-foreground">{m.chat_step_input()}</dt>
      <dd class="min-w-0 wrap-break-word text-foreground">{inputSummary ?? m.chat_step_none()}</dd>
      <dt class="text-muted-foreground">{m.chat_step_result()}</dt>
      <dd
        class={[
          'min-w-0 wrap-break-word',
          status === 'failed' ? 'text-destructive' : 'text-foreground',
        ]}
        data-testid="{testid}-result"
      >
        {#if status === 'running'}
          {m.chat_step_still_running()}
        {:else if resultSummary}
          {resultSummary}
        {:else if status === 'stopped'}
          {m.chat_step_reply_ended()}
        {:else if status === null}
          {m.chat_step_not_recorded()}
        {:else}
          {m.chat_step_nothing()}
        {/if}
      </dd>
    </dl>
  {/if}
</div>

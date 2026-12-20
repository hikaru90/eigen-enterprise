<script lang="ts">
  import type { NucleusChatEntry } from './nucleus-chat'
  import ChevronRight from '@lucide/svelte/icons/chevron-right'
  import LoaderCircle from '@lucide/svelte/icons/loader-circle'
  import Wrench from '@lucide/svelte/icons/wrench'
  import AssistantToolStep from './assistant-tool-step.svelte'
  import { m } from '$lib/paraglide/messages.js'
  import { toolStepLabel } from '$lib/tool-steps/summary'
  import { toolGroupSummary } from './transcript-groups'

  /**
   * A run of tool steps the assistant took, folded into one quiet line
   * (wish 9a507e8b): "Used 3 tools" (or the tool running now); opened, each
   * step as before with its input and result.
   */
  let { steps }: { steps: Extract<NucleusChatEntry, { role: 'tool_preview' }>[] } = $props()

  const summary = $derived(toolGroupSummary(steps))
  const line = $derived(
    summary.running
      ? m.assistant_tools_using({ tool: toolStepLabel(summary.last).title })
      : summary.count === 1
        ? m.assistant_tools_used_one()
        : m.assistant_tools_used({ count: summary.count }),
  )
</script>

<details class="group/tools my-0.5 min-w-0" data-testid="assistant-tool-group">
  <summary
    class="inline-flex max-w-full cursor-pointer list-none items-center gap-1.5 rounded-full px-1.5 py-0.5 text-xs text-muted-foreground select-none hover:text-foreground [&::-webkit-details-marker]:hidden"
    data-testid="assistant-tool-group-summary"
  >
    {#if summary.running}
      <LoaderCircle class="size-3 shrink-0 animate-spin" strokeWidth={2} aria-hidden="true" />
    {:else}
      <Wrench class="size-3 shrink-0" strokeWidth={2} aria-hidden="true" />
    {/if}
    <span class="min-w-0 truncate">{line}</span>
    {#if summary.failed > 0}
      <span class="shrink-0 text-destructive"
        >· {m.assistant_tools_failed({ count: summary.failed })}</span
      >
    {/if}
    <ChevronRight
      class="size-3 shrink-0 transition-transform group-open/tools:rotate-90"
      strokeWidth={2}
      aria-hidden="true"
    />
  </summary>
  <div class="ml-3 flex min-w-0 flex-col pt-0.5 pb-1" data-testid="assistant-tool-tree">
    {#each steps as step, i (step.key)}
      <AssistantToolStep
        tool={step.tool}
        status={step.status}
        inputSummary={step.inputSummary}
        resultSummary={step.resultSummary}
        last={i === steps.length - 1}
      />
    {/each}
  </div>
</details>

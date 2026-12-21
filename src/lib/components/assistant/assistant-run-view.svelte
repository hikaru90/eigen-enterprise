<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import ChevronLeft from '@lucide/svelte/icons/chevron-left'
  import { onMount } from 'svelte'
  import { resolve } from '$app/paths'
  import type { RunSummary } from '$lib/agent-runs/feed'
  import { RunFeedStream } from '$lib/agent-runs/run-feed-stream.svelte'
  import AgentRunFeed from '$lib/components/agent-run-feed.svelte'
  import { Button } from '$lib/components/ui/button'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * A conversation from History that is no chat of the viewer's own (someone else's chat, a
   * background task), shown inside the panel (wish a517fcd9): the page beside the panel stays
   * where it is. Read-only, the same live feed as its run page, which stays one link away.
   */
  let { run, onback }: { run: RunSummary; onback: () => void } = $props()

  const stream = new RunFeedStream()
  const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  const when = (iso: string) => dateFormat.format(new Date(iso))

  onMount(() => {
    stream.open(run.id)
    return () => stream.close()
  })
</script>

<div class="flex min-h-0 flex-1 flex-col" data-testid="assistant-history-run" data-run-id={run.id}>
  <div class="flex shrink-0 items-center justify-between gap-2 px-2 pt-2">
    <Button
      variant="ghost"
      class="min-w-0 text-foreground/70"
      data-testid="assistant-history-back"
      onclick={onback}
    >
      <ChevronLeft class="size-4 shrink-0" aria-hidden="true" strokeWidth={1.75} />
      <span class="truncate">{m.chat_history_back()}</span>
    </Button>
    <a
      href={resolve('/(nucleus)/assistant/[id]', { id: String(run.id) })}
      class="shrink-0 pr-2 text-xs font-medium text-foreground/70 hover:text-foreground hover:underline"
      data-testid="assistant-history-run-page">{m.chat_activity_open_page()}</a
    >
  </div>
  <div class="min-h-0 flex-1 overflow-y-auto px-4 pt-2 pb-4">
    <Heading level={3} class="wrap-break-word" data-testid="assistant-history-run-title">
      {run.title}
    </Heading>
    <p class="mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
      <span>{m.chat_started({ when: when(run.createdAt) })}</span>
      <span>{m.chat_last_activity({ when: when(run.updatedAt) })}</span>
    </p>
    <div class="mt-4">
      <AgentRunFeed feed={stream.feed} connection={stream.connection} />
    </div>
  </div>
</div>

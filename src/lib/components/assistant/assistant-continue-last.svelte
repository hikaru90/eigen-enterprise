<script lang="ts">
  import type { AssistantController } from './assistant-controller.svelte'
  import ChevronRight from '@lucide/svelte/icons/chevron-right'
  import { onMount } from 'svelte'
  import type { RunSummary } from '$lib/agent-runs/feed'
  import * as Item from '$lib/components/ui/item'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * Above the field of a new chat (owner 2026-12-23): the person's last conversation, one tap
   * away, since asking the brain always starts a new one. The rest are in History. Its room is
   * kept while it loads, so nothing moves.
   */
  let { assistant }: { assistant: AssistantController } = $props()

  let last = $state<RunSummary | null>(null)
  let failed = $state(false)

  const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

  onMount(() => {
    void load()
  })

  async function load(): Promise<void> {
    try {
      const res = await assistant.fetch('/api/agent/runs', { headers: { accept: 'application/json' } })
      if (!res.ok) throw new Error(`runs load failed: HTTP ${res.status}`)
      const { runs } = (await res.json()) as { runs: RunSummary[] }
      // Newest activity first; my own chats only (the same ones History opens as a chat).
      last = runs.find((run) => run.renamable && run.chat) ?? null
    } catch (err) {
      console.error('[assistant] last conversation load failed', err)
      failed = true
    }
  }
</script>

<div class="flex h-20 shrink-0 flex-col justify-end px-3" data-testid="assistant-continue-last">
  {#if failed}
    <p class="px-1 type-small text-muted-foreground" role="status">{m.chat_history_load_failed()}</p>
  {:else if last}
    {@const run = last}
    <Item.Root variant="outline" size="xs" class="w-full cursor-pointer flex-nowrap text-left">
      {#snippet child({ props })}
        <button
          type="button"
          {...props}
          onclick={() => assistant.openConversation(run.id)}
          data-testid="assistant-continue-last-open"
        >
          <span class="flex min-w-0 flex-1 flex-col">
            <span class="truncate font-medium">{run.title}</span>
            <span class="truncate type-small text-muted-foreground">
              {m.chat_continue_last()} · <time datetime={run.updatedAt}
                >{dateFormat.format(new Date(run.updatedAt))}</time
              >
            </span>
          </span>
          <ChevronRight class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      {/snippet}
    </Item.Root>
  {/if}
</div>

<script lang="ts">
  import * as Item from '$lib/components/ui/item'
  import type { TemporalEventListItem } from '../api/temporal-events/+server'
  import Bot from '@lucide/svelte/icons/bot'
  import LoaderCircleIcon from '@lucide/svelte/icons/loader-circle'
  import XIcon from '@lucide/svelte/icons/x'
  import { onMount } from 'svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import MemorySurfaceDrawer from '$lib/components/memory-surface-drawer.svelte'
  import { Button } from '$lib/components/ui/button'
  import * as Drawer from '$lib/components/ui/drawer'
  import type { ShownError } from '$lib/errors/agent-report'
  import { requestErrorOf, shownOf } from '$lib/memory/request-error'
  import { m } from '$lib/paraglide/messages.js'

  type ConnectedAgentListItem = {
    id: string
    name: string
    enabled: boolean
  }

  type AssignAgentResponse = {
    assignmentId: string
    agentId: string
    agentName: string
    thoughtId: string
    status: string
  }

  type Props = {
    open: boolean
    item: TemporalEventListItem | null
    /** When true, stacks above another open MemorySurfaceDrawer. */
    nested?: boolean
    onClose: () => void
    onAssigned: (payload: AssignAgentResponse) => void
  }

  let { open = $bindable(false), item, nested = false, onClose, onAssigned }: Props = $props()

  let agents = $state<ConnectedAgentListItem[]>([])
  let loading = $state(false)
  let busy = $state(false)
  let error = $state<ShownError | null>(null)

  async function loadAgents() {
    loading = true
    error = null
    try {
      const res = await fetch('/api/agents')
      if (!res.ok) throw await requestErrorOf(res)
      const body = (await res.json()) as { agents: ConnectedAgentListItem[] }
      agents = body.agents.filter((a) => a.enabled)
    } catch (err) {
      error = shownOf(err)
      agents = []
    } finally {
      loading = false
    }
  }

  onMount(() => {
    if (open) void loadAgents()
  })

  async function assignToAgent(agentId: string) {
    if (!item || busy) return
    busy = true
    error = null
    try {
      const res = await fetch(`/api/agents/${agentId}/assign`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ thoughtId: item.thoughtId }),
      })
      if (!res.ok) throw await requestErrorOf(res)
      const body = (await res.json()) as AssignAgentResponse
      onAssigned(body)
      open = false
      onClose()
    } catch (err) {
      error = shownOf(err)
    } finally {
      busy = false
    }
  }

  function onDrawerOpenChange(next: boolean) {
    open = next
    if (next) {
      void loadAgents()
    } else {
      onClose()
    }
  }
</script>

<MemorySurfaceDrawer bind:open {nested} narrow onOpenChange={onDrawerOpenChange}>
  <div class="flex min-h-0 flex-1 flex-col overflow-hidden" data-vaul-no-drag>
    <Drawer.Header class="shrink-0 space-y-1 border-b border-border px-4 pb-3 pt-4 text-left">
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0 flex-1">
          <Drawer.Title class="flex items-center gap-2">
            <Bot
              class="text-muted-foreground size-4 shrink-0"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            {m.graph_timeline_assign_agent()}
          </Drawer.Title>
          {#if item}
            <Drawer.Description class="text-muted-foreground line-clamp-2 text-xs">
              {item.semanticSummary}
            </Drawer.Description>
          {/if}
        </div>
        <Drawer.Close
          class="text-muted-foreground hover:text-foreground shrink-0 rounded-md p-1.5 transition-colors"
          aria-label={m.graph_close()}
        >
          <XIcon class="size-4" aria-hidden="true" />
        </Drawer.Close>
      </div>
    </Drawer.Header>

    <div class="min-h-32 flex-1 overflow-y-auto px-4 py-3">
      {#if loading}
        <div class="flex items-center justify-center gap-2 py-8">
          <LoaderCircleIcon class="size-4 animate-spin text-muted-foreground" />
          <span class="text-muted-foreground text-xs"
            >{m.graph_timeline_assign_agent_loading()}</span
          >
        </div>
      {:else if agents.length === 0}
        <p class="text-muted-foreground py-6 text-center text-xs">
          {m.graph_timeline_assign_agent_empty()}
        </p>
      {:else}
        <ul class="space-y-1">
          {#each agents as agent (agent.id)}
            <li>
              <Item.Root>
                {#snippet child({ props })}
                  <button type="button" disabled={busy} onclick={() => void assignToAgent(agent.id)} {...props}>
                    <Item.Media class="text-muted-foreground"><Bot strokeWidth={1.75} /></Item.Media>
                    <Item.Content class="min-w-0"><Item.Title class="block w-full truncate">{agent.name}</Item.Title></Item.Content>
                  </button>
                {/snippet}
              </Item.Root>
            </li>
          {/each}
        </ul>
      {/if}
      {#if error}
        <ErrorNotice
          class="pt-2 text-xs"
          error={error.error}
          agent={error.agent}
          attempted="Assigning a task to an agent from the timeline"
        />
      {/if}
    </div>

    <div class="border-border shrink-0 border-t px-4 py-3 pb-8">
      <Button
        type="button"
        variant="outline"
        class="w-full"
        onclick={() => onDrawerOpenChange(false)}
      >
        {m.graph_dialog_cancel()}
      </Button>
    </div>
  </div>
</MemorySurfaceDrawer>

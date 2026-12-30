<script lang="ts">
  import type { AssistantController } from './assistant-controller.svelte'
  import ChevronRight from '@lucide/svelte/icons/chevron-right'
  import LoaderCircle from '@lucide/svelte/icons/loader-circle'
  import Pencil from '@lucide/svelte/icons/pencil'
  import { onDestroy, onMount } from 'svelte'
  import { resolve } from '$app/paths'
  import type { RunSummary } from '$lib/agent-runs/feed'
  import { Button } from '$lib/components/ui/button'
  import * as Item from '$lib/components/ui/item'
  import { SearchField } from '$lib/components/ui/search-field'
  import { m } from '$lib/paraglide/messages.js'
  import AssistantRunView from './assistant-run-view.svelte'
  import RunTitleEditor from './run-title-editor.svelte'

  /**
   * The History tab: every conversation the assistant had (the durable runs,
   * GET /api/agent/runs), newest activity first. Every one opens in the panel,
   * the page beside it stays where it is (wish a517fcd9): one of the viewer's
   * own chats opens back as the chat itself, ready to continue (wish
   * b1790492); anyone else's conversation or a background task opens its
   * read-only run view here, with a way back to the list. The field above the
   * list searches what was said in everyone's chats
   * (assistant.conversation_search); a hit opens its chat, a colleague's to read.
   */
  let { assistant }: { assistant: AssistantController } = $props()

  let runs = $state<RunSummary[] | null>(null)
  let failed = $state<string | null>(null)
  /** The run shown in the panel (not a chat of the viewer's own); null: the list. */
  let viewing = $state<RunSummary | null>(null)

  type Hit = { id: string; at: string; text: string; run_id: number | null; title: string | null; yours: boolean; person: string | null }
  type Found = { total: number; hits: Hit[]; next_offset: number | null }

  const SEARCH_AFTER_MS = 250
  let query = $state('')
  /** What the current words found; null: the list shows (no words). */
  let found = $state<Found | null>(null)
  let searching = $state(false)
  let searchFailed = $state(false)
  let timer: ReturnType<typeof setTimeout> | undefined
  /** Only the latest search may fill the list. */
  let latest = 0

  async function search(offset: number): Promise<void> {
    const mine = ++latest
    searching = true
    searchFailed = false
    try {
      const params = new URLSearchParams({ q: query.trim(), offset: String(offset) })
      const res = await assistant.fetch(`/api/assistant/conversation/search?${params}`, {
        headers: { accept: 'application/json' },
      })
      if (!res.ok) throw new Error(`chat search failed: HTTP ${res.status}`)
      const page = (await res.json()) as Found
      if (mine !== latest) return
      found = offset > 0 && found ? { ...page, hits: [...found.hits, ...page.hits] } : page
    } catch (err) {
      if (mine !== latest) return
      console.error('[assistant] chat search failed', err)
      searchFailed = true
    }
    searching = false
  }

  function typed(): void {
    clearTimeout(timer)
    latest += 1
    if (query.trim() === '') {
      found = null
      searching = false
      searchFailed = false
      return
    }
    searching = true
    timer = setTimeout(() => void search(0), SEARCH_AFTER_MS)
  }

  onDestroy(() => {
    clearTimeout(timer)
    latest += 1
  })

  function openHit(hit: Hit): void {
    if (hit.run_id === null) return
    const run = runs?.find((r) => r.id === hit.run_id)
    if (hit.yours) assistant.openConversation(hit.run_id)
    else if (run) viewing = run
  }

  function open(run: RunSummary): void {
    if (run.renamable && run.chat) assistant.openConversation(run.id)
    else viewing = run
  }

  const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  const when = (iso: string) => dateFormat.format(new Date(iso))

  async function load(): Promise<void> {
    failed = null
    try {
      const res = await assistant.fetch('/api/agent/runs', {
        headers: { accept: 'application/json' },
      })
      if (res.status === 403) {
        failed = m.chat_history_members_only()
        return
      }
      if (!res.ok) throw new Error(`runs load failed: HTTP ${res.status}`)
      runs = ((await res.json()) as { runs: RunSummary[] }).runs
    } catch (err) {
      console.error('[assistant] history load failed', err)
      failed = m.chat_history_load_failed()
    }
  }

  /** A rename keeps the list order (it is not activity); only the title changes. */
  function renamed(run: RunSummary): void {
    if (runs) runs = runs.map((r) => (r.id === run.id ? run : r))
  }

  onMount(() => {
    void load()
  })
</script>

{#if viewing}
  {#key viewing.id}
    <AssistantRunView run={viewing} onback={() => (viewing = null)} />
  {/key}
{:else}
  <div class="flex min-h-0 flex-1 flex-col" data-testid="assistant-history">
    <div class="flex shrink-0 items-center justify-between gap-2 px-4 pt-3 pb-2">
      <p class="text-xs text-muted-foreground">{m.chat_history_line()}</p>
      <a
        href={resolve('/assistant')}
        class="text-xs font-medium text-foreground/70 hover:text-foreground hover:underline"
        data-testid="assistant-history-all">{m.chat_activity_open_page()}</a
      >
    </div>
    <div class="shrink-0 px-4 pb-2">
      <SearchField
        bind:value={query}
        oninput={typed}
        maxlength={500}
        placeholder={m.chat_history_search()}
        aria-label={m.chat_history_search()}
        data-testid="assistant-history-search"
      />
    </div>
    <div class="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
      {#if query.trim() !== ''}
        {#if searchFailed}
          <div
            class="mx-2 flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-sm"
          >
            <span class="text-foreground/70">{m.chat_history_search_failed()}</span>
            <Button variant="outline" onclick={() => void search(0)}>{m.chat_try_again()}</Button>
          </div>
        {:else if found === null}
          <div class="flex justify-center py-6">
            <LoaderCircle class="size-4 animate-spin text-muted-foreground" aria-label={m.chat_loading()} />
          </div>
        {:else if found.hits.length === 0}
          {#if !searching}
            <p class="px-3 py-2 text-sm text-foreground/60">{m.chat_history_search_none()}</p>
          {/if}
        {:else}
          <ul class="flex flex-col gap-px" data-testid="assistant-history-hits">
            {#each found.hits as hit (hit.id)}
              <li class="flex min-w-0 items-center">
                <Item.Root size="xs" class="min-w-0 flex-1 cursor-pointer flex-nowrap text-left" data-testid="assistant-history-hit">
                  {#snippet child({ props })}
                    <button
                      type="button"
                      {...props}
                      disabled={hit.run_id === null || (!hit.yours && runs === null)}
                      onclick={() => openHit(hit)}
                    >
                      <span class="flex min-w-0 flex-1 flex-col">
                        <span class="line-clamp-2 break-words">{hit.text}</span>
                        <span class="truncate type-small text-muted-foreground">
                          <time datetime={hit.at}>{when(hit.at)}</time>
                          {#if !hit.yours && hit.person}· {hit.person}{/if}
                          {#if hit.title}· {hit.title}{/if}
                        </span>
                      </span>
                    </button>
                  {/snippet}
                </Item.Root>
              </li>
            {/each}
          </ul>
          {#if found.next_offset !== null}
            {@const next = found.next_offset}
            <div class="flex items-center justify-center pt-2">
              <Button variant="outline" disabled={searching} onclick={() => void search(next)}
                >{m.chat_history_search_more()}</Button
              >
            </div>
          {/if}
        {/if}
      {:else if failed}
        <div
          class="mx-2 flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-sm"
        >
          <span class="text-foreground/70">{failed}</span>
          <Button variant="outline" onclick={() => void load()}>{m.chat_try_again()}</Button>
        </div>
      {:else if runs === null}
        <div class="flex justify-center py-6">
          <LoaderCircle class="size-4 animate-spin text-muted-foreground" aria-label={m.chat_loading()} />
        </div>
      {:else if runs.length === 0}
        <div
          class="mx-2 flex flex-col items-start gap-2 rounded-md border border-border px-3 py-3 text-sm"
        >
          <p class="text-foreground/60">{m.chat_history_empty()}</p>
          <Button variant="outline" onclick={() => assistant.newConversation()}
            >{m.chat_history_start()}</Button
          >
        </div>
      {:else}
        <ul class="flex flex-col gap-px" data-testid="assistant-history-list">
          {#each runs as run (run.id)}
            <li class="group/run flex min-w-0 items-center gap-1">
              <RunTitleEditor
                runId={run.id}
                title={run.title}
                renamable={run.renamable}
                fetch={assistant.fetch}
                onrenamed={renamed}
                inputClass="my-1 ml-1"
              >
                {#snippet display(start)}
                  <Item.Root
                    size="xs"
                    class="group min-w-0 flex-1 cursor-pointer flex-nowrap text-left"
                    data-testid="assistant-history-item"
                    data-run-id={run.id}
                  >
                    {#snippet child({ props })}
                  <button type="button" {...props} onclick={() => open(run)}>
                    <span class="flex min-w-0 flex-1 flex-col">
                      <span class="truncate font-medium" data-testid="assistant-history-title"
                        >{run.title}</span
                      >
                      <span class="truncate type-small text-muted-foreground">
                        <time datetime={run.updatedAt}>{when(run.updatedAt)}</time>
                        {#if run.running}
                          <span class="text-foreground/70" data-testid="assistant-history-running"
                            >{m.chat_history_working()}</span
                          >
                        {/if}
                      </span>
                    </span>
                    <ChevronRight
                      class="size-4 shrink-0 text-muted-foreground group-hover:text-foreground"
                      aria-hidden="true"
                    />
                  </button>
                    {/snippet}
                  </Item.Root>
                  {#if run.renamable}
                    <Button
                      size="icon"
                      variant="ghost"
                      class="shrink-0 text-muted-foreground hover:text-foreground [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/run:opacity-100 [@media(hover:hover)]:focus-visible:opacity-100"
                      aria-label={m.chat_history_rename_label()}
                      title={m.chat_rename()}
                      data-testid="assistant-history-rename"
                      onclick={start}
                    >
                      <Pencil aria-hidden="true" />
                    </Button>
                  {/if}
                {/snippet}
              </RunTitleEditor>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  </div>
{/if}

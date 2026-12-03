<script lang="ts">
  import type { DriveFileOption } from './composer'
  import { onDestroy, onMount } from 'svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import type { ShownError } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'
  import FileKindIcon from './file-kind-icon.svelte'
  import { MessagesRequestError, shownFailure } from './view'

  async function defaultLoad(
    query: string,
    signal?: AbortSignal,
  ): Promise<DriveFileOption[]> {
    const q = query.trim()
    const path = q
      ? `/api/messages/drive-files?q=${encodeURIComponent(q)}`
      : '/api/messages/drive-files'
    const res = await fetch(path, { signal })
    const body = (await res.json().catch(() => ({}))) as {
      files?: DriveFileOption[]
    }
    if (!res.ok) throw new MessagesRequestError(body, `request failed (${res.status})`)
    return body.files ?? []
  }

  let {
    label = m.messages_file_link_picker(),
    onpick,
    onclose,
    load = defaultLoad,
  }: {
    label?: string
    onpick: (file: DriveFileOption) => void
    onclose?: () => void
    load?: (query: string, signal?: AbortSignal) => Promise<DriveFileOption[]>
  } = $props()

  const uid = $props.id()
  const listId = `${uid}-drive-files`

  let query = $state('')
  let folders = $state<DriveFileOption[]>([])
  let initialFiles = $state<DriveFileOption[] | null>(null)
  let loading = $state(true)
  let error = $state<ShownError | null>(null)
  let activeIndex = $state(0)
  let searchEl = $state<HTMLInputElement | null>(null)

  let debounceTimer: ReturnType<typeof setTimeout> | undefined
  let controller: AbortController | null = null
  let requestSeq = 0

  function isAbortError(err: unknown): boolean {
    return err instanceof DOMException && err.name === 'AbortError'
  }

  async function runLoad(q: string) {
    const seq = ++requestSeq
    controller?.abort()
    const nextController = new AbortController()
    controller = nextController
    loading = true
    error = null
    try {
      const list = await load(q, nextController.signal)
      if (seq !== requestSeq) return
      if (!q) initialFiles = list
      folders = list
      activeIndex = 0
    } catch (err) {
      if (seq !== requestSeq || isAbortError(err)) return
      error = shownFailure(err)
    } finally {
      if (seq === requestSeq) loading = false
    }
  }

  onMount(() => {
    searchEl?.focus()
    void runLoad('')
  })

  onDestroy(() => {
    clearTimeout(debounceTimer)
    controller?.abort()
  })

  function onSearchInput() {
    activeIndex = 0
    clearTimeout(debounceTimer)
    controller?.abort()
    const q = query.trim()
    if (!q && initialFiles !== null) {
      folders = initialFiles
      error = null
      loading = false
      return
    }
    loading = true
    debounceTimer = setTimeout(() => {
      void runLoad(q)
    }, 120)
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onclose?.()
      return
    }
    if (e.key === 'ArrowDown' && folders.length > 0) {
      e.preventDefault()
      activeIndex = (activeIndex + 1) % folders.length
      return
    }
    if (e.key === 'ArrowUp' && folders.length > 0) {
      e.preventDefault()
      activeIndex = (activeIndex - 1 + folders.length) % folders.length
      return
    }
    if (e.key === 'Enter' && !e.isComposing && folders.length > 0) {
      e.preventDefault()
      const picked = folders[Math.min(activeIndex, folders.length - 1)]
      if (picked) onpick(picked)
    }
  }
</script>

<div
  class="flex w-80 max-w-[calc(100vw-2rem)] flex-col rounded-lg border border-border bg-popover text-popover-foreground shadow-md"
  role="dialog"
  aria-label={label}
  tabindex="-1"
  data-testid="drive-file-picker"
  onkeydown={onKey}
>
  <div class="border-b border-border p-2">
    <input
      bind:this={searchEl}
      bind:value={query}
      type="search"
      role="searchbox"
      class="h-8 w-full rounded-md border border-border bg-background px-2.5 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
      placeholder={m.messages_file_link_search()}
      aria-label={m.messages_file_link_search()}
      aria-controls={listId}
      autocomplete="off"
      spellcheck="false"
      data-testid="drive-file-picker-search"
      oninput={onSearchInput}
    />
  </div>

  {#if error}
    <ErrorNotice
      class="items-center px-3 py-5 text-center text-xs"
      error={error.error}
      agent={error.agent}
      attempted="Loading Drive files"
    />
  {:else if loading && folders.length === 0}
    <p class="px-3 py-5 text-center text-sm text-muted-foreground" role="status">
      {m.messages_file_link_loading()}
    </p>
  {:else if folders.length === 0}
    <p class="px-3 py-5 text-center text-sm text-muted-foreground">
      {query.trim() ? m.messages_file_link_no_match({ query: query.trim() }) : m.messages_file_link_none()}
    </p>
  {:else}
    <ul
      id={listId}
      role="listbox"
      aria-label={m.messages_file_link_list()}
      class="max-h-64 overflow-y-auto overscroll-contain p-1"
    >
      {#each folders as f, i (f.id)}
        <li role="presentation">
          <button
            type="button"
            role="option"
            aria-selected={i === activeIndex}
            class={[
              'flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring',
              i === activeIndex
                ? 'bg-foreground/[0.08] text-foreground'
                : 'hover:bg-foreground/[0.04]',
            ]}
            data-testid="drive-file-option"
            data-id={f.id}
            onmousemove={() => (activeIndex = i)}
            onclick={() => onpick(f)}
          >
            <FileKindIcon mime={f.mime} class="size-4 shrink-0 text-primary" />
            <span class="min-w-0 flex-1">
              <span class="block truncate font-medium">{f.name}</span>
              <span class="block truncate text-xs text-muted-foreground">{f.pathLabel}</span>
            </span>
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</div>

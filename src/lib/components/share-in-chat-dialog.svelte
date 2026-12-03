<script lang="ts" module>
  import type { ShownError } from '$lib/errors/agent-report'

  export type ShareChatOption = { id: string; title: string; kind: 'channel' | 'dm' }
  export type ShareFileOption = { id: string; name: string; pathLabel: string }
  export type ShareResult =
    | { posted: true }
    | { posted: false; missing: Array<{ id: string; name: string }> }

  /** What the dialog talks to: the messages.share_file route and two reads (injected in tests). */
  export type ShareInChatApi = {
    conversations(): Promise<ShareChatOption[]>
    files(query: string): Promise<ShareFileOption[]>
    share(input: {
      conversationId: string
      fileId: string
      text: string
      shareWithMissing?: boolean
    }): Promise<ShareResult>
  }

  class RequestError extends Error {
    readonly shown: ShownError
    constructor(shown: ShownError) {
      super(shown.error)
      this.shown = shown
    }
  }

  async function call<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(path, init)
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>
    if (!res.ok) {
      const { shownErrorOf } = await import('$lib/errors/agent-report')
      throw new RequestError(shownErrorOf(body) ?? { error: `request failed (${res.status})`, agent: null })
    }
    return body as T
  }

  export const fetchShareApi: ShareInChatApi = {
    async conversations() {
      const b = await call<{ conversations: ShareChatOption[] }>('/api/messages/conversations')
      return b.conversations.map((c) => ({ id: c.id, title: c.title, kind: c.kind }))
    },
    async files(query) {
      const q = query.trim()
      const b = await call<{ files: ShareFileOption[] }>(
        q ? `/api/messages/drive-files?q=${encodeURIComponent(q)}` : '/api/messages/drive-files',
      )
      return b.files
    },
    async share(i) {
      return call<ShareResult>(`/api/messages/conversations/${encodeURIComponent(i.conversationId)}/share-file`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ fileId: i.fileId, text: i.text, shareWithMissing: i.shareWithMissing }),
      })
    },
  }
</script>

<script lang="ts">
  import DictationField from '$lib/voice/dictation-field.svelte'
  import { onMount } from 'svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import * as Dialog from '$lib/components/ui/dialog'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * Share a Drive file as a link in a chat (wish 80e2808a), the UI of messages.share_file.
   * From Drive the file is given and the person picks the conversation; from a chat's composer
   * the conversation is given and they pick the file. When people in the chat cannot open the
   * file, the dialog asks: share it with them (view), or post without sharing.
   */
  let {
    file = null,
    conversationId = null,
    api = fetchShareApi,
    onclose,
    onposted,
  }: {
    file?: { id: string; name: string } | null
    conversationId?: string | null
    api?: ShareInChatApi
    onclose: () => void
    onposted?: () => void
  } = $props()

  let open = $state(true)
  // Initial picks from the props (the dialog is created per use).
  // svelte-ignore state_referenced_locally
  let pickedFile = $state<{ id: string; name: string } | null>(file)
  // svelte-ignore state_referenced_locally
  let pickedChat = $state<string | null>(conversationId)
  let chats = $state<ShareChatOption[]>([])
  let files = $state<ShareFileOption[]>([])
  let query = $state('')
  let text = $state('')
  let textEl = $state<HTMLTextAreaElement | null>(null)
  let busy = $state(false)
  let missing = $state<Array<{ id: string; name: string }> | null>(null)
  let error = $state<ShownError | null>(null)
  let searchTimer: ReturnType<typeof setTimeout> | undefined

  const shown = (err: unknown): ShownError =>
    err instanceof RequestError ? err.shown : { error: err instanceof Error ? err.message : String(err), agent: null }

  onMount(() => {
    if (!pickedChat) {
      api.conversations().then(
        (list) => (chats = list),
        (err) => (error = shown(err)),
      )
    }
    if (!pickedFile) void loadFiles('')
    return () => clearTimeout(searchTimer)
  })

  async function loadFiles(q: string) {
    try {
      files = await api.files(q)
    } catch (err) {
      error = shown(err)
    }
  }

  function onSearch() {
    clearTimeout(searchTimer)
    searchTimer = setTimeout(() => void loadFiles(query), 150)
  }

  function close() {
    open = false
    onclose()
  }

  async function send(shareWithMissing?: boolean) {
    if (!pickedFile || !pickedChat) return
    busy = true
    error = null
    try {
      const out = await api.share({ conversationId: pickedChat, fileId: pickedFile.id, text, shareWithMissing })
      if (out.posted) {
        onposted?.()
        close()
      } else {
        missing = out.missing
      }
    } catch (err) {
      error = shown(err)
    } finally {
      busy = false
    }
  }
</script>

<Dialog.Root
  bind:open
  onOpenChange={(o) => {
    if (!o) onclose()
  }}
>
  <Dialog.Content class="max-w-lg grid-cols-[minmax(0,1fr)]" data-testid="share-in-chat-dialog">
    <Dialog.Header>
      <Dialog.Title>
        {pickedFile ? m.share_in_chat_title_file({ name: pickedFile.name }) : m.share_in_chat_title()}
      </Dialog.Title>
      <Dialog.Description>{m.share_in_chat_description()}</Dialog.Description>
    </Dialog.Header>

    {#if missing}
      <div class="flex flex-col gap-2 text-sm" role="alert" data-testid="share-in-chat-missing">
        <p>
          {m.share_in_chat_missing({ names: missing.map((p) => p.name).join(', '), name: pickedFile?.name ?? '' })}
        </p>
      </div>
    {:else}
      {#if !conversationId}
        <label class="flex flex-col gap-1 text-sm">
          <span class="text-muted-foreground">{m.share_in_chat_conversation()}</span>
          <select
            class="h-9 rounded-md border bg-background px-2 text-sm"
            bind:value={pickedChat}
            data-testid="share-in-chat-conversation"
          >
            <option value={null} disabled>{m.share_in_chat_conversation_pick()}</option>
            {#each chats as c (c.id)}
              <option value={c.id}>{c.kind === 'channel' ? `#${c.title}` : c.title}</option>
            {/each}
          </select>
        </label>
      {/if}
      {#if !file}
        <div class="flex flex-col gap-1 text-sm">
          <input
            type="search"
            class="h-9 rounded-md border bg-background px-2.5 text-sm"
            placeholder={m.share_in_chat_file_search()}
            aria-label={m.share_in_chat_file_search()}
            bind:value={query}
            oninput={onSearch}
            data-testid="share-in-chat-file-search"
          />
          <ul class="max-h-56 overflow-y-auto rounded-md border p-1" role="listbox" aria-label={m.share_in_chat_files()}>
            {#each files as f (f.id)}
              <li role="presentation">
                <button
                  type="button"
                  role="option"
                  aria-selected={pickedFile?.id === f.id}
                  class="flex w-full flex-col rounded px-2 py-1.5 text-left hover:bg-foreground/[0.04] {pickedFile?.id === f.id
                    ? 'bg-foreground/[0.08]'
                    : ''}"
                  onclick={() => (pickedFile = { id: f.id, name: f.name })}
                  data-testid="share-in-chat-file"
                >
                  <span class="truncate font-medium">{f.name}</span>
                  <span class="truncate text-xs text-muted-foreground">{f.pathLabel}</span>
                </button>
              </li>
            {:else}
              <li class="px-2 py-3 text-center text-muted-foreground">{m.share_in_chat_no_files()}</li>
            {/each}
          </ul>
        </div>
      {/if}
      <label class="flex flex-col gap-1 text-sm">
        <span class="text-muted-foreground">{m.share_in_chat_text()}</span>
        <DictationField field={textEl} kind="textarea" testid="share-in-chat-voice">
          <textarea
            bind:this={textEl}
            class="min-h-16 w-full rounded-md border bg-background py-1.5 pr-10 pl-2.5 text-sm"
            bind:value={text}
            data-testid="share-in-chat-text"
          ></textarea>
        </DictationField>
      </label>
    {/if}

    {#if error}
      <ErrorNotice
        class="text-sm"
        testid="share-in-chat-error"
        error={error.error}
        agent={error.agent}
        attempted="Sharing a Drive file as a link in a chat (messages.share_file)"
      />
    {/if}

    <Dialog.Footer>
      <Button variant="outline" onclick={close}>{m.share_in_chat_cancel()}</Button>
      {#if missing}
        <Button variant="outline" disabled={busy} onclick={() => void send(false)} data-testid="share-in-chat-post-anyway"
          >{m.share_in_chat_post_anyway()}</Button
        >
        <Button disabled={busy} onclick={() => void send(true)} data-testid="share-in-chat-share-and-post"
          >{m.share_in_chat_share_and_post()}</Button
        >
      {:else}
        <Button disabled={busy || !pickedFile || !pickedChat} onclick={() => void send()} data-testid="share-in-chat-post"
          >{m.share_in_chat_post()}</Button
        >
      {/if}
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>

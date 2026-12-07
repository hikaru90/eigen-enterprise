<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- viewUrl is a server-given address (/api/drive/view/…) */
  import ExternalLinkIcon from '@lucide/svelte/icons/external-link'
  import SaveIcon from '@lucide/svelte/icons/save'
  import { onMount, type Snippet } from 'svelte'
  import { beforeNavigate } from '$app/navigation'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import { driveApi, type DriveItem } from '$lib/drive/api'
  import { driveShownError } from '$lib/drive/shown-error'
  import type { ShownError } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * An HTML file: the page itself in its sandboxed frame, or its source. A
   * page people fill in can be saved as a new version. The frame has no
   * rights of its own (opaque origin, no network), so it only talks to Drive
   * by postMessage, and only the person's click on Save version writes:
   *
   *   page → Drive  ee-page:hello                 can I be saved here?
   *   Drive → page  ee-page:host   { canSave }
   *   page → Drive  ee-page:changed               there is something to save
   *   Drive → page  ee-page:save   { id }         the person clicked Save version
   *   page → Drive  ee-page:html   { id, html }   the whole document, answers included
   *   Drive → page  ee-page:saved
   */
  let {
    file,
    viewUrl,
    text,
    sha256,
    canSave,
    tooLarge = null,
    onsaved,
  }: {
    file: { id: string; name: string }
    viewUrl: string | null
    text: string | null
    /** The content the frame shows; a save on top of a newer version is refused. */
    sha256: string | null
    canSave: boolean
    /** Shown instead of the source when the file is too large to load. */
    tooLarge?: Snippet | null
    onsaved: (file: DriveItem) => void | Promise<void>
  } = $props()

  const ANSWER_MS = 5_000
  const VIEWS = [
    ['page', m.drive_file_html_view_page],
    ['source', m.drive_file_html_view_source],
  ] as const

  let view = $state<'page' | 'source'>('page')
  let frame = $state<HTMLIFrameElement | null>(null)
  /** From the first change on, the frame keeps its address: a fresh one (every load mints one) would reload it and lose the answers. */
  let pinned = $state<{ url: string; sha256: string } | null>(null)
  let dirty = $state(false)
  let saving = $state(false)
  let savedAt = $state<Date | null>(null)
  let error = $state<ShownError | null>(null)
  /** Counts changes, so one made while a save is under way stays unsaved. */
  let changes = 0
  let waiting: { id: string; resolve: (html: string) => void } | null = null

  const post = (message: Record<string, unknown>) => frame?.contentWindow?.postMessage(message, '*')
  const greet = () => post({ type: 'ee-page:host', canSave })

  // The server-rendered frame can be up before this component: its hello went unheard, so greet it too.
  onMount(greet)

  function onMessage(event: MessageEvent) {
    if (!frame || event.source !== frame.contentWindow) return
    const msg = event.data as { type?: unknown; id?: unknown; html?: unknown } | null
    if (msg?.type === 'ee-page:hello') greet()
    else if (msg?.type === 'ee-page:changed' && canSave && viewUrl && sha256) {
      pinned ??= { url: viewUrl, sha256 }
      changes++
      dirty = true
    } else if (msg?.type === 'ee-page:html' && waiting && msg.id === waiting.id && typeof msg.html === 'string') {
      waiting.resolve(msg.html)
    }
  }

  function askForHtml(): Promise<string> {
    const id = crypto.randomUUID()
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(m.drive_file_html_no_answer())), ANSWER_MS)
      waiting = {
        id,
        resolve: (html) => {
          clearTimeout(timer)
          resolve(html)
        },
      }
      post({ type: 'ee-page:save', id })
    }).finally(() => (waiting = null))
  }

  async function save() {
    if (!pinned || saving) return
    error = null
    saving = true
    try {
      const html = await askForHtml()
      const at = changes
      const out = await driveApi.writeHtml(file.id, html, pinned.sha256)
      pinned = { ...pinned, sha256: out.revision.sha256 }
      dirty = changes !== at
      savedAt = new Date()
      if (!dirty) post({ type: 'ee-page:saved' })
      await onsaved(out.file)
    } catch (err) {
      error = driveShownError(err)
    } finally {
      saving = false
    }
  }

  function show(next: 'page' | 'source') {
    // Nothing unsaved: coming back to the page loads the current version afresh.
    if (!dirty) pinned = null
    view = next
  }

  /** True when there is nothing to lose, or the person agrees to lose it. */
  export function mayDiscard(): boolean {
    return !dirty || confirm(m.drive_sheet_leave_unsaved())
  }

  /** Another version became current (a restore): show that one. */
  export function reset() {
    pinned = null
    dirty = false
    savedAt = null
    error = null
  }

  beforeNavigate((nav) => {
    if (!dirty) return
    // Closing the tab: cancelling makes the browser ask.
    if (nav.type === 'leave' || !mayDiscard()) nav.cancel()
  })
</script>

<svelte:window onmessage={onMessage} />

<div class="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
  <div class="inline-flex rounded-md border p-0.5 text-sm" role="group" aria-label={m.drive_file_html_show_as()}>
    {#each VIEWS as [value, label] (value)}
      <button
        type="button"
        class="rounded px-2.5 py-1 {view === value
          ? 'bg-muted font-medium text-foreground'
          : 'text-muted-foreground hover:text-foreground'}"
        aria-pressed={view === value}
        onclick={() => show(value)}>{label()}</button
      >
    {/each}
  </div>
  <div class="flex items-center gap-3">
    {#if dirty || saving || savedAt}
      <span class="text-sm text-muted-foreground" role="status" data-testid="drive-html-status">
        {#if saving}{m.drive_file_html_saving()}
        {:else if dirty}{m.drive_file_html_unsaved()}
        {:else if savedAt}{m.drive_doc_saved_at({
            time: savedAt.toLocaleTimeString(undefined, { timeStyle: 'short' }),
          })}{/if}
      </span>
      <Button size="sm" disabled={!dirty || saving} onclick={save} data-testid="drive-html-save"
        ><SaveIcon class="size-4" aria-hidden="true" /> {m.drive_file_html_save()}</Button
      >
    {/if}
    {#if viewUrl}
      <a
        href={viewUrl}
        target="_blank"
        rel="noopener noreferrer"
        class="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
        data-testid="drive-html-open"
        ><ExternalLinkIcon class="size-4" aria-hidden="true" /> {m.drive_file_open_new_tab()}</a
      >
    {/if}
  </div>
</div>
{#if error}<div class="px-3 pt-3"><ErrorNotice {...error} attempted={m.drive_file_html_save_attempted({ name: file.name })} testid="drive-html-error" /></div>{/if}
<!-- Unsaved answers live in the frame, so it stays (hidden) behind the source. -->
{#if viewUrl && (view === 'page' || dirty)}
  <iframe
    bind:this={frame}
    src={pinned?.url ?? viewUrl}
    title={file.name}
    sandbox="allow-scripts"
    referrerpolicy="no-referrer"
    class="min-h-[75vh] w-full flex-1 bg-white"
    hidden={view !== 'page'}
    data-testid="drive-html"
  ></iframe>
{/if}
{#if view === 'source' || !viewUrl}
  {#if tooLarge}
    {@render tooLarge()}
  {:else}
    <pre class="flex-1 overflow-auto px-6 py-5 text-sm whitespace-pre-wrap" data-testid="drive-html-source">{text}</pre>
  {/if}
{/if}

<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- the path root is a server-given app path ('/drive', '/drive/shared', '/messages') */
  /* eslint-disable svelte/no-at-html-tags -- data.html is sanitized server side (renderDriveMarkdown: marked + DOMPurify) */
  import type { PageProps } from '$lib/module-kit/types'
  import type { load } from './+page.server'
  import ArchiveIcon from '@lucide/svelte/icons/archive'
  import DownloadIcon from '@lucide/svelte/icons/download'
  import ExternalLinkIcon from '@lucide/svelte/icons/external-link'
  import FileIcon from '@lucide/svelte/icons/file'
  import LockIcon from '@lucide/svelte/icons/lock'
  import Maximize2Icon from '@lucide/svelte/icons/maximize-2'
  import Minimize2Icon from '@lucide/svelte/icons/minimize-2'
  import PanelRightCloseIcon from '@lucide/svelte/icons/panel-right-close'
  import PanelRightOpenIcon from '@lucide/svelte/icons/panel-right-open'
  import Share2Icon from '@lucide/svelte/icons/share-2'
  import UsersIcon from '@lucide/svelte/icons/users'
  import XIcon from '@lucide/svelte/icons/x'
  import { onMount } from 'svelte'
  import { goto, invalidateAll } from '$app/navigation'
  import { resolve } from '$app/paths'
  import ArchiveBanner from '../../../../components/archive-banner.svelte'
  import DocEditor from '../../../../components/doc-editor.svelte'
  import RevisionsPanel from '../../../../components/revisions-panel.svelte'
  import ShareDialog from '../../../../components/share-dialog.svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import { driveApi, formatSize } from '$lib/drive/api'
  import { datedLabel, driveItemKind, initialsOf } from '$lib/drive/display'
  import { driveShownError } from '$lib/drive/shown-error'
  import type { ShownError } from '$lib/errors/agent-report'
  import OfficeViewerLoader from '$lib/office/office-viewer-loader.svelte'
  import { isOfficeKind } from '$lib/office/kinds'
  import { OFFICE_VIEWERS } from '$lib/office/viewers'
  import { declarePresenceFocus } from '$lib/presence/focus.svelte'
  import { docTitle } from '$lib/shell/title'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * Open a file, full width (P-3): the path and the file's name across the
   * top; the in-place editor for Markdown/CSV when the viewer may edit (D2),
   * else the preview, filling the space; beside it a panel with the details,
   * sharing and — for Markdown/CSV — the revisions. The panel can be put away
   * (remembered in this browser), and Full view gives the viewer the whole
   * screen: the browser's full screen when it allows it, else the file view
   * maximised in the window; Esc leaves it.
   */
  let { data }: PageProps<typeof load> = $props()
  // Where I am (plan/phase-multiplayer-presence.md): this file is the page's open item.
  declarePresenceFocus(() => ({ kind: 'drive_file', id: data.file.id }))
  const contentUrl = $derived(`/api/drive/files/${data.file.id}/content`)
  const fmt = (d: string | Date) =>
    new Date(d).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  const revisioned = $derived(data.kind === 'markdown' || data.kind === 'csv')
  /** The format's own viewer for PDF/Word/PowerPoint once it has one (plan/phase-office-files.md), else the old preview. */
  const officeViewer = $derived(
    isOfficeKind(data.kind) ? (OFFICE_VIEWERS[data.kind] ?? null) : null,
  )
  /** Size and changed time as of the latest save (the load's copy goes stale while editing). */
  let saved = $state<{ id: string; size?: number; updatedAt: string | Date } | null>(null)
  const meta = $derived(saved && saved.id === data.file.id ? saved : data.file)
  const iso = (d: string | Date) => new Date(d).toISOString()
  const revisions = $derived(
    data.revisions.map((r) => ({
      ...r,
      createdAt: iso(r.createdAt),
      restoredFrom: r.restoredFrom
        ? { ...r.restoredFrom, createdAt: iso(r.restoredFrom.createdAt) }
        : undefined,
    })),
  )
  const KIND_LABEL = {
    folder: m.drive_file_kind_folder,
    document: m.drive_file_kind_document,
    table: m.drive_file_kind_table,
    image: m.drive_file_kind_image,
    pdf: m.drive_file_kind_pdf,
    word: m.drive_file_kind_word,
    slides: m.drive_file_kind_slides,
    sheet: m.drive_file_kind_sheet,
    file: m.drive_file_kind_file,
  } as const
  const kindLabel = $derived(KIND_LABEL[driveItemKind(data.file)]())
  const dated = $derived(data.file.dated ? datedLabel(data.file.dated) : null)
  let sharing = $state(false)
  /** HTML files: the rendered page or its source text (view state only). */
  let htmlView = $state<'page' | 'source'>('page')
  const HTML_VIEWS = [
    ['page', m.drive_file_html_view_page],
    ['source', m.drive_file_html_view_source],
  ] as const

  /** Closing the viewer returns to Messages when opened from there, else the folder the file is in (or the path's root). */
  const back = $derived.by(() => {
    if (data.returnTo) return data.returnTo
    const parent = data.path.at(-1)
    return parent
      ? { href: resolve(`/drive/folder/${parent.id}`), label: parent.name }
      : { href: data.root.href, label: data.root.label }
  })

  /** The details panel beside the viewer: shown unless put away (remembered per browser). */
  const SIDE_KEY = 'ee.drive.file-details'
  let sideOpen = $state(true)
  /** Full view: off, the browser's full screen ('screen'), or maximised in the window when full screen is refused ('window'). */
  let fullView = $state<'off' | 'screen' | 'window'>('off')
  const sideShown = $derived(sideOpen && fullView === 'off')

  onMount(() => {
    sideOpen = window.localStorage.getItem(SIDE_KEY) !== 'hidden'
  })

  function toggleSide() {
    sideOpen = !sideOpen
    window.localStorage.setItem(SIDE_KEY, sideOpen ? 'shown' : 'hidden')
  }

  async function enterFullView() {
    // The whole document goes full screen, so dialogs a viewer opens (portalled to <body>) stay visible.
    const root = document.documentElement
    if (!root.requestFullscreen) {
      fullView = 'window'
      return
    }
    try {
      await root.requestFullscreen()
      fullView = 'screen'
    } catch {
      // The browser refused (policy, no user gesture): maximise in the window instead, and say so.
      fullView = 'window'
    }
  }

  async function exitFullView() {
    const was = fullView
    fullView = 'off'
    if (was === 'screen' && document.fullscreenElement) await document.exitFullscreen()
  }

  function toggleFullView() {
    void (fullView === 'off' ? enterFullView() : exitFullView())
  }

  /** Leaving the browser's full screen by its own means (Esc, F11) ends full view too. */
  function onFullscreenChange() {
    if (fullView === 'screen' && !document.fullscreenElement) fullView = 'off'
  }

  /** Escape leaves full view first, else closes the viewer — unless it belongs to a dialog, a field being typed in, or someone else took it. */
  function onKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.defaultPrevented || sharing) return
    const target = event.target
    if (target instanceof Element) {
      if (target.closest('[role="dialog"], [role="alertdialog"]')) return
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        (target instanceof HTMLElement && target.isContentEditable)
      ) {
        return
      }
    }
    if (fullView !== 'off') {
      void exitFullView()
      return
    }
    void goto(back.href)
  }

  async function restore(revisionId: string) {
    await driveApi.restoreRevision(data.file.id, revisionId)
    await invalidateAll()
  }

  let archiving = $state(false)
  let archiveError = $state<ShownError | null>(null)
  async function archive() {
    archiveError = null
    archiving = true
    try {
      await driveApi.archive(data.file)
      await invalidateAll()
    } catch (err) {
      archiveError = driveShownError(err)
    } finally {
      archiving = false
    }
  }
</script>

<svelte:head><title>{docTitle(data.file.name, m.module_name_drive())}</title></svelte:head>

<svelte:window onkeydown={onKeydown} />
<svelte:document onfullscreenchange={onFullscreenChange} />

{#snippet tooLarge(message: string)}
  <div
    class="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-12 text-sm text-muted-foreground"
    data-testid="drive-text-too-large"
  >
    <FileIcon class="size-10" />
    <p>{message}</p>
    <Button variant="outline" href={`${contentUrl}?download=1`} download
      ><DownloadIcon class="size-4" /> {m.drive_file_download()}</Button
    >
  </div>
{/snippet}

{#snippet details()}
  <section class="flex flex-col gap-3" data-testid="drive-file-details">
    <h2 class="text-base font-semibold">{m.drive_file_details()}</h2>
    <dl class="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
      <dt class="text-muted-foreground">{m.drive_file_detail_type()}</dt>
      <dd>{kindLabel}{data.file.mime ? ` · ${data.file.mime}` : ''}</dd>
      <dt class="text-muted-foreground">{m.drive_file_detail_size()}</dt>
      <dd class="tabular-nums">{formatSize(meta.size)}</dd>
      {#if dated}
        <dt class="text-muted-foreground">{m.drive_file_detail_from()}</dt>
        <dd data-testid="drive-file-dated-detail">{dated.full}</dd>
      {/if}
      <dt class="text-muted-foreground">{m.drive_file_detail_changed()}</dt>
      <dd>{fmt(meta.updatedAt)}</dd>
      <dt class="text-muted-foreground">{m.drive_file_detail_owner()}</dt>
      <dd>
        {#if data.described.ownerName}
          <span class="flex min-w-0 items-center gap-2">
            <span
              class="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium"
              aria-hidden="true">{initialsOf(data.described.ownerName)}</span
            >
            <span class="truncate">{data.described.ownerName}</span>
          </span>
        {:else}
          —
        {/if}
      </dd>
      <dt class="text-muted-foreground">{m.drive_file_detail_access()}</dt>
      <dd>
        {data.canManage
          ? m.drive_share_level_manage()
          : data.canEdit
            ? m.drive_share_level_edit()
            : m.drive_share_level_view()}
      </dd>
    </dl>
  </section>
  <section class="flex flex-col gap-2" data-testid="drive-file-sharing">
    <h2 class="text-base font-semibold">{m.drive_file_sharing()}</h2>
    {#if data.described.shared === null}
      <p class="text-sm text-muted-foreground">{m.drive_file_sharing_unknown()}</p>
    {:else}
      <p class="flex items-center gap-2 text-sm text-muted-foreground">
        <UsersIcon class="size-4" aria-hidden="true" />
        {data.described.readOnlyFrom
          ? m.drive_file_sharing_from_source({ source: data.described.readOnlyFrom })
          : data.described.shared
            ? m.drive_file_sharing_shared()
            : m.drive_file_sharing_private()}
      </p>
      <Button
        variant="outline"
        size="sm"
        class="self-start"
        onclick={() => (sharing = true)}
        data-testid="drive-file-share"
      >
        <Share2Icon class="size-4" aria-hidden="true" /> {m.drive_file_share()}
      </Button>
    {/if}
  </section>
{/snippet}

<div
  class={fullView === 'off'
    ? 'flex min-h-0 flex-1 flex-col'
    : 'fixed inset-0 z-40 flex flex-col overflow-auto bg-background'}
  data-testid="drive-file"
  data-full-view={fullView}
>
  <header
    class="flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-3 sm:px-6"
  >
    <div class="flex min-w-0 items-start gap-2">
      <a
        href={back.href}
        class="-ml-1.5 inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        aria-label={m.drive_file_close_label({ place: back.label })}
        title={m.drive_file_close_title({ place: back.label })}
        data-testid="drive-file-close"
      >
        <XIcon class="size-5" aria-hidden="true" />
      </a>
      <div class="min-w-0">
        <nav
          aria-label={m.drive_file_path_label()}
          class="flex flex-wrap items-center gap-1 text-sm"
          data-testid="drive-path"
        >
          <a
            href={data.root.href}
            class="text-muted-foreground hover:text-foreground"
            data-testid="drive-path-root">{data.root.label}</a
          >
          {#each data.path as crumb (crumb.id)}
            <span class="text-muted-foreground">/</span>
            <a
              href={resolve(`/drive/folder/${crumb.id}`)}
              class="text-muted-foreground hover:text-foreground">{crumb.name}</a
            >
          {/each}
        </nav>
        <h2 class="mt-0.5 flex min-w-0 items-center gap-2 text-lg font-semibold">
          <span class="truncate">{data.file.name}</span>
          {#if data.described.readOnlyFrom}
            <span
              class="inline-flex shrink-0 items-center gap-1 rounded-full border border-border px-1.5 py-px text-xs font-normal text-muted-foreground"
              title={m.drive_file_readonly_title({ source: data.described.readOnlyFrom })}
              data-testid="drive-readonly-badge"
            >
              <LockIcon class="size-3" aria-hidden="true" />
              {m.drive_file_readonly_badge({ source: data.described.readOnlyFrom })}
            </span>
          {/if}
        </h2>
        <p class="text-sm text-muted-foreground" data-testid="drive-file-meta">
          {#if dated}<span title={dated.full} data-testid="drive-file-dated"
              >{dated.month} <span class="text-xs">{dated.kind}</span></span
            > ·
          {/if}{data.canEdit
            ? m.drive_file_meta({ size: formatSize(meta.size), changed: fmt(meta.updatedAt) })
            : m.drive_file_meta_view_only({
                size: formatSize(meta.size),
                changed: fmt(meta.updatedAt),
              })}
        </p>
      </div>
    </div>
    <div class="flex flex-wrap items-center gap-2">
      {#if fullView === 'window'}
        <span
          class="text-xs text-muted-foreground"
          role="status"
          data-testid="drive-file-full-view-note"
          >{m.drive_file_full_view_fallback()}</span
        >
      {/if}
      <Button
        variant="outline"
        size="icon"
        onclick={toggleFullView}
        aria-label={fullView === 'off' ? m.drive_file_full_view() : m.drive_file_exit_full_view()}
        aria-pressed={fullView !== 'off'}
        title={fullView === 'off' ? m.drive_file_full_view() : m.drive_file_exit_full_view_title()}
        data-testid="drive-file-full-view"
      >
        {#if fullView === 'off'}
          <Maximize2Icon class="size-4" aria-hidden="true" />
        {:else}
          <Minimize2Icon class="size-4" aria-hidden="true" />
        {/if}
      </Button>
      {#if fullView === 'off'}
        <Button
          variant="outline"
          size="icon"
          onclick={toggleSide}
          aria-label={sideOpen ? m.drive_file_hide_details() : m.drive_file_show_details()}
          aria-expanded={sideOpen}
          aria-controls="drive-file-side"
          title={sideOpen ? m.drive_file_hide_details() : m.drive_file_show_details()}
          data-testid="drive-file-side-toggle"
        >
          {#if sideOpen}
            <PanelRightCloseIcon class="size-4" aria-hidden="true" />
          {:else}
            <PanelRightOpenIcon class="size-4" aria-hidden="true" />
          {/if}
        </Button>
      {/if}
      {#if data.canEdit && !data.file.archivedAt}
        <Button
          variant="outline"
          onclick={archive}
          disabled={archiving}
          title={m.drive_file_archive_hint()}
          data-testid="drive-file-archive"
          ><ArchiveIcon class="size-4" /> {m.drive_bulk_archive()}</Button
        >
      {/if}
      <Button
        variant="outline"
        href={`${contentUrl}?download=1`}
        download
        data-testid="drive-file-download"
        ><DownloadIcon class="size-4" /> {m.drive_file_download()}</Button
      >
    </div>
  </header>
  {#if archiveError}
    <ErrorNotice
      class="border-b border-destructive/40 bg-destructive/10 px-4 py-2 sm:px-6"
      error={archiveError.error}
      agent={archiveError.agent}
      attempted={m.drive_file_archive_attempted({ name: data.file.name })}
    />
  {/if}
  <ArchiveBanner item={data.file} archivedIn={data.archivedIn} canEdit={data.canEdit} />

  <div class="flex min-h-0 flex-1 flex-col px-4 py-4 sm:px-6">
    {#if data.editable && data.content !== null && (data.kind === 'markdown' || data.kind === 'csv')}
      {#key data.file.id}
        <DocEditor
          fileId={data.file.id}
          kind={data.kind}
          content={data.content}
          {revisions}
          authors={data.authors}
          heartbeatMs={data.heartbeatMs}
          onsaved={(f) => (saved = f)}
          side={details}
          {sideShown}
        />
      {/key}
    {:else}
      <div
        class="grid min-h-0 flex-1 gap-6 {sideShown ? 'lg:grid-cols-[minmax(0,1fr)_20rem]' : ''}"
      >
        <div
          class="flex min-h-[60vh] min-w-0 flex-col overflow-hidden rounded-lg border bg-card"
          data-testid="drive-preview"
          data-kind={data.kind}
        >
          {#if data.textError && data.kind !== 'html'}
            {@render tooLarge(data.textError)}
          {:else if data.kind === 'markdown'}
            {#if data.html}
              <article
                class="drive-markdown max-w-3xl px-6 py-5 text-sm leading-relaxed"
                data-testid="drive-markdown"
              >
                {@html data.html}
              </article>
            {:else}
              <p class="px-6 py-8 text-sm text-muted-foreground">{m.drive_file_document_empty()}</p>
            {/if}
          {:else if data.kind === 'csv' && data.table}
            {#if data.table.rows.length === 0}
              <p class="px-6 py-8 text-sm text-muted-foreground">{m.drive_file_table_empty()}</p>
            {:else}
              <div class="overflow-auto">
                <table class="w-full text-sm" data-testid="drive-csv">
                  <thead>
                    <tr class="border-b bg-muted/40">
                      {#each data.table.rows[0] ?? [] as cell, i (i)}<th
                          class="px-3 py-2 text-left font-medium">{cell}</th
                        >{/each}
                    </tr>
                  </thead>
                  <tbody>
                    {#each data.table.rows.slice(1) as row, r (r)}
                      <tr class="border-b last:border-0">
                        {#each row as cell, c (c)}<td class="px-3 py-1.5">{cell}</td>{/each}
                      </tr>
                    {/each}
                  </tbody>
                </table>
              </div>
              {#if data.table.truncated}<p class="px-3 py-2 text-xs text-muted-foreground">
                  {m.drive_file_table_truncated()}
                </p>{/if}
            {/if}
          {:else if data.kind === 'html'}
            <div class="flex items-center justify-between gap-2 border-b px-3 py-2">
              <div
                class="inline-flex rounded-md border p-0.5 text-sm"
                role="group"
                aria-label={m.drive_file_html_show_as()}
              >
                {#each HTML_VIEWS as [value, label] (value)}
                  <button
                    type="button"
                    class="rounded px-2.5 py-1 {htmlView === value
                      ? 'bg-muted font-medium text-foreground'
                      : 'text-muted-foreground hover:text-foreground'}"
                    aria-pressed={htmlView === value}
                    onclick={() => (htmlView = value)}>{label()}</button
                  >
                {/each}
              </div>
              {#if data.viewUrl}
                <a
                  href={data.viewUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
                  data-testid="drive-html-open"
                  ><ExternalLinkIcon class="size-4" aria-hidden="true" /> {m.drive_file_open_new_tab()}</a
                >
              {/if}
            </div>
            {#if htmlView === 'page' && data.viewUrl}
              <iframe
                src={data.viewUrl}
                title={data.file.name}
                sandbox="allow-scripts"
                referrerpolicy="no-referrer"
                class="min-h-[75vh] w-full flex-1 bg-white"
                data-testid="drive-html"
              ></iframe>
            {:else if data.textError}
              {@render tooLarge(data.textError)}
            {:else}
              <pre
                class="flex-1 overflow-auto px-6 py-5 text-sm whitespace-pre-wrap"
                data-testid="drive-html-source">{data.text}</pre>
            {/if}
          {:else if data.kind === 'image'}
            <div class="flex flex-1 items-center justify-center bg-muted/30 p-4">
              <img
                src={contentUrl}
                alt={data.file.name}
                class="max-h-[75vh] max-w-full object-contain"
                data-testid="drive-image"
              />
            </div>
          {:else if officeViewer}
            <!-- Keyed on the content too: a restored version reopens in the viewer. -->
            {#key `${data.file.id}:${data.file.updatedAt}`}
              <OfficeViewerLoader
                load={officeViewer}
                viewerProps={{
                  fileId: data.file.id,
                  name: data.file.name,
                  kind: isOfficeKind(data.kind) ? data.kind : undefined,
                  canEdit: data.canEdit && !data.file.archivedAt,
                  heartbeatMs: data.heartbeatMs,
                  folderId: data.file.parentId,
                  author: data.viewer ?? undefined,
                  onsaved: (f) => (saved = f),
                }}
              />
            {/key}
          {:else if data.kind === 'pdf'}
            <iframe
              src={contentUrl}
              title={data.file.name}
              class="min-h-[75vh] w-full flex-1"
              data-testid="drive-pdf"
            ></iframe>
          {:else if data.kind === 'text'}
            <pre
              class="flex-1 overflow-auto px-6 py-5 text-sm whitespace-pre-wrap"
              data-testid="drive-text">{data.text}</pre>
          {:else}
            <div
              class="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-12 text-sm text-muted-foreground"
              data-testid="drive-no-preview"
            >
              <FileIcon class="size-10" />
              <p>{m.drive_file_no_preview()}</p>
              <Button variant="outline" href={`${contentUrl}?download=1`} download
                ><DownloadIcon class="size-4" /> {m.drive_file_download()}</Button
              >
            </div>
          {/if}
        </div>
        <aside
          id="drive-file-side"
          class="flex min-w-0 flex-col gap-6"
          hidden={!sideShown}
          aria-label={m.drive_file_details()}
          data-testid="drive-file-side"
        >
          {@render details()}
          {#if revisioned}
            <RevisionsPanel
              fileId={data.file.id}
              kind={data.kind === 'csv' ? 'csv' : 'markdown'}
              {revisions}
              authors={data.authors}
              canRestore={false}
              onrestore={restore}
            />
          {:else if officeViewer || revisions.length > 0}
            <!-- Office files, and any file an upload replaced: download any version; restore one (it becomes the newest; the view reopens it). -->
            <RevisionsPanel
              fileId={data.file.id}
              kind="office"
              {revisions}
              authors={data.authors}
              canRestore={data.canEdit && !data.file.archivedAt}
              onrestore={restore}
            />
          {/if}
        </aside>
      </div>
    {/if}
  </div>
</div>

{#if sharing}
  <ShareDialog item={data.file} onclose={() => (sharing = false)} />
{/if}

<style>
  /* Rendered Markdown (no typography plugin in this app): plain, readable defaults. */
  .drive-markdown :global(h1) {
    font-size: 1.5rem;
    font-weight: 600;
    margin: 0.25rem 0 0.75rem;
  }
  .drive-markdown :global(h2) {
    font-size: 1.25rem;
    font-weight: 600;
    margin: 1.25rem 0 0.5rem;
  }
  .drive-markdown :global(h3) {
    font-size: 1.05rem;
    font-weight: 600;
    margin: 1rem 0 0.5rem;
  }
  .drive-markdown :global(p) {
    margin: 0.5rem 0;
  }
  .drive-markdown :global(ul) {
    list-style: disc;
    padding-left: 1.5rem;
    margin: 0.5rem 0;
  }
  .drive-markdown :global(ol) {
    list-style: decimal;
    padding-left: 1.5rem;
    margin: 0.5rem 0;
  }
  .drive-markdown :global(a) {
    text-decoration: underline;
  }
  .drive-markdown :global(code) {
    font-family: ui-monospace, monospace;
    font-size: 0.85em;
    background: var(--muted);
    padding: 0.1rem 0.3rem;
    border-radius: 0.25rem;
  }
  .drive-markdown :global(pre) {
    background: var(--muted);
    padding: 0.75rem;
    border-radius: 0.375rem;
    overflow-x: auto;
  }
  .drive-markdown :global(blockquote) {
    border-left: 3px solid var(--border);
    padding-left: 0.75rem;
    color: var(--muted-foreground);
  }
  .drive-markdown :global(table) {
    border-collapse: collapse;
    margin: 0.75rem 0;
  }
  .drive-markdown :global(th),
  .drive-markdown :global(td) {
    border: 1px solid var(--border);
    padding: 0.25rem 0.5rem;
    text-align: left;
  }
  .drive-markdown :global(img) {
    max-width: 100%;
  }
</style>

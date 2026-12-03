<script lang="ts">
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import * as Dialog from '$lib/components/ui/dialog'
  import { onMount } from 'svelte'
  import { driveApi, formatSize, type Revision, type RevisionDiff } from '$lib/drive/api'
  import { driveShownError } from '$lib/drive/shown-error'
  import type { ShownError } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'
  import CsvEditor from './csv-editor.svelte'
  import MarkdownEditor from './markdown-editor.svelte'

  /**
   * The revisions of a file (newest first): who and when, view one, restore
   * one (= a new revision). Markdown/CSV versions open in a read-only
   * editor; an office file's (PDF, Word, PowerPoint) download as that file.
   * Contribute d046cd3f: keeping revisions is switched on or off here
   * (drive.set_keep_revisions); a text revision's Changes show the line diff
   * to the one before (drive.diff_revisions), and the AI summarises it on
   * request (drive.summarize_revision_diff).
   */
  let {
    fileId,
    kind,
    revisions,
    authors,
    canRestore,
    onrestore,
  }: {
    fileId: string
    kind: 'markdown' | 'csv' | 'office'
    revisions: Revision[]
    authors: Record<string, string>
    canRestore: boolean
    onrestore: (revisionId: string) => Promise<void>
  } = $props()

  let error = $state<ShownError | null>(null)
  let busy = $state<string | null>(null)
  let viewing = $state<{ revision: Revision; content: string; index: number } | null>(null)
  let open = $state(false)
  /** null until read from the server. */
  let keep = $state<boolean | null>(null)
  let changes = $state<{ revision: Revision; diff: RevisionDiff; previousId: string } | null>(null)
  let changesOpen = $state(false)
  let summary = $state<string | null>(null)
  let summarizing = $state(false)

  onMount(() => {
    void (async () => {
      try {
        keep = (await driveApi.revisions(fileId)).keepRevisions
      } catch (err) {
        error = driveShownError(err)
      }
    })()
  })

  async function setKeep(next: boolean) {
    error = null
    try {
      keep = (await driveApi.setKeepRevisions(fileId, next)).keepRevisions
    } catch (err) {
      error = driveShownError(err)
    }
  }

  async function showChanges(rev: Revision, previous: Revision) {
    error = null
    summary = null
    try {
      const diff = await driveApi.revisionDiff(fileId, previous.id, rev.id)
      changes = { revision: rev, diff, previousId: previous.id }
      changesOpen = true
    } catch (err) {
      error = driveShownError(err)
    }
  }

  async function summarize() {
    if (!changes) return
    error = null
    summarizing = true
    try {
      const r = await driveApi.summarizeRevisionDiff(fileId, changes.previousId, changes.revision.id)
      summary = r.summary ?? m.drive_revisions_nothing_changed()
    } catch (err) {
      error = driveShownError(err)
    } finally {
      summarizing = false
    }
  }

  const fmt = (d: string | Date) =>
    new Date(d).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' })
  const author = (id: string) =>
    authors[id] ??
    (id.startsWith('agent') ? m.drive_revisions_author_agent() : m.drive_revisions_author_former())

  async function view(rev: Revision, index: number) {
    error = null
    try {
      const r = await driveApi.revisionText(fileId, rev.id)
      viewing = { revision: r.revision, content: r.content, index }
      open = true
    } catch (err) {
      error = driveShownError(err)
    }
  }

  async function restore(id: string) {
    error = null
    busy = id
    try {
      await onrestore(id)
      open = false
    } catch (err) {
      error = driveShownError(err)
    } finally {
      busy = null
    }
  }
</script>

<section class="flex flex-col gap-2" data-testid="drive-revisions">
  <div class="flex flex-wrap items-center justify-between gap-2">
    <h2 class="text-base font-semibold">{m.drive_revisions_title()}</h2>
    {#if canRestore && keep !== null}
      <label class="flex items-center gap-2 text-sm text-muted-foreground">
        <input
          type="checkbox"
          checked={keep}
          data-testid="drive-revisions-keep"
          onchange={(e) => setKeep(e.currentTarget.checked)}
        />
        {m.drive_revisions_keep()}
      </label>
    {/if}
  </div>
  {#if keep === false}
    <p class="text-xs text-muted-foreground" data-testid="drive-revisions-off">
      {m.drive_revisions_off()}
    </p>
  {/if}
  {#if error}<ErrorNotice
      error={error.error}
      agent={error.agent}
      attempted={m.drive_revisions_attempted()}
    />{/if}
  {#if revisions.length === 0}
    <p class="text-sm text-muted-foreground">{m.drive_revisions_empty()}</p>
  {:else}
    <ul class="max-h-80 divide-y overflow-y-auto rounded-lg border text-sm">
      {#each revisions as rev, i (rev.id)}
        <li class="flex items-center gap-3 px-4 py-2" data-testid="drive-revision">
          <span class="flex-1">
            <span class="font-medium">{author(rev.authorId)}</span>
            <span class="text-muted-foreground">
              · {fmt(rev.createdAt)} · {formatSize(rev.size)}</span
            >
            {#if i === 0}<span class="ml-1 rounded-full border px-2 py-0.5 text-xs">{m.drive_revisions_current()}</span
              >{/if}
            {#if rev.restoredFrom}<span
                class="block text-xs text-muted-foreground"
                data-testid="drive-revision-restored-from"
                >{m.drive_revisions_restored_from({
                  author: author(rev.restoredFrom.authorId),
                  when: fmt(rev.restoredFrom.createdAt),
                })}</span
              >{/if}
          </span>
          {#if kind === 'office'}
            <Button
              size="sm"
              variant="ghost"
              href={`/api/drive/files/${fileId}/content?revision=${encodeURIComponent(rev.id)}`}
              download
              data-testid="drive-revision-download">{m.drive_revisions_download()}</Button
            >
          {:else}
            <Button
              size="sm"
              variant="ghost"
              onclick={() => view(rev, i)}
              data-testid="drive-revision-view">{m.drive_revisions_view()}</Button
            >
            {#if revisions[i + 1]}
              <Button
                size="sm"
                variant="ghost"
                onclick={() => showChanges(rev, revisions[i + 1]!)}
                data-testid="drive-revision-changes">{m.drive_revisions_changes()}</Button
              >
            {/if}
          {/if}
          {#if i > 0 && canRestore}
            <Button
              size="sm"
              variant="outline"
              disabled={busy !== null}
              onclick={() => restore(rev.id)}
              data-testid="drive-revision-restore">{m.drive_revisions_restore()}</Button
            >
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>

<Dialog.Root bind:open>
  <Dialog.Content
    class="max-h-[85vh] max-w-4xl overflow-y-auto"
    data-testid="drive-revision-dialog"
  >
    {#if viewing}
      <Dialog.Header>
        <Dialog.Title>{viewing.index === 0
            ? m.drive_revisions_current_version()
            : m.drive_revisions_earlier_version()}</Dialog.Title>
        <Dialog.Description
          >{author(viewing.revision.authorId)} · {fmt(
            viewing.revision.createdAt,
          )}</Dialog.Description
        >
      </Dialog.Header>
      <div class="rounded-lg border" data-testid="drive-revision-content">
        {#key viewing.revision.id}
          {#if kind === 'markdown'}
            <MarkdownEditor content={viewing.content} editable={false} />
          {:else}
            <CsvEditor content={viewing.content} editable={false} />
          {/if}
        {/key}
      </div>
      {#if viewing.index > 0 && canRestore}
        <Dialog.Footer>
          <Button
            disabled={busy !== null}
            onclick={() => viewing && restore(viewing.revision.id)}
            data-testid="drive-revision-dialog-restore">{m.drive_revisions_restore_this()}</Button
          >
        </Dialog.Footer>
      {/if}
    {/if}
  </Dialog.Content>
</Dialog.Root>

<Dialog.Root bind:open={changesOpen}>
  <Dialog.Content
    class="max-h-[85vh] max-w-4xl overflow-y-auto"
    data-testid="drive-revision-changes-dialog"
  >
    {#if changes}
      <Dialog.Header>
        <Dialog.Title>{m.drive_revisions_what_changed()}</Dialog.Title>
        <Dialog.Description
          >{author(changes.revision.authorId)} · {fmt(changes.revision.createdAt)} · +{changes.diff
            .added} −{changes.diff.removed}</Dialog.Description
        >
      </Dialog.Header>
      <div class="flex flex-col gap-2">
        {#if summary}
          <p class="rounded-lg border px-3 py-2 text-sm" data-testid="drive-revision-summary">
            {summary}
          </p>
        {:else}
          <Button
            size="sm"
            variant="outline"
            class="w-fit"
            disabled={summarizing}
            onclick={summarize}
            data-testid="drive-revision-summarize"
            >{summarizing ? m.drive_revisions_summarizing() : m.drive_revisions_summarize()}</Button
          >
        {/if}
        <div class="overflow-x-auto rounded-lg border font-mono text-xs leading-5" data-testid="drive-revision-diff">
          {#each changes.diff.parts as part, k (k)}
            {#if part.op === 'skip'}
              <div class="px-3 text-muted-foreground">{m.drive_revisions_skipped({ count: part.skipped })}</div>
            {:else}
              <div
                class="px-3 whitespace-pre {part.op === 'add'
                  ? 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                  : part.op === 'remove'
                    ? 'bg-destructive/10 text-destructive'
                    : ''}"
                data-op={part.op}
              >
                {part.op === 'add' ? '+' : part.op === 'remove' ? '−' : ' '} {part.text}
              </div>
            {/if}
          {/each}
        </div>
      </div>
    {/if}
  </Dialog.Content>
</Dialog.Root>

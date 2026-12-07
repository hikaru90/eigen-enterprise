<script lang="ts">
  import CheckIcon from '@lucide/svelte/icons/check'
  import ChevronDownIcon from '@lucide/svelte/icons/chevron-down'
  import ChevronUpIcon from '@lucide/svelte/icons/chevron-up'
  import FolderUpIcon from '@lucide/svelte/icons/folder-up'
  import RotateCwIcon from '@lucide/svelte/icons/rotate-cw'
  import XIcon from '@lucide/svelte/icons/x'
  import type { UploadManager, UploadSnapshot } from '$lib/drive/upload-manager'
  import { batchNote, jobStatusText } from '$lib/drive/upload-notes'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * The uploads, in a small panel at the bottom corner that never covers the
   * page or holds it (no backdrop, no focus trap): “3 of 5 uploaded” and the
   * bytes so far, then each file with its progress, done, or why it didn't
   * land — Cancel while it waits or runs, Retry once it failed. A file whose
   * name is already there says it waits for the person's answer (the page's
   * dialog asks; only that file waits). Cancel all stops everything not
   * finished, folders still being read included. Add another folder is there
   * because the browser's folder picker takes one folder at a time.
   * What each finished upload did stays as a sentence until Clear finished.
   */
  let {
    snapshot,
    manager,
    onaddfolder,
  }: {
    snapshot: UploadSnapshot
    manager: Pick<UploadManager, 'cancel' | 'cancelAll' | 'retry' | 'clearFinished'>
    /** Opens the folder picker for the folder on screen; absent where nothing can be uploaded. */
    onaddfolder?: () => void
  } = $props()

  let collapsed = $state(false)
  const s = $derived(snapshot.summary)
  const underWay = $derived(s.active > 0 || snapshot.preparing > 0)
  const notes = $derived(
    snapshot.batches
      .filter((b) => b.settled)
      .map((b) => ({ id: b.id, text: batchNote(b, snapshot.jobs) }))
      .filter((n): n is { id: string; text: string } => n.text !== null),
  )
  const percent = $derived(s.size > 0 ? Math.floor((s.loaded / s.size) * 100) : s.active > 0 ? 0 : 100)
</script>

{#if snapshot.jobs.length > 0 || snapshot.preparing > 0 || snapshot.refreshError}
  <section
    class="fixed right-4 bottom-4 z-40 flex max-h-[60vh] w-[22rem] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-lg border bg-popover text-sm text-popover-foreground shadow-lg"
    aria-label={m.drive_uploads_region()}
    data-testid="drive-upload-tray"
  >
    <header class="flex items-center gap-2 border-b px-3 py-2">
      <div class="min-w-0 flex-1">
        <p class="font-medium" role="status" data-testid="drive-upload-summary">
          {s.total > 0
            ? m.drive_uploads_summary({ done: s.done, total: s.total })
            : snapshot.preparing > 0
              ? m.drive_uploads_preparing()
              : m.drive_uploads_working()}
          {#if s.failed > 0}
            ·
            <span class="text-destructive">{m.drive_uploads_failed({ count: s.failed })}</span>
          {/if}
        </p>
        {#if s.active > 0}
          <progress
            class="mt-1 h-1.5 w-full accent-primary"
            max="100"
            value={percent}
            aria-label={m.drive_uploads_summary({ done: s.done, total: s.total })}
            data-testid="drive-upload-total-progress">{percent} %</progress
          >
        {/if}
      </div>
      {#if underWay}
        <button
          type="button"
          class="shrink-0 rounded px-2 py-1 text-[13px] text-muted-foreground hover:bg-muted hover:text-foreground"
          onclick={() => manager.cancelAll()}
          data-testid="drive-upload-cancel-all">{m.drive_uploads_cancel_all()}</button
        >
      {:else}
        <button
          type="button"
          class="rounded px-2 py-1 text-[13px] text-muted-foreground hover:bg-muted hover:text-foreground"
          onclick={() => manager.clearFinished()}
          data-testid="drive-upload-clear">{m.drive_uploads_clear()}</button
        >
      {/if}
      <button
        type="button"
        class="inline-flex size-7 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
        aria-expanded={!collapsed}
        aria-label={collapsed ? m.drive_uploads_show() : m.drive_uploads_hide()}
        title={collapsed ? m.drive_uploads_show() : m.drive_uploads_hide()}
        onclick={() => (collapsed = !collapsed)}
        data-testid="drive-upload-toggle"
      >
        {#if collapsed}<ChevronUpIcon class="size-4" aria-hidden="true" />{:else}<ChevronDownIcon
            class="size-4"
            aria-hidden="true"
          />{/if}
      </button>
    </header>
    {#if !collapsed}
      <div class="flex min-h-0 flex-col overflow-y-auto">
        {#if snapshot.refreshError}
          <p class="border-b px-3 py-2 text-destructive" role="alert" data-testid="drive-upload-refresh-error">
            {snapshot.refreshError}
          </p>
        {/if}
        {#each notes as note (note.id)}
          <p class="border-b px-3 py-2" data-testid="drive-upload-note">{note.text}</p>
        {/each}
        <ul class="flex flex-col" aria-label={m.drive_uploads_region()}>
          {#each snapshot.jobs as job (job.id)}
            <li
              class="flex items-center gap-2 border-b px-3 py-2 last:border-0"
              data-testid="drive-upload-job"
              data-status={job.status}
              data-name={job.name}
            >
              <div class="min-w-0 flex-1">
                <p class="truncate" title={job.path}>{job.path}</p>
                {#if job.status === 'uploading'}
                  <progress
                    class="h-1 w-full accent-primary"
                    max={Math.max(job.size, 1)}
                    value={job.loaded}
                    aria-label={job.name}>{jobStatusText(job)}</progress
                  >
                {/if}
                <p
                  class="text-[13px] {job.status === 'failed' ? 'text-destructive' : 'text-muted-foreground'}"
                  data-testid="drive-upload-job-status"
                >
                  {jobStatusText(job)}
                </p>
              </div>
              {#if job.status === 'done'}
                <CheckIcon class="size-4 shrink-0 text-primary" aria-hidden="true" />
              {/if}
              {#if (job.status === 'failed' || job.status === 'cancelled') && job.retryable}
                <button
                  type="button"
                  class="inline-flex size-7 shrink-0 items-center justify-center rounded hover:bg-muted"
                  aria-label={m.drive_upload_retry_named({ name: job.name })}
                  title={m.drive_upload_retry()}
                  onclick={() => manager.retry(job.id)}
                  data-testid="drive-upload-retry"
                >
                  <RotateCwIcon class="size-4" aria-hidden="true" />
                </button>
              {/if}
              {#if job.status === 'queued' || job.status === 'uploading' || job.status === 'asking'}
                <button
                  type="button"
                  class="inline-flex size-7 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                  aria-label={m.drive_upload_cancel_named({ name: job.name })}
                  title={m.drive_upload_cancel()}
                  onclick={() => manager.cancel(job.id)}
                  data-testid="drive-upload-cancel"
                >
                  <XIcon class="size-4" aria-hidden="true" />
                </button>
              {/if}
            </li>
          {/each}
        </ul>
      </div>
      {#if onaddfolder}
        <footer class="border-t px-3 py-1.5">
          <button
            type="button"
            class="-mx-1 inline-flex items-center gap-2 rounded px-1 py-1 text-[13px] text-muted-foreground hover:bg-muted hover:text-foreground"
            title={m.drive_upload_folders_hint()}
            onclick={onaddfolder}
            data-testid="drive-upload-add-folder"
          >
            <FolderUpIcon class="size-4" aria-hidden="true" />
            {m.drive_uploads_add_folder()}
          </button>
        </footer>
      {/if}
    {/if}
  </section>
{/if}

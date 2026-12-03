<script lang="ts">
  import ArchiveIcon from '@lucide/svelte/icons/archive'
  import { invalidateAll } from '$app/navigation'
  import { resolve } from '$app/paths'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import { driveApi, type Crumb, type DriveItem } from '$lib/drive/api'
  import { driveShownError } from '$lib/drive/shown-error'
  import type { ShownError } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * On an opened file or folder: says when it is archived (or sits inside an
   * archived folder) and, for those who may edit, offers Unarchive. Nothing
   * shows for an item in everyday use.
   */
  let {
    item,
    archivedIn,
    canEdit,
  }: {
    item: Pick<DriveItem, 'type' | 'id' | 'name' | 'archivedAt'>
    /** The archived folder it sits inside, if any. */
    archivedIn: Crumb | null
    canEdit: boolean
  } = $props()

  let error = $state<ShownError | null>(null)
  let busy = $state(false)
  const when = (d: string | Date) =>
    new Date(d).toLocaleDateString(undefined, { dateStyle: 'medium' })

  async function unarchive() {
    error = null
    busy = true
    try {
      await driveApi.unarchive(item)
      await invalidateAll()
    } catch (err) {
      error = driveShownError(err)
    } finally {
      busy = false
    }
  }

  /** The "inside an archived folder" sentence, split around where the folder link goes. */
  const LINK = '\u0000'
  const insideParts = () =>
    (item.type === 'folder'
      ? m.drive_archive_banner_inside_folder({ folder: LINK })
      : m.drive_archive_banner_inside_file({ folder: LINK })
    ).split(LINK)
</script>

{#if item.archivedAt || archivedIn}
  <div
    class="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-muted/40 px-4 py-2 text-sm sm:px-6"
    role="status"
    data-testid="drive-archive-banner"
  >
    <ArchiveIcon class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    {#if item.archivedAt}
      <span class="min-w-0 flex-1"
        >{m.drive_archive_banner_archived_on({ date: when(item.archivedAt) })}</span
      >
      {#if canEdit}
        <Button
          size="sm"
          variant="outline"
          class="h-7"
          onclick={unarchive}
          disabled={busy}
          data-testid="drive-banner-unarchive">{m.drive_archive_banner_unarchive()}</Button
        >
      {/if}
    {:else if archivedIn}
      <span class="min-w-0 flex-1"
        >{insideParts()[0]}<a
          class="underline-offset-2 hover:underline"
          href={resolve(`/drive/folder/${archivedIn.id}`)}
          >{m.drive_archive_banner_folder_quoted({ name: archivedIn.name })}</a
        >{insideParts()[1]}</span
      >
    {/if}
    {#if error}
      <ErrorNotice
        class="w-full"
        error={error.error}
        agent={error.agent}
        attempted={item.type === 'folder'
          ? m.drive_archive_banner_attempted_folder({ name: item.name })
          : m.drive_archive_banner_attempted_file({ name: item.name })}
      />
    {/if}
  </div>
{/if}

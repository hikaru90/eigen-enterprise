<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- the download href is an API path, not a page */
  import ArchiveIcon from '@lucide/svelte/icons/archive'
  import ArchiveRestoreIcon from '@lucide/svelte/icons/archive-restore'
  import DownloadIcon from '@lucide/svelte/icons/download'
  import FolderInputIcon from '@lucide/svelte/icons/folder-input'
  import PencilIcon from '@lucide/svelte/icons/pencil'
  import RotateCcwIcon from '@lucide/svelte/icons/rotate-ccw'
  import Share2Icon from '@lucide/svelte/icons/share-2'
  import TrashIcon from '@lucide/svelte/icons/trash'
  import XIcon from '@lucide/svelte/icons/x'
  import { driveApi, type DriveItem, type Unarchived } from '$lib/drive/api'
  import { m } from '$lib/paraglide/messages.js'
  import MoveDialog from './move-dialog.svelte'
  import NameDialog from './name-dialog.svelte'
  import ShareDialog from './share-dialog.svelte'

  /**
   * A row's actions: only what the person may do is offered (the server
   * decides again). Archive for what they may edit; an archived item (in
   * search results) offers Unarchive instead.
   */
  let {
    item,
    trashView = false,
    run,
  }: {
    item: DriveItem & { canEdit?: boolean; canManage?: boolean }
    trashView?: boolean
    run: <T>(act: () => Promise<T>, ok?: string | ((out: T) => string)) => Promise<void>
  } = $props()

  const unarchivedNotice = (out: Unarchived) =>
    out.stillIn
      ? m.drive_action_unarchived_still_in({ name: item.name, folder: out.stillIn.name })
      : m.drive_action_unarchived({ name: item.name })

  let renaming = $state(false)
  let moving = $state(false)
  let sharing = $state(false)
  const btn = 'inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground'
</script>

<span class="inline-flex items-center gap-0.5" data-testid="drive-actions">
  {#if trashView}
    <button class={btn} title={m.drive_action_restore()} aria-label={m.drive_action_restore_named({ name: item.name })} data-testid="drive-restore" onclick={() => run(() => driveApi.restore(item), m.drive_action_restored({ name: item.name }))}>
      <RotateCcwIcon class="size-4" />
    </button>
    {#if item.canManage}
      <button
        class={btn}
        title={m.drive_action_delete_forever()}
        aria-label={m.drive_action_delete_forever_named({ name: item.name })}
        data-testid="drive-delete-forever"
        onclick={() => {
          if (confirm(m.drive_action_delete_forever_confirm({ name: item.name }))) void run(() => driveApi.deleteForever(item), m.drive_action_deleted_forever({ name: item.name }))
        }}
      >
        <XIcon class="size-4" />
      </button>
    {/if}
  {:else}
    {#if item.type === 'file'}
      <a class={btn} title={m.drive_action_download()} aria-label={m.drive_action_download_named({ name: item.name })} href={`/api/drive/files/${item.id}/content?download=1`} data-testid="drive-download" download>
        <DownloadIcon class="size-4" />
      </a>
    {/if}
    {#if item.canEdit}
      <button class={btn} title={m.drive_action_rename()} aria-label={m.drive_action_rename_named({ name: item.name })} data-testid="drive-rename" onclick={() => (renaming = true)}>
        <PencilIcon class="size-4" />
      </button>
      <button class={btn} title={m.drive_action_move()} aria-label={m.drive_action_move_named({ name: item.name })} data-testid="drive-move" onclick={() => (moving = true)}>
        <FolderInputIcon class="size-4" />
      </button>
    {/if}
    {#if item.canManage}
      <button class={btn} title={m.drive_action_share()} aria-label={m.drive_action_share_named({ name: item.name })} data-testid="drive-share" onclick={() => (sharing = true)}>
        <Share2Icon class="size-4" />
      </button>
    {/if}
    {#if item.canEdit}
      {#if item.archivedAt}
        <button class={btn} title={m.drive_action_unarchive()} aria-label={m.drive_action_unarchive_named({ name: item.name })} data-testid="drive-unarchive" onclick={() => run(() => driveApi.unarchive(item), unarchivedNotice)}>
          <ArchiveRestoreIcon class="size-4" />
        </button>
      {:else}
        <button
          class={btn}
          title={m.drive_action_archive_hint()}
          aria-label={m.drive_action_archive_named({ name: item.name })}
          data-testid="drive-archive"
          onclick={() => run(() => driveApi.archive(item), m.drive_action_archived({ name: item.name }))}
        >
          <ArchiveIcon class="size-4" />
        </button>
      {/if}
      <button class={btn} title={m.drive_action_trash()} aria-label={m.drive_action_trash_named({ name: item.name })} data-testid="drive-trash" onclick={() => run(() => driveApi.trash(item), m.drive_action_trashed({ name: item.name }))}>
        <TrashIcon class="size-4" />
      </button>
    {/if}
  {/if}
</span>

{#if renaming}
  <NameDialog
    title={item.type === 'folder' ? m.drive_action_rename_folder_title() : m.drive_action_rename_file_title()}
    label={m.drive_action_new_name()}
    initial={item.name}
    submit={(name) => run(() => driveApi.rename(item, name), m.drive_action_renamed({ name }))}
    onclose={() => (renaming = false)}
  />
{/if}
{#if moving}
  <MoveDialog {item} submit={(folderId) => run(() => driveApi.move(item, folderId), m.drive_action_moved({ name: item.name }))} onclose={() => (moving = false)} />
{/if}
{#if sharing}
  <ShareDialog {item} onclose={() => (sharing = false)} />
{/if}

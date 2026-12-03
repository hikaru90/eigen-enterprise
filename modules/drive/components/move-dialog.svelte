<script lang="ts">
  import FolderIcon from '@lucide/svelte/icons/folder'
  import { onMount } from 'svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import * as Dialog from '$lib/components/ui/dialog'
  import { driveApi, type DriveItem } from '$lib/drive/api'
  import { driveShownError } from '$lib/drive/shown-error'
  import type { ShownError } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'

  /** Pick a target folder: walk My drive's folders, move here — one item (a row) or several (a selection). */
  let {
    item,
    items,
    submit,
    onclose,
  }: {
    item?: DriveItem
    items?: DriveItem[]
    submit: (folderId: string | null) => Promise<void>
    onclose: () => void
  } = $props()

  const moving = $derived(items ?? (item ? [item] : []))
  /** A folder being moved is no target (nor anything shown inside it). */
  const movingFolders = $derived(
    new Set(moving.filter((i) => i.type === 'folder').map((i) => i.id)),
  )

  let open = $state(true)
  let at = $state<string | null>(null)
  let path = $state<Array<{ id: string; name: string }>>([])
  let folders = $state<DriveItem[]>([])
  let canEdit = $state(true)
  let error = $state<ShownError | null>(null)

  async function go(id: string | null) {
    error = null
    try {
      const out = await driveApi.listFolder(id)
      at = id
      path = out.path
      canEdit = out.canEdit
      folders = out.items.filter((i) => i.type === 'folder' && !movingFolders.has(i.id))
    } catch (err) {
      error = driveShownError(err)
    }
  }
  onMount(() => {
    void go(null)
  })

  function close() {
    open = false
    onclose()
  }
</script>

<Dialog.Root
  bind:open
  onOpenChange={(o) => {
    if (!o) onclose()
  }}
>
  <Dialog.Content class="max-w-md grid-cols-[minmax(0,1fr)]" data-testid="drive-move-dialog">
    <Dialog.Header>
      <Dialog.Title
        >{moving.length === 1
          ? m.drive_move_one_title({ name: moving[0]!.name })
          : m.drive_move_many_title({ count: moving.length })}</Dialog.Title
      >
      <Dialog.Description
        >{moving.length === 1 ? m.drive_move_choose_one() : m.drive_move_choose_many()}</Dialog.Description
      >
    </Dialog.Header>
    <nav class="flex flex-wrap gap-1 text-sm" aria-label={m.drive_move_path_label()}>
      <button class="text-muted-foreground hover:text-foreground" onclick={() => go(null)}
        >{m.drive_move_my_drive()}</button
      >
      {#each path as c (c.id)}
        <span class="text-muted-foreground">/</span>
        <button class="hover:text-foreground" onclick={() => go(c.id)}>{c.name}</button>
      {/each}
    </nav>
    <ul class="max-h-64 overflow-y-auto rounded-md border text-sm">
      {#each folders as f (f.id)}
        <li>
          <button
            class="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-muted"
            onclick={() => go(f.id)}
            data-testid="drive-move-folder"
          >
            <FolderIcon class="size-4 text-muted-foreground" />{f.name}
          </button>
        </li>
      {:else}
        <li class="px-3 py-4 text-muted-foreground">{m.drive_move_no_folders()}</li>
      {/each}
    </ul>
    {#if error}<ErrorNotice
        error={error.error}
        agent={error.agent}
        attempted={m.drive_move_attempted()}
      />{/if}
    <Dialog.Footer>
      <Button variant="outline" onclick={close}>{m.drive_dialog_cancel()}</Button>
      <Button
        disabled={!canEdit}
        data-testid="drive-move-here"
        onclick={async () => {
          await submit(at)
          close()
        }}>{m.drive_move_here()}</Button
      >
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>

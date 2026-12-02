<script lang="ts">
  import Lock from '@lucide/svelte/icons/lock'
  import { onMount } from 'svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import type { ShownError } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'
  import type { AttachmentDto } from '$lib/ports/messages'
  import { fileKind, type FileLinkAccess } from './composer'
  import FileKindIcon from './file-kind-icon.svelte'
  import { MessagesRequestError, shownFailure } from './view'

  async function defaultLoadAccess(messageId: string, fileId: string): Promise<FileLinkAccess> {
    const res = await fetch(`/api/messages/messages/${encodeURIComponent(messageId)}/file-access`)
    const body = (await res.json().catch(() => ({}))) as { files?: FileLinkAccess[] }
    if (!res.ok) throw new MessagesRequestError(body, `request failed (${res.status})`)
    const hit = body.files?.find((f) => f.fileId === fileId)
    if (!hit) throw new Error('the message no longer shares this file')
    return hit
  }

  /** Drive sharing (drive.share_many): adds view access for these people, removes nobody's. */
  async function defaultShare(fileId: string, userIds: string[]): Promise<void> {
    const res = await fetch('/api/drive/batch/share', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        items: [{ type: 'file', id: fileId }],
        grants: userIds.map((userId) => ({ subject: { kind: 'user', userId }, level: 'view' })),
      }),
    })
    const body = (await res.json().catch(() => ({}))) as { errors?: Array<{ error?: string }> }
    if (!res.ok) throw new MessagesRequestError(body, `request failed (${res.status})`)
    if (body.errors && body.errors.length > 0) throw new Error(body.errors[0]?.error ?? 'the file could not be shared')
  }

  /**
   * A Drive file shared as a link in a message (Contribute 80e2808a): an in-app card with the
   * file's name and type. Who may open it stays the Drive's: a reader who may not sees that (and
   * whom to ask) instead of a link; the sharer sees which members may not, and can share it with
   * them — only on their click, never silently (messages.file_access, drive.share_many).
   */
  let {
    file,
    messageId,
    authorName,
    href,
    loadAccess = (fileId: string) => defaultLoadAccess(messageId, fileId),
    share = defaultShare,
  }: {
    file: AttachmentDto
    messageId: string
    authorName: string
    href: string
    loadAccess?: (fileId: string) => Promise<FileLinkAccess>
    share?: (fileId: string, userIds: string[]) => Promise<void>
  } = $props()

  let access = $state<FileLinkAccess | null>(null)
  let error = $state<ShownError | null>(null)
  let sharing = $state(false)
  let shared = $state(false)

  async function refresh() {
    try {
      access = await loadAccess(file.fileId)
      error = null
    } catch (err) {
      error = shownFailure(err)
    }
  }

  onMount(() => {
    void refresh()
  })

  async function shareWithThem() {
    if (!access) return
    sharing = true
    try {
      await share(file.fileId, access.membersWithoutAccess.map((p) => p.id))
      shared = true
      await refresh()
    } catch (err) {
      error = shownFailure(err)
    } finally {
      sharing = false
    }
  }

  const canOpen = $derived(access?.canOpen ?? null)
  const others = $derived(access?.membersWithoutAccess ?? [])
</script>

<div
  class="max-w-80 rounded-lg border border-border bg-card text-sm"
  data-testid="file-link-card"
  data-file-id={file.fileId}
  data-kind={fileKind(file.mime)}
  data-can-open={canOpen === null ? 'unknown' : String(canOpen)}
>
  {#if canOpen === false}
    <div class="flex items-center gap-2.5 px-3 py-2 text-muted-foreground">
      <Lock class="size-4 shrink-0" aria-hidden="true" />
      <span class="min-w-0">
        <span class="block truncate font-medium text-foreground">{file.name}</span>
        <span class="block text-xs" data-testid="file-link-no-access">{m.messages_file_link_cannot_open({ name: authorName })}</span>
      </span>
    </div>
  {:else}
    <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- href is the row's fileHref(): resolve() plus an optional ?from= query string -->
    <a class="flex items-center gap-2.5 rounded-lg px-3 py-2 hover:bg-foreground/[0.03]" {href} data-testid="file-link-open">
      <FileKindIcon mime={file.mime} class="size-5 shrink-0 text-primary" />
      <span class="min-w-0">
        <span class="block truncate font-medium">{file.name}</span>
        <span class="block text-xs text-muted-foreground">{m.messages_file_link_kind()}</span>
      </span>
    </a>
  {/if}
  {#if others.length > 0}
    <div class="flex flex-wrap items-center gap-2 border-t border-border px-3 py-2 text-xs">
      <span class="text-muted-foreground" data-testid="file-link-others"
        >{m.messages_file_link_others_cannot({ names: others.map((p) => p.name).join(', ') })}</span
      >
      <button
        type="button"
        class="rounded-md border border-border px-2 py-0.5 font-medium hover:bg-foreground/[0.04] disabled:opacity-60"
        disabled={sharing}
        data-testid="file-link-share"
        onclick={shareWithThem}>{sharing ? m.messages_file_link_sharing() : m.messages_file_link_share_them()}</button
      >
    </div>
  {:else if shared}
    <p class="border-t border-border px-3 py-2 text-xs text-muted-foreground" role="status" data-testid="file-link-shared">
      {m.messages_file_link_shared()}
    </p>
  {/if}
  {#if error}
    <ErrorNotice class="px-3 pb-2 text-xs" error={error.error} agent={error.agent} attempted="Checking who may open a shared file" />
  {/if}
</div>

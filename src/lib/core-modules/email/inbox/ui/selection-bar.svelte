<script lang="ts">
  import type { Folder } from '../types'
  import type { LabelView, MessageListItem } from '../view'
  import type { SubmitFunction } from '@sveltejs/kit'
  import Archive from '@lucide/svelte/icons/archive'
  import Check from '@lucide/svelte/icons/check'
  import Inbox from '@lucide/svelte/icons/inbox'
  import Mail from '@lucide/svelte/icons/mail'
  import MailOpen from '@lucide/svelte/icons/mail-open'
  import ShieldAlert from '@lucide/svelte/icons/shield-alert'
  import Star from '@lucide/svelte/icons/star'
  import Tag from '@lucide/svelte/icons/tag'
  import Trash from '@lucide/svelte/icons/trash-2'
  import X from '@lucide/svelte/icons/x'
  import { enhance } from '$app/forms'
  import { Button, buttonVariants } from '$lib/components/ui/button'
  import { m } from '$lib/paraglide/messages.js'
  import { labelDot, moveActions } from './display'

  /**
   * The bar over the inbox list while mails are selected (?/bulk, the tool
   * email.mail_update_many): how many, read/unread, star, label, and the moves
   * the folder offers (the reader's own: moveActions). Read and star flip by
   * what is selected: any unread → Mark read; all starred → Unstar; a label
   * every selected mail has → comes off, otherwise goes on. In Trash, "Delete
   * forever" posts the same selection to ?/deleteForever (email.mail_delete_forever).
   */
  let {
    items,
    labels,
    folder,
    busy = false,
    submit,
    onclear,
  }: {
    items: MessageListItem[]
    labels: LabelView[]
    /** The folder shown; Starred and label views (across folders) offer the inbox's moves. */
    folder: Folder | null
    busy?: boolean
    submit: SubmitFunction
    onclear: () => void
  } = $props()

  const anyUnread = $derived(items.some((i) => i.unread))
  const allStarred = $derived(items.length > 0 && items.every((i) => i.starred))
  const moves = $derived(moveActions(folder ?? 'inbox'))
  const MOVE_ICON = { inbox: Inbox, archive: Archive, spam: ShieldAlert, trash: Trash } as const
  const allHave = (labelId: string) => items.every((i) => i.labelIds.includes(labelId))

  function closeMenu(event: MouseEvent) {
    ;(event.currentTarget as HTMLElement).closest('details')?.removeAttribute('open')
  }

  // The bulk actions are the shared outline Button at xs (a dense toolbar over the list, owner
  // 2026-12-20); delete-forever is the destructive variant. The label menu's <summary> cannot be a
  // component, so it takes the same variant classes.
</script>

<form
  method="POST"
  action="?/bulk"
  use:enhance={submit}
  class="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1.5"
  role="toolbar"
  aria-label={m.email_inbox_selection_toolbar()}
  data-testid="inbox-selection-bar"
>
  {#each items as i (i.id)}<input type="hidden" name="messageId" value={i.id} />{/each}
  <span class="text-[13px] font-medium tabular-nums" role="status" data-testid="inbox-selection-count"
    >{m.email_inbox_selected_count({ count: items.length })}</span
  >
  <span class="flex flex-wrap items-center gap-1">
    <Button
      variant="outline"
      size="xs"
      type="submit"
      name="do"
      value={anyUnread ? 'read' : 'unread'}
      disabled={busy}
      data-testid="inbox-bulk-read"
    >
      {#if anyUnread}<MailOpen class="size-3.5" aria-hidden="true" />{m.email_inbox_mark_read()}{:else}<Mail
          class="size-3.5"
          aria-hidden="true"
        />{m.email_inbox_mark_unread()}{/if}
    </Button>
    <Button
      variant="outline"
      size="xs"
      type="submit"
      name="do"
      value={allStarred ? 'unstar' : 'star'}
      disabled={busy}
      data-testid="inbox-bulk-star"
      ><Star class="size-3.5" aria-hidden="true" />{allStarred ? m.email_inbox_unstar() : m.email_inbox_star()}</Button
    >
    {#if labels.length > 0}
      <details class="relative" data-testid="inbox-bulk-label">
        <summary
          class="{buttonVariants({ variant: 'outline', size: 'xs' })} list-none [&::-webkit-details-marker]:hidden"
          ><Tag class="size-3.5" aria-hidden="true" />{m.email_inbox_label()}</summary
        >
        <div class="absolute top-7 left-0 z-20 w-56 rounded-lg border border-border bg-popover p-1 shadow-md">
          {#each labels as l (l.id)}
            {@const on = allHave(l.id)}
            <button
              type="submit"
              name="do"
              value={on ? `unlabel:${l.id}` : `label:${l.id}`}
              role="menuitemcheckbox"
              aria-checked={on}
              disabled={busy}
              onclick={closeMenu}
              class="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] outline-none hover:bg-muted focus-visible:bg-muted"
              data-testid={`inbox-bulk-label-${l.id}`}
            >
              <span class="size-2.5 shrink-0 rounded-full" style:background={labelDot(l.color)} aria-hidden="true"
              ></span>
              <span class="min-w-0 flex-1 truncate">{l.name}</span>
              {#if on}<Check class="size-3.5" aria-hidden="true" />{/if}
            </button>
          {/each}
        </div>
      </details>
    {/if}
    {#each moves as move (move.folder)}
      {@const Icon = MOVE_ICON[move.folder]}
      <Button
        variant="outline"
        size="xs"
        type="submit"
        name="do"
        value={move.folder}
        disabled={busy}
        data-testid={`inbox-bulk-${move.folder}`}><Icon class="size-3.5" aria-hidden="true" />{move.label}</Button
      >
    {/each}
    {#if folder === 'trash'}
      <Button
        variant="destructive"
        size="xs"
        type="submit"
        formaction="?/deleteForever"
        disabled={busy}
        onclick={(event) => {
          if (!confirm(m.email_inbox_delete_forever_confirm({ count: items.length }))) event.preventDefault()
        }}
        data-testid="inbox-bulk-delete-forever"><Trash class="size-3.5" aria-hidden="true" />{m.email_inbox_delete_forever()}</Button
      >
    {/if}
  </span>
  <Button
    variant="ghost"
    size="icon-xs"
    class="ml-auto text-muted-foreground"
    aria-label={m.email_inbox_selection_clear()}
    title={m.email_inbox_selection_clear()}
    data-testid="inbox-selection-clear"
    onclick={onclear}
  >
    <X class="size-4" aria-hidden="true" />
  </Button>
</form>

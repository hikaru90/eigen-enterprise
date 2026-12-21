<script lang="ts">
  import type { Folder } from '../types'
  import type { LabelView, MessageListItem } from '../view'
  import type { SubmitFunction } from '@sveltejs/kit'
  import Archive from '@lucide/svelte/icons/archive'
  import Inbox from '@lucide/svelte/icons/inbox'
  import Mail from '@lucide/svelte/icons/mail'
  import MailOpen from '@lucide/svelte/icons/mail-open'
  import ShieldAlert from '@lucide/svelte/icons/shield-alert'
  import Star from '@lucide/svelte/icons/star'
  import Tag from '@lucide/svelte/icons/tag'
  import Trash from '@lucide/svelte/icons/trash-2'
  import X from '@lucide/svelte/icons/x'
  import { enhance } from '$app/forms'
  import { Button } from '$lib/components/ui/button'
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu'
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

  // The label menu lives in a portal, outside this form: a pick submits the form through the hidden
  // `do` submitter below, carrying label:<id> or unlabel:<id> like the other buttons' values.
  let labelSubmitter = $state<HTMLButtonElement | null>(null)
  function pickLabel(labelId: string, on: boolean) {
    if (!labelSubmitter) return
    labelSubmitter.value = on ? `unlabel:${labelId}` : `label:${labelId}`
    labelSubmitter.form?.requestSubmit(labelSubmitter)
  }

  // The bulk actions are the shared outline Button at xs (a dense toolbar over the list, owner
  // 2026-12-20); delete-forever is the destructive variant.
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
      <button type="submit" name="do" value="" hidden tabindex="-1" bind:this={labelSubmitter}></button>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}
            <Button {...props} variant="outline" size="xs" disabled={busy} data-testid="inbox-bulk-label"
              ><Tag class="size-3.5" aria-hidden="true" />{m.email_inbox_label()}</Button
            >
          {/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content class="w-56">
          {#each labels as l (l.id)}
            {@const on = allHave(l.id)}
            <DropdownMenu.CheckboxItem
              checked={on}
              closeOnSelect
              disabled={busy}
              data-testid={`inbox-bulk-label-${l.id}`}
              onSelect={() => pickLabel(l.id, on)}
            >
              <span class="size-2.5 shrink-0 rounded-full" style:background={labelDot(l.color)} aria-hidden="true"
              ></span>
              <span class="min-w-0 flex-1 truncate">{l.name}</span>
            </DropdownMenu.CheckboxItem>
          {/each}
        </DropdownMenu.Content>
      </DropdownMenu.Root>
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

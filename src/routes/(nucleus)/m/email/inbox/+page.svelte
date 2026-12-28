<script lang="ts">
  import PillTabs from '$lib/components/page/pill-tabs.svelte'
  import { Heading } from '$lib/components/ui/typography'
  import { SearchField } from '$lib/components/ui/search-field'
  /* eslint-disable svelte/no-navigation-without-resolve -- every href and goto target is built by inboxHref() on resolve('/m/email/inbox') */
  import type { SavedDraft } from '../../../../../lib/core-modules/email/inbox/send'
  import type { Folder } from '../../../../../lib/core-modules/email/inbox/types'
  import type { DraftSaveError, DraftSaveResult } from '../../../../../lib/core-modules/email/inbox/ui/draft-saver'
  import type { DraftListItem, MessageListItem } from '../../../../../lib/core-modules/email/inbox/view'
  import type { PageProps } from './$types'
  import type { SubmitFunction } from '@sveltejs/kit'
  import PenLine from '@lucide/svelte/icons/pen-line'
  import Signature from '@lucide/svelte/icons/signature'
  import Tag from '@lucide/svelte/icons/tag'
  import { onDestroy, onMount, tick } from 'svelte'
  import { deserialize, enhance } from '$app/forms'
  import { afterNavigate, goto, invalidate } from '$app/navigation'
  import { resolve } from '$app/paths'
  import { navigating } from '$app/state'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import ModuleEmbed from '$lib/components/module-embed.svelte'
  import { Button, buttonVariants } from '$lib/components/ui/button'
  import { Checkbox } from '$lib/components/ui/checkbox'
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu'
  import { Input } from '$lib/components/ui/input'
  import { NativeSelect } from '$lib/components/ui/native-select'
  import { shownErrorOf, type ShownError } from '$lib/errors/agent-report'
  import { ResumableStream } from '$lib/messages/resumable-stream'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'
  import ComposeForm from '../../../../../lib/core-modules/email/inbox/ui/compose-form.svelte'
  import { FOLDER_NAMES, labelDot } from '../../../../../lib/core-modules/email/inbox/ui/display'
  import DraftList from '../../../../../lib/core-modules/email/inbox/ui/draft-list.svelte'
  import FolderNav from '../../../../../lib/core-modules/email/inbox/ui/folder-nav.svelte'
  import InboxPanes from '../../../../../lib/core-modules/email/inbox/ui/inbox-panes.svelte'
  import MailReader from '../../../../../lib/core-modules/email/inbox/ui/mail-reader.svelte'
  import MessageList from '../../../../../lib/core-modules/email/inbox/ui/message-list.svelte'
  import SelectionBar from '../../../../../lib/core-modules/email/inbox/ui/selection-bar.svelte'
  import SignatureDialog from '../../../../../lib/core-modules/email/inbox/ui/signature-dialog.svelte'
  import { inboxHref, type InboxState } from '../../../../../lib/core-modules/email/inbox/url'
  import { INBOX_DEPENDENCY } from './dependency'

  /**
   * Email › Inbox (plan/email-inbox.md §4, S4): mailbox switcher, folders,
   * one folder's mail, the open thread. The URL holds the state. Opening a
   * mail marks it read with an explicit POST from the click (or, for a mail
   * opened by link, once on mount). New mail arrives over the live stream,
   * which only says which mailbox changed; the page then reloads its data.
   */
  let { data }: PageProps = $props()

  const base = resolve('/m/email/inbox')
  let busy = $state(false)
  let actionError = $state<ShownError | null>(null)
  let live = $state<'connecting' | 'live' | 'reconnecting'>('connecting')
  let reader: ReturnType<typeof MailReader> | undefined = $state()
  let sending = $state(false)
  let sendError = $state<ShownError | null>(null)

  const inbox = $derived(data.inbox)
  /** Where the list is: a folder, Starred, or a label (with its search, filter and sort). */
  const place = $derived<Partial<InboxState>>(
    inbox
      ? {
          box: inbox.box.id,
          ...(inbox.folder ? { folder: inbox.folder } : {}),
          ...(inbox.view ? { view: inbox.view } : {}),
          ...(inbox.label ? { label: inbox.label.id } : {}),
          sort: inbox.sort,
        }
      : {},
  )
  const here = $derived<Partial<InboxState>>(
    inbox ? { ...place, q: inbox.q, filter: inbox.filter } : {},
  )
  const folderLabel = $derived(
    !inbox
      ? ''
      : inbox.label
        ? inbox.label.name
        : inbox.view === 'starred'
          ? m.email_inbox_starred()
          : inbox.view === 'drafts'
            ? m.email_drafts()
          : FOLDER_NAMES[inbox.folder ?? 'inbox'](),
  )
  const listHref = $derived(inboxHref(base, here))
  const emptyText = $derived(
    inbox?.q
      ? inbox.filter === 'unread'
        ? m.email_inbox_empty_search_unread({ place: folderLabel, query: inbox.q })
        : m.email_inbox_empty_search({ place: folderLabel, query: inbox.q })
      : inbox?.filter === 'unread'
        ? m.email_inbox_empty_unread({ place: folderLabel })
        : inbox?.filter === 'attachments'
          ? m.email_inbox_empty_attachments({ place: folderLabel })
          : inbox?.view === 'starred'
            ? m.email_inbox_empty_starred()
            : inbox?.label
              ? m.email_inbox_empty_label({ label: inbox.label.name })
              : inbox?.folder === 'inbox'
                ? m.email_inbox_empty_inbox()
                : m.email_inbox_empty_folder({ place: folderLabel }),
  )
  const currentPlace = $derived(
    !inbox
      ? ({ kind: 'folder', folder: 'inbox' } as const)
      : inbox.label
        ? ({ kind: 'label', labelId: inbox.label.id } as const)
        : inbox.view === 'starred'
          ? ({ kind: 'starred' } as const)
          : inbox.view === 'drafts'
            ? ({ kind: 'drafts' } as const)
          : ({ kind: 'folder', folder: inbox.folder ?? 'inbox' } as const),
  )

  const folderHref = (folder: Folder) =>
    inboxHref(base, { box: inbox?.box.id, folder, sort: inbox?.sort })
  const starredHref = $derived(
    inboxHref(base, { box: inbox?.box.id, view: 'starred', sort: inbox?.sort }),
  )
  const draftsHref = $derived(inboxHref(base, { box: inbox?.box.id, view: 'drafts' }))
  /** A reply's draft opens over the mail it answers. */
  const draftHref = (d: DraftListItem) =>
    inboxHref(base, { box: inbox?.box.id, view: 'drafts', m: d.parentId, draft: d.id })
  const labelHref = (id: string) =>
    inboxHref(base, { box: inbox?.box.id, label: id, sort: inbox?.sort })
  const filterHref = (filter: 'unread' | 'attachments' | null) =>
    inboxHref(base, { ...place, q: inbox?.q, filter })
  const sortHref = (sort: 'oldest' | null) => inboxHref(base, { ...here, sort })
  const readerLabels = $derived(
    inbox ? inbox.labels.filter((l) => inbox.readerLabelIds.includes(l.id)) : [],
  )
  /** Places for the phone-width picker (the sidebar is hidden there). */
  const places = $derived(
    inbox
      ? [
          ...inbox.folders
            .filter((f) => f.folder === 'inbox')
            .map((f) => ({
              href: folderHref(f.folder),
              label:
                f.unread > 0
                  ? m.email_inbox_place_unread({ place: FOLDER_NAMES[f.folder](), count: f.unread })
                  : FOLDER_NAMES[f.folder](),
              here: currentPlace.kind === 'folder' && currentPlace.folder === f.folder,
            })),
          { href: starredHref, label: m.email_inbox_starred(), here: currentPlace.kind === 'starred' },
          {
            href: draftsHref,
            label:
              inbox.draftCount > 0
                ? m.email_drafts_count({ count: inbox.draftCount })
                : m.email_drafts(),
            here: currentPlace.kind === 'drafts',
          },
          ...inbox.folders
            .filter((f) => f.folder !== 'inbox')
            .map((f) => ({
              href: folderHref(f.folder),
              label: FOLDER_NAMES[f.folder](),
              here: currentPlace.kind === 'folder' && currentPlace.folder === f.folder,
            })),
          ...inbox.labels.map((l) => ({
            href: labelHref(l.id),
            label: m.email_inbox_place_label({ name: l.name }),
            here: currentPlace.kind === 'label' && currentPlace.labelId === l.id,
          })),
        ]
      : [],
  )
  /** A mailbox in the picker, with what is unread in its Inbox: the sidebar's Email number adds up all of them. */
  function boxLabel(b: { address: string; kind: string; unread: number }): string {
    const name = b.kind === 'shared' ? m.email_inbox_box_shared({ address: b.address }) : b.address
    return b.unread > 0 ? m.email_inbox_box_unread({ address: name, count: b.unread }) : name
  }
  /** Unread in the mailboxes that are not open: why the sidebar still shows a number when this one is read. */
  const unreadElsewhere = $derived(
    inbox ? inbox.boxes.reduce((n, b) => (b.id === inbox.box.id ? n : n + b.unread), 0) : 0,
  )
  const newMailHref = $derived(inboxHref(base, { ...here, compose: 'new' }))
  /** Where Discard goes: the opened mail (a reply or forward), else the list. */
  const discardHref = $derived(
    inbox?.reader ? inboxHref(base, { ...here, m: inbox.reader.id }) : listHref,
  )
  const composeLinks = $derived(
    inbox?.reader && !inbox.box.disabled
      ? {
          reply: inboxHref(base, { ...here, m: inbox.reader.id, compose: 'reply' }),
          replyAll: inboxHref(base, { ...here, m: inbox.reader.id, compose: 'replyAll' }),
          forward: inboxHref(base, { ...here, m: inbox.reader.id, compose: 'forward' }),
        }
      : null,
  )
  /** One compose form per draft: a new mode or parent starts a fresh form; reloads of the same one keep what was typed. */
  let composeEpoch = $state(0)
  const composeKey = $derived(
    inbox?.compose?.saved
      ? `draft:${inbox.compose.saved.id}:${composeEpoch}`
      : inbox?.compose ? `${inbox.compose.mode}:${inbox.compose.parentId ?? ''}:${inbox.box.id}` : '',
  )
  const messageHref = (id: string) => inboxHref(base, { ...here, m: id })

  /** A form action's refusal: its sentence and agent report (the server's `{ error, agent }`). */
  function failureOf(data: unknown): ShownError {
    return (
      shownErrorOf(data) ?? {
        error: String((data as { error?: unknown } | undefined)?.error),
        agent: null,
      }
    )
  }

  /** A form action called from code (not a form): same endpoint and result shape as use:enhance. */
  async function post(action: 'read', messageId: string): Promise<ShownError | null> {
    const body = new FormData()
    body.set('messageId', messageId)
    const res = await fetch(`${base}?/${action}`, {
      method: 'POST',
      body,
      headers: { 'x-sveltekit-action': 'true' },
    })
    const result = deserialize(await res.text())
    if (result.type === 'success') return null
    if (result.type === 'failure') return failureOf(result.data)
    return { error: m.email_inbox_mark_read_failed({ status: res.status }), agent: null }
  }

  /** The compose form's draft calls: the same actions a form would post to. */
  async function postDraft(action: 'deleteDraft' | 'saveDraft', body: FormData) {
    const res = await fetch(`${base}?/${action}`, {
      method: 'POST',
      body,
      headers: { 'x-sveltekit-action': 'true' },
    })
    return deserialize(await res.text())
  }
  async function saveDraft(form: FormData): Promise<DraftSaveResult<SavedDraft>> {
    const result = await postDraft('saveDraft', form)
    if (result.type === 'success') return { kind: 'saved', draft: (result.data as { draft: SavedDraft }).draft }
    if (result.type !== 'failure') return { kind: 'failed', error: m.email_draft_save_failed(), agent: null }
    const code = (result.data as { code?: string } | undefined)?.code
    if (code === 'conflict') return { kind: 'conflict' }
    if (code === 'not_found' && form.get('draftId') !== '') return { kind: 'gone' }
    return { kind: 'failed', ...failureOf(result.data) }
  }
  async function discardDraft(draft: SavedDraft): Promise<DraftSaveError | null> {
    const body = new FormData()
    body.set('draftId', draft.id)
    body.set('draftVersion', String(draft.version))
    const result = await postDraft('deleteDraft', body)
    if (result.type === 'success') return null
    if (result.type === 'failure') return failureOf(result.data)
    return { error: m.email_draft_delete_failed(), agent: null }
  }
  let editingSignature = $state(false)
  async function saveSignature(mailboxId: string, text: string): Promise<ShownError | null> {
    const body = new FormData()
    body.set('mailboxId', mailboxId)
    body.set('text', text)
    const res = await fetch(`${base}?/saveSignature`, { method: 'POST', body, headers: { 'x-sveltekit-action': 'true' } })
    const result = deserialize(await res.text())
    if (result.type === 'success') return null
    if (result.type === 'failure') return failureOf(result.data)
    return { error: m.email_signature_save_failed(), agent: null }
  }
  async function openSavedDraft(draftId: string) {
    await goto(inboxHref(base, { ...here, m: inbox?.reader?.id, draft: draftId }), { invalidateAll: true })
    composeEpoch++
  }

  async function open(item: MessageListItem, event: MouseEvent) {
    event.preventDefault()
    actionError = null
    if (item.unread) actionError = await post('read', item.id)
    await goto(messageHref(item.id))
    await tick()
    reader?.focusHeading()
  }

  // ── selection (the list's checkboxes and the bar over it) ────────────────────
  let selectedIds = $state<string[]>([])
  /** The row a shift-click range starts from. */
  let anchorId: string | null = null
  /** Only what this page still lists counts (a reload or a move drops the rest). */
  const selectedItems = $derived(
    inbox ? inbox.messages.filter((msg) => selectedIds.includes(msg.id)) : [],
  )
  const pageSelection = $derived<'none' | 'some' | 'all'>(
    !inbox || selectedItems.length === 0
      ? 'none'
      : selectedItems.length === inbox.messages.length
        ? 'all'
        : 'some',
  )

  function toggle(item: MessageListItem, extend: boolean) {
    const on = !selectedIds.includes(item.id)
    const ids = inbox?.messages.map((msg) => msg.id) ?? []
    const from = anchorId ? ids.indexOf(anchorId) : -1
    const to = ids.indexOf(item.id)
    const range =
      extend && from !== -1 && to !== -1
        ? ids.slice(Math.min(from, to), Math.max(from, to) + 1)
        : [item.id]
    selectedIds = on
      ? [...new Set([...selectedIds, ...range])]
      : selectedIds.filter((id) => !range.includes(id))
    anchorId = item.id
  }

  function toggleAll() {
    selectedIds = pageSelection === 'all' ? [] : (inbox?.messages.map((msg) => msg.id) ?? [])
    anchorId = null
  }

  function clearSelection() {
    selectedIds = []
    anchorId = null
  }

  /** ?/bulk: the selection clears; mails that could not be changed are named in the page's error. */
  const bulkSubmit: SubmitFunction = ({ formData, action }) => {
    busy = true
    actionError = null
    const ids = formData.getAll('messageId')
    const moving =
      action.search === '?/deleteForever' || ['inbox', 'archive', 'trash', 'spam'].includes(String(formData.get('do')))
    return async ({ result, update }) => {
      busy = false
      if (result.type === 'failure') {
        actionError = failureOf(result.data)
        return
      }
      if (result.type === 'success') {
        const errors = (result.data as { errors?: { error: string }[] } | undefined)?.errors ?? []
        if (errors.length > 0)
          actionError = {
            error: m.email_inbox_bulk_some_failed({ count: errors.length, reason: errors[0]!.error }),
            agent: null,
          }
        clearSelection()
        // The open mail moved out of this folder: back to the list.
        if (moving && inbox?.reader && ids.includes(inbox.reader.id)) {
          await goto(listHref, { invalidateAll: true })
          return
        }
      }
      await update()
    }
  }

  /** Esc on an open mail goes back to the list (like the Back link), unless typing or composing. */
  function backOnEscape(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.defaultPrevented || !inbox?.reader || inbox.compose) return
    const t = event.target as HTMLElement | null
    if (t?.closest('input, textarea, select, [role="checkbox"], [contenteditable="true"], dialog, [role="dialog"], [role="menu"], [role="listbox"]')) return
    event.preventDefault()
    void goto(listHref)
  }

  const submit: SubmitFunction = ({ action }) => {
    busy = true
    actionError = null
    const moving = action.search === '?/move' || action.search === '?/deleteForever'
    return async ({ result, update }) => {
      busy = false
      if (result.type === 'failure') {
        actionError = failureOf(result.data)
        return
      }
      // A moved mail leaves this folder: back to the list.
      if (result.type === 'success' && moving) await goto(listHref, { invalidateAll: true })
      else await update()
    }
  }

  /** Send: on success show the copy in Sent with a confirmation; on failure keep the form as typed and say why. */
  const sendSubmit: SubmitFunction = () => {
    sending = true
    sendError = null
    return async ({ result }) => {
      sending = false
      if (result.type === 'success') {
        const sent = (result.data as { sent?: { id: string; mailboxId: string } } | undefined)?.sent
        if (!sent) {
          sendError = {
            error: m.email_inbox_sent_not_opened(),
            agent: null,
          }
          return
        }
        await goto(
          inboxHref(base, { box: sent.mailboxId, folder: 'sent', m: sent.id, sent: true }),
          { invalidateAll: true },
        )
        await tick()
        document.getElementById('inbox-sent-confirmation')?.focus()
        return
      }
      if (result.type === 'failure') {
        sendError = failureOf(result.data)
        return
      }
      if (result.type === 'error') {
        sendError = {
          error: m.email_inbox_send_failed(),
          agent: null,
        }
        return
      }
      // A redirect (signed out): follow it.
      await goto(result.location)
    }
  }

  /** The mailbox picker submits on change (a GET form, so it also works without JavaScript). */
  function pickMailbox(event: Event) {
    ;(event.currentTarget as HTMLSelectElement).form?.requestSubmit()
  }

  /** The phone-width place picker: each option is a link target. */
  function pickPlace(event: Event) {
    void goto((event.currentTarget as HTMLSelectElement).value)
  }

  /** Label changes, label creation and removal: reload in place, errors shown like the reader's. */
  const labelSubmit: SubmitFunction = () => {
    actionError = null
    return async ({ result, update }) => {
      if (result.type === 'failure') {
        actionError = failureOf(result.data)
        return
      }
      await update({ reset: true })
    }
  }

  /** The label menu's choice, posted through the one hidden ?/label form (the menu itself lives in a portal). */
  let labelForm = $state<HTMLFormElement | null>(null)
  let labelChoice = $state<{ labelId: string; on: boolean } | null>(null)
  async function toggleLabel(labelId: string, on: boolean) {
    labelChoice = { labelId, on }
    await tick()
    labelForm?.requestSubmit()
  }

  let creating = $state(false)
  let createError = $state<ShownError | null>(null)
  const createSubmit: SubmitFunction = () => {
    creating = true
    createError = null
    return async ({ result, update }) => {
      creating = false
      if (result.type === 'failure') {
        createError = failureOf(result.data)
        return
      }
      await update()
    }
  }

  // ── live updates ──────────────────────────────────────────────────────────
  let stream: ResumableStream | null = null
  /** A reload asked for while a navigation runs: invalidate() would cancel that navigation, so it waits. */
  let refreshAfterNavigation = false

  function refresh() {
    if (navigating.to) refreshAfterNavigation = true
    else void invalidate(INBOX_DEPENDENCY)
  }

  afterNavigate(({ from, to }) => {
    // Another mailbox, folder, label, search or filter starts with nothing selected.
    if (from?.url.pathname !== to?.url.pathname || placeKey(from?.url) !== placeKey(to?.url)) clearSelection()
    // Leaving the compose form drops its error (a new form starts clean).
    if (!data.inbox?.compose) sendError = null
    if (!refreshAfterNavigation) return
    refreshAfterNavigation = false
    void invalidate(INBOX_DEPENDENCY)
  })

  /** The list a URL shows (opening a mail or composing keeps the selection). */
  function placeKey(url: URL | undefined): string {
    if (!url) return ''
    const p = url.searchParams
    return ['box', 'folder', 'view', 'label', 'q', 'filter', 'sort'].map((k) => p.get(k) ?? '').join('|')
  }

  function onStatus(status: 'live' | 'reconnecting') {
    const wasDown = live === 'reconnecting'
    live = status
    // No event log to catch up from: whatever arrived while disconnected comes with a reload.
    if (status === 'live' && wasDown) refresh()
  }

  function onEvent(_type: string, payload: unknown) {
    const { mailboxId } = payload as { mailboxId: string }
    if (data.inbox && mailboxId === data.inbox.box.id) refresh()
  }

  function onVisibility() {
    if (document.visibilityState === 'visible') stream?.resume()
  }
  function onOnline() {
    stream?.resume()
  }

  onMount(() => {
    if (!data.inbox) return
    stream = new ResumableStream({
      url: () => '/api/mail/inbox/stream',
      initialCursor: 0,
      events: ['mailbox'],
      onEvent,
      onStatus,
    })
    stream.connect()
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('online', onOnline)
    // A mail opened by link (not by a click in the list) is read once the page shows it.
    const opened = data.inbox.reader
    if (opened?.unread) {
      void post('read', opened.id).then((err) => {
        actionError = err
        if (!err) refresh()
      })
    }
  })

  onDestroy(() => {
    stream?.close()
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('online', onOnline)
    }
  })

</script>

<svelte:window onkeydown={backOnEscape} />

<svelte:head
  ><title>{docTitle(inbox ? `${folderLabel} · ${inbox.box.address}` : FOLDER_NAMES.inbox(), m.wish_area_email())}</title
  ></svelte:head
>

{#snippet labelPicker()}
  {#if inbox?.reader}
    <form method="POST" action="?/label" use:enhance={labelSubmit} bind:this={labelForm} hidden>
      <input type="hidden" name="messageId" value={inbox.reader.id} />
      <input type="hidden" name="labelId" value={labelChoice?.labelId ?? ''} />
      <input type="hidden" name="on" value={labelChoice?.on ? '1' : '0'} />
    </form>
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        class="{buttonVariants({ variant: 'outline' })} gap-1.5"
        data-testid="inbox-label-picker"
        ><Tag class="size-4" aria-hidden="true" />{m.email_inbox_label()}{readerLabels.length > 0
          ? ` (${readerLabels.length})`
          : ''}</DropdownMenu.Trigger
      >
      <DropdownMenu.Content align="end" class="w-56">
        {#if inbox.labels.length === 0}
          <p class="px-2 py-1.5 text-xs text-muted-foreground">
            {m.email_inbox_no_labels_hint()}
          </p>
        {/if}
        {#each inbox.labels as l (l.id)}
          {@const isOn = inbox.readerLabelIds.includes(l.id)}
          <DropdownMenu.CheckboxItem
            checked={isOn}
            closeOnSelect
            data-testid={`inbox-label-toggle-${l.id}`}
            onSelect={() => toggleLabel(l.id, !isOn)}
          >
            <span
              class="size-2.5 shrink-0 rounded-full"
              style:background={labelDot(l.color)}
              aria-hidden="true"
            ></span>
            <span class="min-w-0 flex-1 truncate">{l.name}</span>
          </DropdownMenu.CheckboxItem>
        {/each}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
    {#each readerLabels as l (l.id)}
      <span
        class="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs"
        data-testid="inbox-reader-label"
        ><span class="size-1.5 rounded-full" style:background={labelDot(l.color)} aria-hidden="true"
        ></span>{l.name}</span
      >
    {/each}
  {/if}
{/snippet}

{#if data.start}
  <section
    class="mt-2 max-w-2xl rounded-lg border border-border p-5"
    data-testid="inbox-no-mailbox"
    aria-labelledby="inbox-start-heading"
  >
    <Heading level={2} id="inbox-start-heading">{m.email_inbox_start_heading()}</Heading>
    {#if !data.start.canCreate}
      <p class="mt-1 text-sm text-muted-foreground">
        {m.email_inbox_start_no_mailbox()}
      </p>
    {:else if data.start.domains.length === 0}
      <p class="mt-1 text-sm text-muted-foreground">
        {m.email_inbox_start_no_domain()}
      </p>
      <Button
        class="mt-4"
        href={resolve('/m/email/setup')}
        data-testid="inbox-start-domain">{m.email_inbox_start_go_setup()}</Button
      >
    {:else}
      <p class="mt-1 text-sm text-muted-foreground">
        {m.email_inbox_start_pick()}
      </p>
      <form
        method="POST"
        action="?/createMine"
        class="mt-4 flex flex-wrap items-center gap-2"
        data-testid="inbox-create-mine"
        use:enhance={createSubmit}
      >
        <label class="sr-only" for="inbox-mine-local">{m.email_inbox_start_local_part()}</label>
        <Input
          dictation={false}
          id="inbox-mine-local"
          name="localPart"
          required
          value={data.start.suggested ?? ''}
          autocomplete="off"
        />
        <span class="text-sm text-muted-foreground">@</span>
        <label class="sr-only" for="inbox-mine-domain">{m.email_inbox_start_domain()}</label>
        <NativeSelect id="inbox-mine-domain" name="domainId">
          {#each data.start.domains as d (d.id)}<option value={d.id}>{d.name}</option>{/each}
        </NativeSelect>
        <Button type="submit" disabled={creating}
          >{creating ? m.email_inbox_start_creating() : m.email_inbox_start_create()}</Button
        >
        {#if createError}<ErrorNotice {...createError} class="w-full" />{/if}
      </form>
      <p class="mt-3 text-xs text-muted-foreground">
        {m.email_inbox_start_shared_hint()}
      </p>
    {/if}
  </section>
{:else if inbox}
  <div
    class="mt-2 flex flex-col gap-3"
    data-testid="inbox"
    data-live={live}
    data-mailbox={inbox.box.id}
  >
    {#if inbox.sent && !inbox.compose}
      <p
        id="inbox-sent-confirmation"
        tabindex="-1"
        class="rounded-lg border border-border px-3 py-2 type-body outline-none"
        role="status"
        data-testid="inbox-sent-confirmation"
      >
        {m.email_inbox_sent_confirmation()}
      </p>
    {/if}
    {#if inbox.box.disabled}
      <p class="type-body text-muted-foreground" data-testid="inbox-disabled">
        {m.email_inbox_disabled()}
      </p>
    {/if}
    {#if inbox.receivingOff}
      <p
        class="rounded-lg border border-border px-3 py-2 type-body text-muted-foreground"
        data-testid="inbox-receiving-off"
      >
        {m.email_inbox_receiving_off_before({ address: inbox.box.address })}
        <a
          class="text-foreground underline underline-offset-4"
          href={resolve(`/m/email/domains/${inbox.receivingOff.domainId}`)}
          >{inbox.receivingOff.domain}</a
        >
        {m.email_inbox_receiving_off_after()}
      </p>
    {/if}
    {#if inbox.searchError}<ErrorNotice {...inbox.searchError} />{/if}
    {#if actionError && !inbox.reader}<ErrorNotice
        {...actionError}
        attempted={m.email_inbox_page_attempted()}
      />{/if}

    <InboxPanes readerOpen={!!inbox.reader}>
      {#snippet nav()}
        <Button href={newMailHref} class="w-full justify-start" data-testid="inbox-new-mail"
          ><PenLine aria-hidden="true" />{m.email_inbox_new_mail()}</Button
        >
        {#if inbox.boxes.length > 1}
          <form
            method="GET"
            action={base}
            class="flex flex-col gap-1"
            data-testid="inbox-mailbox-switcher"
          >
            <div class="flex items-center justify-between gap-2 px-1">
              <label
                for="inbox-box"
                class="text-xs font-medium tracking-wide text-muted-foreground uppercase"
                >{m.email_inbox_mailbox()}</label
              >
              {#if unreadElsewhere > 0}<span
                  class="truncate text-xs text-foreground tabular-nums"
                  data-testid="inbox-unread-elsewhere"
                  >{m.email_inbox_boxes_unread_elsewhere({ count: unreadElsewhere })}</span
                >{/if}
            </div>
            <NativeSelect
              id="inbox-box"
              name="box"
              containerClass="w-full"
              value={inbox.box.id}
              onchange={pickMailbox}
            >
              {#each inbox.boxes as b (b.id)}
                <option value={b.id}
                  >{boxLabel(b)}</option
                >
              {/each}
            </NativeSelect>
            <noscript><Button type="submit" variant="outline">{m.dashboard_open()}</Button></noscript>
          </form>
        {:else}
          <p
            class="truncate px-1 type-body text-muted-foreground"
            data-testid="inbox-address"
            title={inbox.box.address}
          >
            {inbox.box.address}
          </p>
        {/if}
        <FolderNav
          folders={inbox.folders}
          current={currentPlace}
          href={folderHref}
          {starredHref}
          {draftsHref}
          draftCount={inbox.draftCount}
          labels={inbox.labels}
          {labelHref}
          mailboxId={inbox.box.id}
          submit={labelSubmit}
        />
        <Button
          variant="ghost"
          class="w-full justify-start"
          onclick={() => (editingSignature = true)}
          data-testid="inbox-signature"><Signature aria-hidden="true" />{m.email_signature()}</Button
        >
      {/snippet}

      {#snippet header()}
        <div class="flex flex-wrap items-center gap-2 lg:hidden">
          {#if inbox.boxes.length > 1}
            <form method="GET" action={base} class="flex min-w-0">
              <label class="sr-only" for="inbox-box-narrow">{m.email_inbox_mailbox()}</label>
              <NativeSelect
                id="inbox-box-narrow"
                name="box"
                value={inbox.box.id}
                onchange={pickMailbox}
              >
                {#each inbox.boxes as b (b.id)}<option value={b.id}
                    >{boxLabel(b)}</option
                  >{/each}
              </NativeSelect>
            </form>
          {/if}
          <label class="sr-only" for="inbox-place">{m.email_inbox_place_picker()}</label>
          <NativeSelect
            id="inbox-place"
            value={places.find((p) => p.here)?.href}
            onchange={pickPlace}
            data-testid="inbox-place-picker"
          >
            {#each places as p (p.href)}<option value={p.href}>{p.label}</option
              >{/each}
          </NativeSelect>
          <Button
            size="icon"
            variant="ghost"
            class="ml-auto"
            aria-label={m.email_signature()}
            title={m.email_signature()}
            onclick={() => (editingSignature = true)}
            data-testid="inbox-signature-narrow"><Signature aria-hidden="true" /></Button
          >
          <Button href={newMailHref}
            ><PenLine aria-hidden="true" />{m.email_inbox_new_mail()}</Button
          >
          {#if unreadElsewhere > 0}<p class="basis-full px-1 text-xs text-foreground tabular-nums">
              {m.email_inbox_boxes_unread_elsewhere_long({ count: unreadElsewhere })}
            </p>{/if}
        </div>

        <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Heading level={2} data-testid="inbox-place">{folderLabel}</Heading>
          {#if !inbox.drafts}<form
            method="GET"
            action={base}
            role="search"
            class="flex min-w-0 flex-1 items-center gap-2 sm:max-w-sm"
            data-testid="inbox-search"
          >
            <input type="hidden" name="box" value={inbox.box.id} />
            {#if inbox.folder && !inbox.view && !inbox.label}<input
                type="hidden"
                name="folder"
                value={inbox.folder}
              />{/if}
            {#if inbox.view}<input type="hidden" name="view" value={inbox.view} />{/if}
            {#if inbox.label}<input type="hidden" name="label" value={inbox.label.id} />{/if}
            {#if inbox.filter}<input type="hidden" name="filter" value={inbox.filter} />{/if}
            {#if inbox.sort}<input type="hidden" name="sort" value={inbox.sort} />{/if}
            <SearchField
              name="q"
              value={inbox.q ?? ''}
              placeholder={m.email_inbox_search_place({ place: folderLabel })}
              aria-label={m.email_inbox_search_place({ place: folderLabel })}
              containerClass="flex-1"
            />
            <Button type="submit" variant="outline">{m.email_inbox_search()}</Button>
          </form>{/if}
          {#if live === 'reconnecting'}<span class="text-xs text-muted-foreground" role="status"
              >{m.drive_sheet_reconnecting()}</span
            >{/if}
        </div>
      {/snippet}

      {#snippet list()}
          <section aria-label={m.email_inbox_list_label({ place: folderLabel })}>
            {#if inbox.drafts}
              <DraftList
                drafts={inbox.drafts}
                selectedId={inbox.compose?.saved?.id ?? null}
                href={draftHref}
                submit={labelSubmit}
              />
            {:else}
            <div
              class="flex min-h-11 flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2"
            >
              {#if inbox.messages.length > 0}
                <Checkbox
                  checked={pageSelection === 'all'}
                  indeterminate={pageSelection === 'some'}
                  aria-label={m.email_inbox_select_page()}
                  data-testid="inbox-select-page"
                  onCheckedChange={toggleAll}
                />
              {/if}
              {#if selectedItems.length > 0}
                <SelectionBar
                  items={selectedItems}
                  labels={inbox.labels}
                  folder={inbox.view || inbox.label ? null : (inbox.folder ?? 'inbox')}
                  {busy}
                  submit={bulkSubmit}
                  onclear={clearSelection}
                />
              {:else}
              <PillTabs
                class="mr-auto"
                tabs={[{ id: null, label: m.questions_filter_all(), href: filterHref(null) }, { id: 'unread', label: m.email_inbox_filter_unread(), href: filterHref('unread') }, { id: 'attachments', label: m.email_inbox_attachments(), href: filterHref('attachments') }]}
                current={inbox.filter ?? null}
                resolved
                label={m.graph_filter()}
                testId="inbox-filters"
                tabTestId={(id) => `inbox-filter-${id ?? 'all'}`}
              />
              <a
                href={sortHref(inbox.sort === 'oldest' ? null : 'oldest')}
                class="text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
                data-testid="inbox-sort"
                aria-label={inbox.sort === 'oldest'
                  ? m.email_inbox_sort_to_newest()
                  : m.email_inbox_sort_to_oldest()}
                >{inbox.sort === 'oldest' ? m.email_inbox_sort_oldest() : m.memory_intake_recent()} ↕</a
              >
              {/if}
            </div>
            {#if inbox.q}
              <p
                class="flex items-center justify-between gap-2 border-b border-border px-4 py-2 text-xs text-muted-foreground"
              >
                <span class="truncate">{m.email_inbox_results_for({ query: inbox.q })}</span>
                <a
                  class="underline-offset-4 hover:underline"
                  href={inboxHref(base, { ...place, filter: inbox.filter })}>{m.email_inbox_search_clear()}</a
                >
              </p>
            {/if}
            <MessageList
              messages={inbox.messages}
              labels={inbox.labels}
              selectedId={inbox.reader?.id ?? null}
              label={m.email_inbox_list_mail_in({ place: folderLabel })}
              empty={emptyText}
              href={messageHref}
              onopen={open}
              selected={selectedIds}
              ontoggle={toggle}
            />
            {/if}
          </section>
      {/snippet}

      {#snippet mail()}
          <section class="min-w-0" aria-label={m.email_inbox_reading_pane()}>
            {#if inbox.reader}
              <!-- Calendar K7: the appointment found in this mail (Calendar's embed; nothing while Calendar is off). -->
              <ModuleEmbed embed={inbox.proposal} />
              {#key inbox.reader.id}
                <MailReader
                  bind:this={reader}
                  reader={inbox.reader}
                  backHref={listHref}
                  imagesHref={inboxHref(base, { ...here, m: inbox.reader.id, images: true })}
                  {submit}
                  {busy}
                  error={actionError?.error ?? null}
                  agent={actionError?.agent ?? null}
                  compose={composeLinks}
                  draftHref={(draft) =>
                    inboxHref(base, { ...here, m: inbox.reader?.id, draft })}
                  extra={labelPicker}
                />
              {/key}
            {/if}
          </section>
      {/snippet}

      {#snippet after()}
        {#if inbox.compose}
          <!-- The compose window floats over the inbox (wish 498da734), so the list and the mail you're answering stay in view. -->
          {#key composeKey}
            <ComposeForm
              draft={inbox.compose}
              submit={sendSubmit}
              save={saveDraft}
              discard={discardDraft}
              {saveSignature}
              openSaved={openSavedDraft}
              close={() => void goto(discardHref, { invalidateAll: true })}
              {discardHref}
              busy={sending}
              error={sendError?.error ?? null}
              agent={sendError?.agent ?? null}
            />
          {/key}
        {/if}
      {/snippet}
    </InboxPanes>
    {#if editingSignature}
      <SignatureDialog
        mailboxId={inbox.box.id}
        address={inbox.box.address}
        save={saveSignature}
        onclose={() => (editingSignature = false)}
      />
    {/if}
  </div>
{/if}

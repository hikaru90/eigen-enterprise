<script lang="ts" module>
  export type RowPerson = { id: string; name: string; image: string | null; kind?: 'human' | 'coworker' }
</script>

<script lang="ts">
  import Download from '@lucide/svelte/icons/download'
  import FileText from '@lucide/svelte/icons/file-text'
  import MessageSquare from '@lucide/svelte/icons/message-square-text'
  import Pencil from '@lucide/svelte/icons/pencil'
  import Phone from '@lucide/svelte/icons/phone'
  import PhoneMissed from '@lucide/svelte/icons/phone-missed'
  import Plus from '@lucide/svelte/icons/plus'
  import Reply from '@lucide/svelte/icons/reply'
  import SmilePlus from '@lucide/svelte/icons/smile-plus'
  import Trash2 from '@lucide/svelte/icons/trash-2'
  import { tick } from 'svelte'
  import { resolve } from '$app/paths'
  import { callLineLabel } from '$lib/calls/format'
  import UserAvatar from '$lib/components/user-avatar.svelte'
  import AiMark from '$lib/coworkers/ai-mark.svelte'
  import { m as msg } from '$lib/paraglide/messages.js'
  import EmojiPicker from './emoji-picker.svelte'
  import FileLinkCard from './file-link-card.svelte'
  import { renderMessageMarkdown, type MentionOptions } from './markdown'
  import MessageEdit from './message-edit.svelte'
  import ReplyQuote from './reply-quote.svelte'
  import { formatSize, reactedBy, reactionTitle, relativeTime, replyCount, threadSummary, voiceClipUrl, type MessageView } from './view'
  import VoicePlayer from './voice-player.svelte'

  /**
   * One message, Slack-style: avatar + bold name + time, or — continuing the
   * same person's run — just the body with the time in the gutter on hover.
   * A floating toolbar (react, reply in thread, edit, delete) appears at the
   * row's top right on hover/focus; reactions are pills under the body; a
   * thread shows its summary with the latest repliers' avatars.
   * "Reply" (Contribute 2a58bcc8) quotes the message in the composer: from the
   * toolbar, the row's context menu (right-click, the menu key, Shift+F10) or
   * R on a focused row. A reply shows its quote above the text; clicking it
   * jumps to the original.
   * The reaction picker is a quick row of frequent emoji plus "More emoji",
   * which swaps it for the full picker (search, categories, recently used).
   */
  let {
    message: m,
    grouped = false,
    inThread = false,
    me,
    canEdit = false,
    canDelete = false,
    editing = false,
    pickerOpen = false,
    reactionEmoji,
    repliers = [],
    mentions,
    now = new Date(),
    onreact,
    ontogglepicker,
    onreply,
    onstartedit,
    onsaveedit,
    oncanceledit,
    ondelete,
    onquote,
    onopenquote,
    highlighted = false,
    returnHref,
    onopenprofile,
  }: {
    message: MessageView
    grouped?: boolean
    inThread?: boolean
    me: string
    canEdit?: boolean
    canDelete?: boolean
    editing?: boolean
    pickerOpen?: boolean
    reactionEmoji: readonly string[]
    /** The thread's latest repliers (resolved to people), for the summary. */
    repliers?: RowPerson[]
    mentions?: MentionOptions
    now?: Date
    onreact: (emoji: string) => void
    ontogglepicker: () => void
    onreply?: () => void
    onstartedit?: () => void
    onsaveedit?: (body: string) => void
    oncanceledit?: () => void
    ondelete?: () => void
    /** Shows "Reply": quote this message in the composer. */
    onquote?: () => void
    /** The quote above this reply was clicked: show the original. */
    onopenquote?: () => void
    /** Briefly marked: the original a quote jumped to. */
    highlighted?: boolean
    /** Current Messages URL passed as `?from=` so closing the Drive preview returns here. */
    returnHref?: string
    /** An AI co-worker's name or avatar was clicked: show its profile (wish 7c6db153). */
    onopenprofile?: (userId: string) => void
  } = $props()

  const profileOpenable = $derived(m.authorKind === 'coworker' && onopenprofile !== undefined)

  function fileHref(fileId: string): string {
    const base = resolve(`/drive/file/${fileId}`)
    return returnHref ? `${base}?from=${encodeURIComponent(returnHref)}` : base
  }

  /** A voice message with a summary shows that; its transcript only on request. */
  const summarized = $derived(m.voice.length > 0 && !!m.voiceSummary && m.body !== '')
  let originalOpen = $state(false)

  let rowEl = $state<HTMLElement | null>(null)
  let reactEl = $state<HTMLButtonElement | null>(null)
  /** The full picker instead of the quick row; every open starts at the quick row. */
  let fullPicker = $state(false)

  function togglePicker() {
    fullPicker = false
    ontogglepicker()
  }

  /** Esc in the full picker: close it and give focus back to the react button. */
  function closeFullPicker() {
    fullPicker = false
    ontogglepicker()
    reactEl?.focus()
  }
  let menuEl = $state<HTMLDivElement | null>(null)
  let menu = $state<{ x: number; y: number } | null>(null)
  const MENU_WIDTH = 200

  /** Our menu instead of the browser's, except over a link, an image or selected text, which keep theirs. */
  async function onContextMenu(e: MouseEvent) {
    if (!toolbar || !rowEl) return
    const target = e.target as Element | null
    if (target?.closest('a, img, textarea, input')) return
    const selection = window.getSelection()
    if (selection && !selection.isCollapsed && rowEl.contains(selection.anchorNode)) return
    e.preventDefault()
    const rect = rowEl.getBoundingClientRect()
    // The menu key / Shift+F10 report no pointer position: open at the row's top right.
    const fromKeyboard = e.clientX === 0 && e.clientY === 0
    const x = fromKeyboard ? rect.width - MENU_WIDTH - 16 : e.clientX - rect.left
    menu = { x: Math.max(8, Math.min(x, rect.width - MENU_WIDTH - 8)), y: fromKeyboard ? 8 : e.clientY - rect.top }
    await tick()
    menuEl?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus()
  }

  function closeMenu(refocus = false) {
    menu = null
    if (refocus) rowEl?.focus()
  }

  function pick(action: (() => void) | undefined) {
    closeMenu()
    action?.()
  }

  function onMenuKey(e: KeyboardEvent) {
    if (!menuEl) return
    const items = [...menuEl.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
    const i = items.indexOf(document.activeElement as HTMLButtonElement)
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      closeMenu(true)
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const next = (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
      items[next]?.focus()
    } else if (e.key === 'Tab') {
      closeMenu()
    }
  }

  function onMenuFocusOut(e: FocusEvent) {
    const next = e.relatedTarget as Node | null
    if (!next || !menuEl?.contains(next)) closeMenu()
  }

  /** R on the focused row replies (the row itself, never while typing in it). */
  function onRowKey(e: KeyboardEvent) {
    if (e.target !== rowEl || !toolbar || !onquote) return
    if (e.key.toLowerCase() === 'r' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      e.preventDefault()
      onquote()
    }
  }

  const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
  const fullFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeStyle: 'short' })
  const at = $derived(new Date(m.createdAt))
  const toolbar = $derived(!m.deleted && !editing)
</script>

{#snippet edited(at: string)}
  <span class="ml-1 text-xs text-muted-foreground" title={fullFmt.format(new Date(at))} data-testid="messages-edited">{msg.messages_row_edited()}</span>
{/snippet}

<!-- A focusable row (ARIA feed pattern): Tab reaches its actions, the menu key opens its menu, R replies. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<article
  bind:this={rowEl}
  class={[
    'group/row relative flex gap-2 px-4 py-0.5 transition-colors duration-700 outline-none hover:bg-foreground/[0.03] focus-within:bg-foreground/[0.03] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:px-5',
    grouped ? '' : 'mt-2 pt-1.5',
    pickerOpen || menu ? 'bg-foreground/[0.03]' : '',
    highlighted ? 'bg-(--tone-yellow)/25 hover:bg-(--tone-yellow)/25 focus-within:bg-(--tone-yellow)/25' : '',
  ]}
  tabindex="0"
  aria-label="{m.authorName}{m.authorKind === 'coworker' ? ` (${msg.coworkers_ai_mark_title()})` : ''}, {timeFmt.format(at)}"
  data-testid={inThread ? 'thread-item' : 'messages-item'}
  data-id={m.id}
  data-grouped={grouped ? 'true' : 'false'}
  data-highlighted={highlighted ? 'true' : undefined}
  oncontextmenu={onContextMenu}
  onkeydown={onRowKey}
>
  <div class="w-9 shrink-0">
    {#if grouped}
      <time
        class="invisible block pt-0.5 text-right text-xs leading-5 text-muted-foreground tabular-nums group-hover/row:visible group-focus-within/row:visible"
        datetime={m.createdAt}
        title={fullFmt.format(at)}
        data-testid="messages-gutter-time">{timeFmt.format(at)}</time
      >
    {:else}
      {#if profileOpenable}
        <button
          type="button"
          class="rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          tabindex="-1"
          aria-hidden="true"
          onclick={() => onopenprofile?.(m.authorId)}
          data-testid="messages-avatar-profile"
          ><UserAvatar name={m.authorName} image={m.authorImage} size="md" class="mt-0.5" testid="messages-avatar" /></button
        >
      {:else}
        <UserAvatar name={m.authorName} image={m.authorImage} size="md" class="mt-0.5" testid="messages-avatar" />
      {/if}
    {/if}
  </div>

  <div class="min-w-0 flex-1">
    {#if !grouped}
      <p class="flex items-baseline gap-2 leading-5">
        {#if profileOpenable}
          <button
            type="button"
            class="rounded-sm text-[15px] font-bold underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            aria-label="{m.authorName}: {msg.coworkers_profile()}"
            onclick={() => onopenprofile?.(m.authorId)}
            data-testid="messages-author">{m.authorName}</button
          >
        {:else}
          <span class="text-[15px] font-bold" data-testid="messages-author">{m.authorName}</span>
        {/if}
        {#if m.authorKind === 'coworker'}<AiMark class="self-center" testid="messages-author-ai" />{/if}
        <time class="text-xs text-muted-foreground" datetime={m.createdAt} title={fullFmt.format(at)}>{timeFmt.format(at)}</time>
      </p>
    {/if}

    {#if m.sentBy && !m.deleted}
      <p class="flex items-center gap-1 text-[13px] leading-4 text-muted-foreground" data-testid="messages-sent-by-ai">
        {m.sentBy.kind === 'assistant' ? `${msg.messages_sent_by_ai()} · ${msg.messages_sent_by_ai_assistant()}` : msg.messages_sent_by_ai()}
      </p>
    {/if}

    {#if m.replyTo && !m.deleted}
      <ReplyQuote quote={m.replyTo} onopen={() => onopenquote?.()} />
    {/if}

    {#if m.deleted}
      <p class="text-sm leading-6 text-muted-foreground italic" data-testid="messages-deleted">{msg.messages_row_deleted()}</p>
    {:else if m.call}
      {@const answered = m.call.outcome === 'ended'}
      <p
        class={[
          'mt-0.5 inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-sm font-medium',
          answered ? 'border-border bg-foreground/[0.03]' : 'border-destructive/30 bg-destructive/5 text-destructive',
        ]}
        data-testid="messages-call-line"
        data-outcome={m.call.outcome}
      >
        {#if answered}<Phone class="size-4 text-muted-foreground" aria-hidden="true" />{:else}<PhoneMissed class="size-4" aria-hidden="true" />{/if}
        {callLineLabel(m.call)}
      </p>
    {:else if editing}
      <MessageEdit body={m.body} onsave={(b) => onsaveedit?.(b)} oncancel={() => oncanceledit?.()} />
    {:else}
      {#each m.voice as clip (clip.fileId)}
        <div class="mt-0.5 mb-1"><VoicePlayer src={voiceClipUrl(m.id, clip.fileId)} durationMs={clip.durationMs} testid="messages-voice" /></div>
      {/each}
      {#if summarized}
        <div class="message-body text-[15px] leading-6 break-words text-foreground" data-testid="messages-voice-summary">
          <p class="text-xs font-semibold text-muted-foreground">{msg.messages_voice_summary()}</p>
          <!-- eslint-disable-next-line svelte/no-at-html-tags -- sanitized by renderMessageMarkdown (DOMPurify allowlist) -->
          {@html renderMessageMarkdown(m.voiceSummary ?? '', mentions)}
          {#if m.editedAt && !originalOpen}{@render edited(m.editedAt)}{/if}
        </div>
        <button
          type="button"
          class="my-0.5 min-h-6 rounded-sm text-[13px] font-medium text-muted-foreground underline underline-offset-4 hover:text-foreground"
          aria-expanded={originalOpen}
          data-testid="messages-voice-original"
          onclick={() => (originalOpen = !originalOpen)}
          >{originalOpen ? msg.messages_voice_hide_original() : msg.messages_voice_show_original()}</button
        >
      {/if}
      {#if summarized && !originalOpen}
        <!-- the transcript waits behind "Show original text" -->
      {:else if m.body}
        <div class="message-body text-[15px] leading-6 break-words text-foreground" data-testid="messages-body">
          <!-- eslint-disable-next-line svelte/no-at-html-tags -- sanitized by renderMessageMarkdown (DOMPurify allowlist) -->
          {@html renderMessageMarkdown(m.body, mentions)}
          {#if m.editedAt}{@render edited(m.editedAt)}{/if}
        </div>
      {:else if m.editedAt}
        {@render edited(m.editedAt)}
      {/if}

      {#if m.attachments.length > 0}
        <div class="mt-1.5 flex flex-wrap gap-2" data-testid="messages-attachments">
          {#each m.attachments as f (f.fileId)}
            {#if f.link}
              <FileLinkCard file={f} messageId={m.id} authorName={m.authorName} href={fileHref(f.fileId)} />
            {:else if f.image}
              <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- fileHref() calls resolve() plus an optional ?from= query string -->
              <a href={fileHref(f.fileId)}
                class="block overflow-hidden rounded-lg border border-border bg-foreground/[0.02] hover:border-foreground/25"
                title={f.name}
                data-testid="messages-attachment-image"
                data-name={f.name}
              >
                <img
                  src={`/api/drive/files/${encodeURIComponent(f.fileId)}/content`}
                  alt={f.name}
                  loading="lazy"
                  class="block max-h-72 max-w-80 object-cover"
                />
              </a>
            {:else}
              <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- fileHref() calls resolve() plus an optional ?from= query string -->
              <a href={fileHref(f.fileId)}
                class="flex w-72 max-w-full min-w-0 items-center gap-3 rounded-lg border border-border bg-background px-3 py-2.5 hover:border-foreground/25 hover:bg-foreground/[0.02]"
                data-testid="messages-attachment-file"
                data-name={f.name}
              >
                <span class="grid size-10 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
                  <FileText class="size-5" aria-hidden="true" />
                </span>
                <span class="min-w-0">
                  <span class="block truncate text-sm font-semibold">{f.name}</span>
                  <span class="block text-xs text-muted-foreground">{formatSize(f.size)} · {msg.messages_row_open_in_drive()}</span>
                </span>
              </a>
            {/if}
          {/each}
        </div>
        {#if m.attachments.length >= 2}
          <!-- One zip of every file the reader may open (wish 6d0f6655; registry: messages.download_all). -->
          <!-- eslint-disable svelte/no-navigation-without-resolve -- an API download, not a page -->
          <a
            href={`/api/messages/conversations/${encodeURIComponent(m.conversationId)}/attachments/zip?message=${encodeURIComponent(m.id)}`}
            download
            class="mt-1.5 inline-flex min-h-7 items-center gap-1.5 rounded-md px-1.5 text-[13px] font-medium text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground"
            data-testid="messages-download-all"
            ><Download class="size-3.5" aria-hidden="true" />{msg.messages_row_download_all({ count: m.attachments.length })}</a
          >
          <!-- eslint-enable svelte/no-navigation-without-resolve -->
        {/if}
      {/if}
    {/if}

    {#if !m.deleted && m.reactions.length > 0}
      <div class="mt-1 flex flex-wrap items-center gap-1" data-testid="messages-reactions">
        {#each m.reactions as r (r.emoji)}
          {@const mine = reactedBy(r, me)}
          <button
            type="button"
            class={[
              'inline-flex h-6 items-center gap-1 rounded-full border px-2 text-xs font-medium tabular-nums',
              mine ? 'border-primary/60 bg-primary/10 text-primary' : 'border-border bg-foreground/[0.03] hover:border-foreground/30',
            ]}
            title={reactionTitle(r)}
            aria-label="{r.emoji} {r.userIds.length}: {reactionTitle(r)}"
            aria-pressed={mine}
            data-testid="messages-reaction"
            data-emoji={r.emoji}
            data-count={r.userIds.length}
            onclick={() => onreact(r.emoji)}><span aria-hidden="true" class="text-sm leading-none">{r.emoji}</span>{r.userIds.length}</button
          >
        {/each}
        <button
          type="button"
          class="inline-flex h-6 items-center rounded-full border border-transparent px-1.5 text-muted-foreground opacity-0 group-hover/row:opacity-100 hover:border-border hover:text-foreground focus-visible:opacity-100"
          aria-label={msg.messages_row_add_reaction()}
          title={msg.messages_row_add_reaction()}
          onclick={togglePicker}><SmilePlus class="size-3.5" /></button
        >
      </div>
    {/if}

    {#if !inThread && m.replyCount > 0}
      <button
        type="button"
        class="mt-1 -ml-1 flex max-w-full items-center gap-2 rounded-md border border-transparent px-1 py-0.5 text-left hover:border-border hover:bg-background"
        title={threadSummary(m, now)}
        data-testid="messages-thread-link"
        data-count={m.replyCount}
        onclick={() => onreply?.()}
      >
        {#if repliers.length > 0}
          <span class="flex shrink-0 -space-x-1" aria-hidden="true">
            {#each repliers as p (p.id)}
              <UserAvatar name={p.name} image={p.image} size="xs" class="ring-2 ring-background" testid="messages-replier" />
            {/each}
          </span>
        {/if}
        <span class="truncate text-xs">
          <span class="font-semibold text-primary">{replyCount(m.replyCount)}</span>
          {#if m.lastReplyAt}<span class="text-muted-foreground"> · {msg.messages_thread_last_reply({ when: relativeTime(m.lastReplyAt, now) })}</span>{/if}
        </span>
      </button>
    {/if}
  </div>

  {#if toolbar}
    <div
      class={[
        'absolute -top-3.5 right-4 z-10 items-center gap-px rounded-lg border border-border bg-background p-0.5 shadow-sm',
        pickerOpen ? 'flex' : 'hidden group-hover/row:flex group-focus-within/row:flex',
      ]}
      role="toolbar"
      aria-label={msg.messages_row_actions()}
      data-testid="messages-actions"
    >
      <button
        type="button"
        class="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
        aria-label={msg.messages_row_add_reaction()}
        title={msg.messages_row_add_reaction()}
        data-testid="messages-react"
        bind:this={reactEl}
        onclick={togglePicker}><SmilePlus class="size-4" /></button
      >
      {#if onquote}
        <button
          type="button"
          class="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
          aria-label={msg.messages_row_reply()}
          title={msg.messages_row_reply_title()}
          data-testid="messages-quote"
          onclick={() => onquote()}><Reply class="size-4" /></button
        >
      {/if}
      {#if !inThread}
        <button
          type="button"
          class="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
          aria-label={msg.messages_row_reply_thread()}
          title={msg.messages_row_reply_thread()}
          data-testid="messages-reply"
          onclick={() => onreply?.()}><MessageSquare class="size-4" /></button
        >
      {/if}
      {#if canEdit}
        <button
          type="button"
          class="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
          aria-label={msg.messages_edit_label()}
          title={msg.messages_row_edit()}
          data-testid="messages-edit-start"
          onclick={() => onstartedit?.()}><Pencil class="size-4" /></button
        >
      {/if}
      {#if canDelete}
        <button
          type="button"
          class="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
          aria-label={msg.messages_row_delete_label()}
          title={m.authorId === me ? msg.messages_row_delete() : msg.messages_row_delete_moderation()}
          data-testid="messages-delete"
          onclick={() => ondelete?.()}><Trash2 class="size-4" /></button
        >
      {/if}
      {#if pickerOpen && fullPicker}
        <div class="absolute top-full right-0 z-20 mt-1">
          <EmojiPicker label={msg.messages_row_pick_reaction()} onpick={(emoji) => onreact(emoji)} onclose={closeFullPicker} />
        </div>
      {:else if pickerOpen}
        <div
          class="absolute top-full right-0 z-20 mt-1 grid w-max grid-cols-6 gap-0.5 rounded-lg border border-border bg-popover p-1 shadow-md"
          role="menu"
          aria-label={msg.messages_row_pick_reaction()}
          data-testid="messages-picker"
        >
          {#each reactionEmoji as emoji (emoji)}
            <button
              type="button"
              role="menuitem"
              class="grid size-8 place-items-center rounded-md text-lg hover:bg-foreground/[0.06]"
              aria-label={msg.messages_row_react({ emoji })}
              data-testid="messages-picker-emoji"
              data-emoji={emoji}
              onclick={() => onreact(emoji)}>{emoji}</button
            >
          {/each}
          <button
            type="button"
            role="menuitem"
            class="grid size-8 place-items-center rounded-md text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
            aria-label={msg.messages_composer_more_emoji()}
            title={msg.messages_composer_more_emoji()}
            data-testid="messages-picker-more"
            onclick={() => (fullPicker = true)}><Plus class="size-4" /></button
          >
        </div>
      {/if}
    </div>
  {/if}

  {#if menu && toolbar}
    <div
      bind:this={menuEl}
      class="absolute z-30 grid rounded-lg border border-border bg-popover p-1 text-sm shadow-md"
      style:left="{menu.x}px"
      style:top="{menu.y}px"
      style:width="{MENU_WIDTH}px"
      role="menu"
      tabindex="-1"
      aria-label={msg.messages_row_actions()}
      data-testid="messages-context-menu"
      onkeydown={onMenuKey}
      onfocusout={onMenuFocusOut}
    >
      {#if onquote}{@render item(msg.messages_row_reply(), 'messages-menu-quote', Reply, onquote)}{/if}
      {#if !inThread && onreply}{@render item(msg.messages_row_reply_thread(), 'messages-menu-thread', MessageSquare, onreply)}{/if}
      {@render item(msg.messages_row_add_reaction(), 'messages-menu-react', SmilePlus, togglePicker)}
      {#if canEdit}{@render item(msg.messages_row_edit(), 'messages-menu-edit', Pencil, onstartedit)}{/if}
      {#if canDelete}{@render item(msg.messages_row_delete(), 'messages-menu-delete', Trash2, ondelete, true)}{/if}
    </div>
  {/if}
</article>

{#snippet item(label: string, testid: string, Icon: typeof Reply, action: (() => void) | undefined, danger = false)}
  <button
    type="button"
    role="menuitem"
    class={[
      'flex h-8 items-center gap-2 rounded-md px-2 text-left outline-none',
      danger ? 'text-destructive hover:bg-destructive/10 focus:bg-destructive/10' : 'hover:bg-foreground/[0.06] focus:bg-foreground/[0.06]',
    ]}
    data-testid={testid}
    onclick={() => pick(action)}><Icon class={['size-4 shrink-0', danger ? '' : 'text-muted-foreground']} aria-hidden="true" />{label}</button
  >
{/snippet}

<style>
  .message-body :global(p) {
    margin: 0;
  }
  /* "(edited)" sits on the last line of a plain message, like Slack. */
  .message-body :global(p:last-of-type) {
    display: inline;
  }
  .message-body :global(p + p),
  .message-body :global(ul),
  .message-body :global(ol),
  .message-body :global(pre),
  .message-body :global(blockquote) {
    margin-top: 0.25rem;
  }
  .message-body :global(ul) {
    list-style: disc;
    padding-left: 1.25rem;
  }
  .message-body :global(ol) {
    list-style: decimal;
    padding-left: 1.25rem;
  }
  .message-body :global(code) {
    border: 1px solid color-mix(in oklab, currentColor 12%, transparent);
    border-radius: 0.25rem;
    background: color-mix(in oklab, currentColor 5%, transparent);
    padding: 0.05rem 0.3rem;
    font-size: 0.85em;
    color: var(--destructive);
  }
  .message-body :global(pre) {
    overflow-x: auto;
    border: 1px solid color-mix(in oklab, currentColor 12%, transparent);
    border-radius: 0.375rem;
    background: color-mix(in oklab, currentColor 4%, transparent);
    padding: 0.5rem 0.75rem;
  }
  .message-body :global(pre code) {
    border: 0;
    background: none;
    padding: 0;
    color: inherit;
  }
  .message-body :global(blockquote) {
    border-left: 3px solid var(--border);
    padding-left: 0.75rem;
    color: var(--muted-foreground);
  }
  .message-body :global(a) {
    color: var(--primary);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .message-body :global(a[data-drive-link]) {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    border-radius: 0.375rem;
    border: 1px solid color-mix(in oklab, var(--primary) 28%, var(--border));
    background: color-mix(in oklab, var(--primary) 8%, transparent);
    padding: 0.05rem 0.45rem;
    font-size: 0.92em;
    font-weight: 500;
    color: var(--primary);
    text-decoration: none;
    vertical-align: baseline;
    transition:
      background-color 150ms ease,
      border-color 150ms ease;
  }
  .message-body :global(a[data-drive-link]:hover) {
    border-color: color-mix(in oklab, var(--primary) 45%, var(--border));
    background: color-mix(in oklab, var(--primary) 14%, transparent);
  }
  .message-body :global(a[data-drive-link]::before) {
    content: '';
    display: inline-block;
    width: 0.9em;
    height: 0.9em;
    flex-shrink: 0;
    background-color: currentColor;
    mask-repeat: no-repeat;
    mask-position: center;
    mask-size: contain;
    -webkit-mask-repeat: no-repeat;
    -webkit-mask-position: center;
    -webkit-mask-size: contain;
  }
  .message-body :global(a[data-drive-link='folder']::before) {
    mask-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z'/%3E%3C/svg%3E");
    -webkit-mask-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z'/%3E%3C/svg%3E");
  }
  .message-body :global(a[data-drive-link='file']::before) {
    mask-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z'/%3E%3Cpath d='M14 2v4a2 2 0 0 0 2 2h4'/%3E%3C/svg%3E");
    -webkit-mask-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z'/%3E%3Cpath d='M14 2v4a2 2 0 0 0 2 2h4'/%3E%3C/svg%3E");
  }
  .message-body :global(span[data-mention]) {
    border-radius: 0.25rem;
    background: color-mix(in oklab, var(--primary) 12%, transparent);
    padding: 0 0.15rem;
    font-weight: 600;
    color: var(--primary);
  }
  .message-body :global(span[data-mention='me']) {
    background: color-mix(in oklab, var(--primary) 22%, transparent);
  }
</style>

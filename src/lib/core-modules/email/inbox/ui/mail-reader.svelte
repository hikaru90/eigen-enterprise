<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  /* eslint-disable svelte/no-navigation-without-resolve -- hrefs come from the page, built on resolve('/m/email/inbox'); attachment links are same-origin download routes */
  import type { ReaderMessage, ReaderView } from '../view'
  import type { SubmitFunction } from '@sveltejs/kit'
  import type { Snippet } from 'svelte'
  import ArrowLeft from '@lucide/svelte/icons/arrow-left'
  import Download from '@lucide/svelte/icons/download'
  import Forward from '@lucide/svelte/icons/forward'
  import Paperclip from '@lucide/svelte/icons/paperclip'
  import Reply from '@lucide/svelte/icons/reply'
  import ReplyAll from '@lucide/svelte/icons/reply-all'
  import Star from '@lucide/svelte/icons/star'
  import { enhance } from '$app/forms'
  import { SvelteSet } from 'svelte/reactivity'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import type { AgentReport } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'
  import { FOLDER_NAMES, fileSize, fullWhen, moveActions, personFull, personLabel, shortWhen } from './display'
  import MailNotes from './mail-notes.svelte'
  import PreparedReply from './prepared-reply.svelte'

  /**
   * The open thread (newest first, wish 3908cf84; earlier mails collapsed, wish 08fd0f57). Actions apply to the opened mail and go
   * through SvelteKit form actions (`submit` is the page's enhance callback).
   * HTML mail renders in a sandboxed iframe — no scripts, no same-origin —
   * whose srcdoc carries its own CSP; remote images stay blocked until the
   * reader follows "Show images".
   */
  let {
    reader,
    backHref,
    imagesHref,
    submit,
    busy = false,
    error = null,
    agent = null,
    compose = null,
    draftHref,
    extra,
  }: {
    reader: ReaderView
    backHref: string
    imagesHref: string
    submit: SubmitFunction
    busy?: boolean
    error?: string | null
    /** The server's agent report for `error` ("Copy agent instructions"). */
    agent?: AgentReport | null
    /** Reply / Reply all / Forward of the opened mail (S5); null when nothing can be sent from here. */
    compose?: { reply: string; replyAll: string; forward: string } | null
    /** Opens a draft (a prepared reply) in the compose form. */
    draftHref: (draftId: string) => string
    /** More actions after the built-in ones (the page's label picker). */
    extra?: Snippet
  } = $props()

  let heading = $state<HTMLElement | null>(null)

  /** The page moves focus here after opening a mail. */
  export function focusHeading() {
    heading?.focus()
  }

  const moves = $derived(moveActions(reader.folder))
  const recipients = (msg: ReaderMessage) => [...msg.to, ...msg.cc].map(personFull).join(', ')
  /*
   * A conversation reads like common webmail: the newest mail (on top) and the
   * opened one are expanded, earlier mails collapse to sender, first words and
   * date; a click opens or closes one. `toggled` holds the reader's clicks
   * against that default.
   */
  const toggled = new SvelteSet<string>()
  const now = new Date()
  const many = $derived(reader.messages.length > 1)
  function isOpen(id: string, index: number): boolean {
    const byDefault = index === 0 || id === reader.id
    return toggled.has(id) ? !byDefault : byDefault
  }
  function toggle(id: string) {
    if (!toggled.delete(id)) toggled.add(id)
  }
  /** "Save as PDF" (wish cd8d6a31): the whole thread, printed on the server in this reader's time zone. */
  let printing = $state(false)
  let pdfError = $state<string | null>(null)
  async function savePdf() {
    printing = true
    pdfError = null
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
      const res = await fetch(`/m/email/inbox/pdf/${reader.id}?tz=${encodeURIComponent(tz)}`)
      if (!res.ok) {
        const plain = res.headers.get('content-type')?.startsWith('text/plain') ? await res.text() : ''
        throw new Error(plain || m.email_pdf_failed({ status: res.status }))
      }
      const name = /filename\*=UTF-8''([^;]+)/.exec(res.headers.get('content-disposition') ?? '')?.[1]
      if (!name) throw new Error(m.email_pdf_failed({ status: res.status }))
      const url = URL.createObjectURL(await res.blob())
      const a = document.createElement('a')
      a.href = url
      a.download = decodeURIComponent(name)
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } catch (err) {
      pdfError = err instanceof Error ? err.message : String(err)
    } finally {
      printing = false
    }
  }
  const linkClass =
    'inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-3 text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/60'
</script>

{#snippet who(msg: ReaderMessage)}
  <span class="block truncate text-sm font-medium" title={personFull(msg.from)}
    >{personLabel(msg.from)}
    <span class="font-normal text-muted-foreground">&lt;{msg.from.address}&gt;</span></span
  >
  {#if recipients(msg)}<span class="block truncate text-xs text-muted-foreground"
      >{m.email_inbox_reader_to({ recipients: recipients(msg) })}</span
    >{/if}
  {#if msg.bcc.length > 0}<span class="block truncate text-xs text-muted-foreground" data-testid="inbox-bcc"
      >{m.email_inbox_reader_bcc({ recipients: msg.bcc.map(personFull).join(', ') })}</span
    >{/if}
{/snippet}

{#snippet flagForm(action: string, label: string, testid: string, icon?: boolean)}
  <form method="POST" action={`?/${action}`} use:enhance={submit}>
    <input type="hidden" name="messageId" value={reader.id} />
    <Button type="submit" variant="outline" disabled={busy} data-testid={testid}>
      {#if icon}<Star
          class={action === 'unstar' ? 'fill-current text-amber-500 dark:text-(--tone-yellow)' : ''}
          aria-hidden="true"
        />{/if}
      {label}
    </Button>
  </form>
{/snippet}

<article
  class="flex min-w-0 flex-col"
  aria-labelledby="inbox-reader-heading"
  data-testid="inbox-reader"
  data-message-id={reader.id}
>
  <div class="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2.5">
    <a
      href={backHref}
      class="mr-1 inline-flex items-center gap-1 rounded-md type-body text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
      data-testid="inbox-back"><ArrowLeft class="size-4" aria-hidden="true" />{m.email_inbox_back_to_list()}</a
    >
    <div class="flex flex-wrap items-center gap-2" role="group" aria-label={m.email_inbox_reader_actions()}>
      {#if compose}
        <a href={compose.reply} class={linkClass} data-testid="inbox-reply"
          ><Reply class="size-4" aria-hidden="true" />{m.drive_sheet_comment_reply()}</a
        >
        <a href={compose.replyAll} class={linkClass} data-testid="inbox-reply-all"
          ><ReplyAll class="size-4" aria-hidden="true" />{m.email_inbox_reply_all()}</a
        >
        <a href={compose.forward} class={linkClass} data-testid="inbox-forward"
          ><Forward class="size-4" aria-hidden="true" />{m.email_inbox_forward()}</a
        >
      {/if}
      {#each moves as move (move.folder)}
        <form method="POST" action="?/move" use:enhance={submit}>
          <input type="hidden" name="messageId" value={reader.id} />
          <input type="hidden" name="folder" value={move.folder} />
          <Button
            type="submit"
            variant="outline"
            disabled={busy}
            data-testid={`inbox-move-${move.folder}`}>{move.label}</Button
          >
        </form>
      {/each}
      {#if reader.folder === 'trash'}
        <form
          method="POST"
          action="?/deleteForever"
          use:enhance={(input) => {
            if (!confirm(m.email_inbox_delete_forever_confirm({ count: 1 }))) return input.cancel()
            return submit(input)
          }}
        >
          <input type="hidden" name="messageId" value={reader.id} />
          <Button type="submit" variant="outline" disabled={busy} data-testid="inbox-delete-forever"
            >{m.email_inbox_delete_forever()}</Button
          >
        </form>
      {/if}
      {#if reader.unread}
        {@render flagForm('read', m.email_inbox_mark_read(), 'inbox-mark-read')}
      {:else}
        {@render flagForm('unread', m.email_inbox_mark_unread(), 'inbox-mark-unread')}
      {/if}
      {#if reader.starred}
        {@render flagForm('unstar', m.email_inbox_unstar(), 'inbox-unstar', true)}
      {:else}
        {@render flagForm('star', m.email_inbox_star(), 'inbox-star', true)}
      {/if}
      <Button
        variant="outline"
        disabled={printing}
        aria-busy={printing}
        onclick={() => void savePdf()}
        data-testid="inbox-save-pdf"><Download aria-hidden="true" />{m.email_pdf_save()}</Button
      >
      {@render extra?.()}
    </div>
  </div>

  {#if error}<ErrorNotice
      {error}
      {agent}
      attempted={m.email_inbox_reader_attempted()}
      class="px-4 pt-3"
      testid="inbox-reader-error"
    />{/if}

  {#if pdfError}<ErrorNotice error={pdfError} attempted={m.email_pdf_save()} class="px-4 pt-3" testid="inbox-pdf-error" />{/if}

  <div class="px-4 pt-4">
    <Heading level={3}
      id="inbox-reader-heading"
      bind:ref={heading}
      tabindex={-1}
      class="outline-none"
    >
      {reader.subject || m.email_inbox_no_subject()}
    </Heading>
    <p class="mt-0.5 text-xs text-muted-foreground">
      {m.email_inbox_reader_in_folder({ folder: FOLDER_NAMES[reader.folder]() })}{reader.messages.length > 1
        ? ` · ${m.email_inbox_reader_thread_count({ count: reader.messages.length })}`
        : ''}
    </p>
  </div>

  {#if reader.remoteImagesBlocked}
    <div
      class="mx-4 mt-3 flex flex-wrap items-center gap-3 rounded-lg border border-border px-3 py-2 type-body"
      data-testid="inbox-images-blocked"
    >
      <span class="text-muted-foreground"
        >{m.email_inbox_images_blocked()}</span
      >
      <Button href={imagesHref} variant="outline" data-testid="inbox-show-images"
        >{m.email_inbox_show_images()}</Button
      >
    </div>
  {/if}

  <ol
    class="mx-3 mb-4 mt-3 divide-y divide-border overflow-hidden rounded-lg border border-border sm:mx-4"
    aria-label={m.email_inbox_thread_label()}
  >
    {#each reader.messages as msg, i (msg.id)}
      {@const open = isOpen(msg.id, i)}
      <li
        data-testid={`inbox-thread-${msg.id}`}
        data-open={open ? 'true' : 'false'}
        aria-current={msg.id === reader.id ? 'true' : undefined}
      >
        {#if !open}
          <button
            type="button"
            class="flex w-full min-w-0 items-center gap-3 px-3 py-2.5 text-left outline-none hover:bg-muted/50 focus-visible:bg-muted/50 sm:px-4"
            aria-expanded="false"
            onclick={() => toggle(msg.id)}
            data-testid={`inbox-thread-expand-${msg.id}`}
          >
            <span class="w-28 shrink-0 truncate text-sm sm:w-40 {msg.unread ? 'font-semibold' : 'font-medium'}"
              >{personLabel(msg.from)}</span
            >
            <span class="min-w-0 flex-1 truncate text-sm text-muted-foreground" data-testid="inbox-thread-snippet"
              >{msg.snippet}</span
            >
            {#if msg.attachments.length > 0}<Paperclip
                class="shrink-0 text-muted-foreground"
                aria-label={m.email_inbox_attachments()}
              />{/if}
            <time class="shrink-0 text-xs text-muted-foreground" datetime={msg.receivedAt} title={fullWhen(msg.receivedAt)}
              >{shortWhen(msg.receivedAt, now)}</time
            >
          </button>
        {:else}
          <header class="flex items-start gap-3 px-3 pt-3 pb-2 sm:px-4">
            {#if many}
              <button
                type="button"
                class="min-w-0 flex-1 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                aria-expanded="true"
                onclick={() => toggle(msg.id)}
                data-testid={`inbox-thread-collapse-${msg.id}`}
              >
                {@render who(msg)}
              </button>
            {:else}
              <span class="min-w-0 flex-1">{@render who(msg)}</span>
            {/if}
            <span class="flex shrink-0 flex-col items-end gap-1 text-xs text-muted-foreground sm:flex-row sm:items-center sm:gap-2">
              {#if msg.id !== reader.id && msg.folder !== reader.folder}<span
                  class="rounded-full border border-border px-1.5">{FOLDER_NAMES[msg.folder]()}</span
                >{/if}
              <time datetime={msg.receivedAt} title={fullWhen(msg.receivedAt)}
                ><span class="sm:hidden">{shortWhen(msg.receivedAt, now)}</span><span class="hidden sm:inline"
                  >{fullWhen(msg.receivedAt)}</span
                ></time
              >
            </span>
          </header>
          {#if msg.attachments.length > 0}
            <div
              class="flex flex-wrap items-center gap-2 px-3 pb-2.5 sm:px-4"
              data-testid="inbox-attachments"
            >
              <span
                class="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground"
                data-testid="inbox-attachments-count"
              >
                <Paperclip class="size-3" aria-hidden="true" />{m.email_inbox_attachments_count({ count: msg.attachments.length })}
              </span>
              <ul class="contents" aria-label={m.email_inbox_attachments()}>
              {#each msg.attachments as a (a.id)}
                <li>
                  {#if a.blocked}
                    <span
                      class="inline-flex items-center gap-1.5 rounded-md border border-destructive/40 px-2 py-1 text-xs text-destructive"
                      data-testid={`inbox-attachment-blocked-${a.id}`}
                    >
                      <Paperclip class="size-3" aria-hidden="true" />{a.filename} · {m.email_inbox_attachment_virus()}
                    </span>
                  {:else if !a.kept}
                    <span
                      class="inline-flex items-center gap-1.5 rounded-md border border-dashed border-border px-2 py-1 text-xs text-muted-foreground"
                      title={m.email_inbox_attachment_not_kept_title()}
                      data-testid={`inbox-attachment-not-kept-${a.id}`}
                      ><Paperclip class="size-3" aria-hidden="true" />{a.filename}
                      <span>{fileSize(a.sizeBytes)} · {m.email_inbox_attachment_not_kept()}</span></span
                    >
                  {:else}
                    <Button
                      variant="outline"
                      size="xs"
                      href={a.href}
                      download={a.filename}
                      rel="external"
                      data-testid={`inbox-attachment-${a.id}`}
                      ><Paperclip aria-hidden="true" />{a.filename}
                      <span class="text-muted-foreground">{fileSize(a.sizeBytes)}</span></Button
                    >
                  {/if}
                </li>
              {/each}
              </ul>
            </div>
          {/if}
          {#if msg.notes}<MailNotes notes={msg.notes} {submit} {busy} />{/if}
          {#if msg.body.kind === 'html'}
            <iframe
              title={m.email_inbox_reader_mail_from({ name: personLabel(msg.from) })}
              sandbox="allow-popups allow-popups-to-escape-sandbox"
              referrerpolicy="no-referrer"
              srcdoc={msg.body.srcdoc}
              class="block h-[28rem] w-full bg-white"
              data-testid="inbox-html-body"
            ></iframe>
          {:else if msg.body.kind === 'text'}
            <pre
              class="overflow-x-auto px-3 pt-1 pb-3 font-sans text-sm break-words whitespace-pre-wrap sm:px-4"
              data-testid="inbox-text-body">{msg.body.text}</pre>
          {:else}
            <p class="px-3 pt-1 pb-3 text-sm text-muted-foreground sm:px-4">{m.email_inbox_no_text()}</p>
          {/if}
          {#if msg.preparedReply}<PreparedReply
              reply={msg.preparedReply}
              href={draftHref(msg.preparedReply.draftId)}
              {submit}
              {busy}
            />{/if}
        {/if}
      </li>
    {/each}
  </ol>
</article>

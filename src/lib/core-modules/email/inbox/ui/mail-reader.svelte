<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- hrefs come from the page, built on resolve('/m/email/inbox'); attachment links are same-origin download routes */
  import type { ReaderMessage, ReaderView } from '../view'
  import type { SubmitFunction } from '@sveltejs/kit'
  import type { Snippet } from 'svelte'
  import ArrowLeft from '@lucide/svelte/icons/arrow-left'
  import Forward from '@lucide/svelte/icons/forward'
  import Paperclip from '@lucide/svelte/icons/paperclip'
  import Reply from '@lucide/svelte/icons/reply'
  import ReplyAll from '@lucide/svelte/icons/reply-all'
  import Star from '@lucide/svelte/icons/star'
  import { enhance } from '$app/forms'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import type { AgentReport } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'
  import { FOLDER_NAMES, fileSize, fullWhen, moveActions, personFull, personLabel } from './display'
  import MailNotes from './mail-notes.svelte'
  import PreparedReply from './prepared-reply.svelte'

  /**
   * The open thread (newest first). Actions apply to the opened mail and go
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

  let heading: HTMLHeadingElement | undefined = $state()

  /** The page moves focus here after opening a mail. */
  export function focusHeading() {
    heading?.focus()
  }

  const moves = $derived(moveActions(reader.folder))
  const recipients = (msg: ReaderMessage) => [...msg.to, ...msg.cc].map(personFull).join(', ')
  const linkClass =
    'inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-3 text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/60'
</script>

{#snippet flagForm(action: string, label: string, testid: string, icon?: boolean)}
  <form method="POST" action={`?/${action}`} use:enhance={submit}>
    <input type="hidden" name="messageId" value={reader.id} />
    <Button type="submit" size="sm" variant="outline" disabled={busy} data-testid={testid}>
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
      class="mr-1 inline-flex items-center gap-1 rounded-md text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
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
            size="sm"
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
          <Button type="submit" size="sm" variant="outline" disabled={busy} data-testid="inbox-delete-forever"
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

  <div class="px-4 pt-4">
    <h3
      id="inbox-reader-heading"
      bind:this={heading}
      tabindex="-1"
      class="text-base font-semibold tracking-tight outline-none"
    >
      {reader.subject || m.email_inbox_no_subject()}
    </h3>
    <p class="mt-0.5 text-xs text-muted-foreground">
      {m.email_inbox_reader_in_folder({ folder: FOLDER_NAMES[reader.folder]() })}{reader.messages.length > 1
        ? ` · ${m.email_inbox_reader_thread_count({ count: reader.messages.length })}`
        : ''}
    </p>
  </div>

  {#if reader.remoteImagesBlocked}
    <div
      class="mx-4 mt-3 flex flex-wrap items-center gap-3 rounded-lg border border-border px-3 py-2 text-[13px]"
      data-testid="inbox-images-blocked"
    >
      <span class="text-muted-foreground"
        >{m.email_inbox_images_blocked()}</span
      >
      <Button href={imagesHref} size="sm" variant="outline" data-testid="inbox-show-images"
        >{m.email_inbox_show_images()}</Button
      >
    </div>
  {/if}

  <ol class="flex flex-col gap-4 px-4 py-4" aria-label={m.email_inbox_thread_label()}>
    {#each reader.messages as msg (msg.id)}
      <li
        class="rounded-lg border border-border"
        data-testid={`inbox-thread-${msg.id}`}
        aria-current={msg.id === reader.id ? 'true' : undefined}
      >
        <header
          class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 border-b border-border px-4 py-2.5"
        >
          <span class="min-w-0">
            <span class="block truncate text-sm font-medium" title={personFull(msg.from)}
              >{personLabel(msg.from)}
              <span class="font-normal text-muted-foreground">&lt;{msg.from.address}&gt;</span></span
            >
            {#if recipients(msg)}<span class="block truncate text-xs text-muted-foreground"
                >{m.email_inbox_reader_to({ recipients: recipients(msg) })}</span
              >{/if}
            {#if msg.bcc.length > 0}<span
                class="block truncate text-xs text-muted-foreground"
                data-testid="inbox-bcc">{m.email_inbox_reader_bcc({ recipients: msg.bcc.map(personFull).join(', ') })}</span
              >{/if}
          </span>
          <span class="flex items-center gap-2 text-xs text-muted-foreground">
            {#if msg.id !== reader.id && msg.folder !== reader.folder}<span
                class="rounded-full border border-border px-1.5">{FOLDER_NAMES[msg.folder]()}</span
              >{/if}
            <time datetime={msg.receivedAt}>{fullWhen(msg.receivedAt)}</time>
          </span>
        </header>
        {#if msg.attachments.length > 0}
          <div
            class="flex flex-wrap items-center gap-2 border-b border-border bg-muted/40 px-4 py-2.5"
            data-testid="inbox-attachments"
          >
            <span
              class="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground"
              data-testid="inbox-attachments-count"
            >
              <Paperclip class="size-3.5" aria-hidden="true" />{m.email_inbox_attachments_count({ count: msg.attachments.length })}
            </span>
            <ul class="contents" aria-label={m.email_inbox_attachments()}>
            {#each msg.attachments as a (a.id)}
              <li>
                {#if a.blocked}
                  <span
                    class="inline-flex items-center gap-1.5 rounded-md border border-destructive/40 px-2 py-1 text-xs text-destructive"
                    data-testid={`inbox-attachment-blocked-${a.id}`}
                  >
                    <Paperclip class="size-3.5" aria-hidden="true" />{a.filename} · {m.email_inbox_attachment_virus()}
                  </span>
                {:else if !a.kept}
                  <span
                    class="inline-flex items-center gap-1.5 rounded-md border border-dashed border-border px-2 py-1 text-xs text-muted-foreground"
                    title={m.email_inbox_attachment_not_kept_title()}
                    data-testid={`inbox-attachment-not-kept-${a.id}`}
                    ><Paperclip class="size-3.5" aria-hidden="true" />{a.filename}
                    <span>{fileSize(a.sizeBytes)} · {m.email_inbox_attachment_not_kept()}</span></span
                  >
                {:else}
                  <a
                    href={a.href}
                    download={a.filename}
                    rel="external"
                    class="inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/60"
                    data-testid={`inbox-attachment-${a.id}`}
                    ><Paperclip class="size-3.5" aria-hidden="true" />{a.filename}
                    <span class="text-muted-foreground">{fileSize(a.sizeBytes)}</span></a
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
            class="block h-[28rem] w-full rounded-b-lg bg-white"
            data-testid="inbox-html-body"
          ></iframe>
        {:else if msg.body.kind === 'text'}
          <pre
            class="overflow-x-auto px-4 py-3 font-sans text-sm break-words whitespace-pre-wrap"
            data-testid="inbox-text-body">{msg.body.text}</pre>
        {:else}
          <p class="px-4 py-3 text-sm text-muted-foreground">{m.email_inbox_no_text()}</p>
        {/if}
        {#if msg.preparedReply}<PreparedReply
            reply={msg.preparedReply}
            href={draftHref(msg.preparedReply.draftId)}
            {submit}
            {busy}
          />{/if}
      </li>
    {/each}
  </ol>
</article>

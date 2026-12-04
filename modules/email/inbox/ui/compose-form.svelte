<script lang="ts">
  import type { ComposeDraft } from '../send'
  import type { Suggestion } from './recipient-field'
  import type { SubmitFunction } from '@sveltejs/kit'
  import Maximize2 from '@lucide/svelte/icons/maximize-2'
  import Minimize2 from '@lucide/svelte/icons/minimize-2'
  import Minus from '@lucide/svelte/icons/minus'
  import Paperclip from '@lucide/svelte/icons/paperclip'
  import X from '@lucide/svelte/icons/x'
  import { onMount, tick } from 'svelte'
  import { enhance } from '$app/forms'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { Textarea } from '$lib/components/ui/textarea'
  import type { AgentReport } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'
  import { fileSize } from './display'
  import RecipientInput from './recipient-input.svelte'

  /**
   * The compose form (S5): new mail, reply, reply all, forward. A plain
   * multipart POST to ?/send with `use:enhance` (`submit` is the page's
   * callback). Fields are this component's own state, so nothing typed is lost
   * when a send fails or the page reloads its data while you write.
   */
  let {
    draft,
    submit,
    discardHref,
    busy = false,
    error = null,
    agent = null,
    suggest = suggestFromServer,
  }: {
    draft: ComposeDraft
    submit: SubmitFunction
    discardHref: string
    busy?: boolean
    error?: string | null
    /** The server's agent report for `error` ("Copy agent instructions"). */
    agent?: AgentReport | null
    /** Address autocomplete (the registry read email.recipient_suggest, via the page's GET). */
    suggest?: (query: string) => Promise<Suggestion[]>
  } = $props()

  async function suggestFromServer(query: string): Promise<Suggestion[]> {
    const res = await fetch(`/m/email/inbox/recipients?q=${encodeURIComponent(query)}`)
    if (!res.ok) throw new Error(`Address suggestions failed (${res.status}).`)
    return ((await res.json()) as { suggestions: Suggestion[] }).suggestions
  }

  const TITLES: Record<ComposeDraft['mode'], () => string> = {
    new: m.email_inbox_new_mail,
    reply: m.drive_sheet_comment_reply,
    replyAll: m.email_inbox_reply_all,
    forward: m.email_inbox_forward,
  }

  // The form starts from the draft once; later reloads of the page's data never overwrite what was typed.
  // svelte-ignore state_referenced_locally
  const start = draft
  let from = $state(start.fromMailboxId ?? '')
  let to = $state(start.to)
  let cc = $state(start.cc)
  let bcc = $state('')
  let showBcc = $state(false)
  let subject = $state(start.subject)
  let body = $state(start.body)

  let toInput: HTMLInputElement | null = $state(null)
  let bodyInput: HTMLTextAreaElement | null = $state(null)
  let bccInput: HTMLInputElement | null = $state(null)

  const fromLabel = (c: ComposeDraft['fromChoices'][number]) =>
    c.name ? `${c.name} <${c.address}>` : c.address
  const fixedFrom = $derived(draft.fromChoices.find((c) => c.id === from) ?? null)

  async function revealBcc() {
    showBcc = true
    await tick()
    bccInput?.focus()
  }

  onMount(() => {
    // A reply starts above the quoted text; new mail and forwards start at To.
    if (start.mode === 'reply' || start.mode === 'replyAll') {
      bodyInput?.focus()
      bodyInput?.setSelectionRange(0, 0)
      if (bodyInput) bodyInput.scrollTop = 0
    } else toInput?.focus()
  })

  /**
   * The compose window (wish 498da734): a Gmail-style window over the inbox,
   * bottom-right, that grows to a large window or minimises to its title bar
   * (the form stays mounted, so nothing typed is lost). On phones it is full
   * screen. Pure view state.
   */
  type Size = 'normal' | 'large' | 'minimised'
  let size = $state<Size>('normal')
  const windowClass = $derived(
    size === 'minimised'
      ? 'inset-x-0 bottom-0 md:left-auto md:right-4 md:w-80'
      : size === 'large'
        ? 'inset-0 md:inset-x-[6vw] md:inset-y-[5vh]'
        : 'inset-0 md:inset-auto md:right-4 md:bottom-0 md:h-[min(42rem,88vh)] md:w-[min(40rem,calc(100vw-2rem))]',
  )

  const fieldClass = 'grid gap-1 sm:grid-cols-[4.5rem_minmax(0,1fr)] sm:items-center sm:gap-3'
  const labelClass = 'text-[13px] text-muted-foreground'
</script>

<section
  class="fixed z-50 flex min-w-0 flex-col overflow-hidden border border-border bg-background shadow-2xl md:rounded-t-lg {size ===
  'large'
    ? 'md:rounded-lg'
    : ''} {windowClass}"
  role="dialog"
  aria-labelledby="compose-heading"
  data-testid="compose"
  data-mode={draft.mode}
  data-size={size}
>
  <header class="flex shrink-0 items-center gap-1 border-b border-border bg-muted/60 py-1.5 pr-1.5 pl-4">
    {#if size === 'minimised'}
      <button
        type="button"
        class="min-w-0 flex-1 truncate text-left text-sm font-semibold"
        onclick={() => (size = 'normal')}
        aria-label={m.drive_bulk_restore()}
        ><span id="compose-heading">{subject.trim() || TITLES[draft.mode]()}</span></button
      >
    {:else}
      <h3 id="compose-heading" class="min-w-0 flex-1 truncate text-sm font-semibold tracking-tight">
        {TITLES[draft.mode]()}
      </h3>
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label={m.email_inbox_compose_minimise()}
        onclick={() => (size = 'minimised')}><Minus aria-hidden="true" /></Button
      >
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        class="hidden md:inline-flex"
        aria-label={size === 'large' ? m.email_inbox_compose_shrink() : m.email_inbox_compose_expand()}
        onclick={() => (size = size === 'large' ? 'normal' : 'large')}
        >{#if size === 'large'}<Minimize2 aria-hidden="true" />{:else}<Maximize2
            aria-hidden="true"
          />{/if}</Button
      >
    {/if}
    <Button href={discardHref} size="icon-sm" variant="ghost" aria-label={m.graph_close()}
      ><X aria-hidden="true" /></Button
    >
  </header>
  <form
    method="POST"
    action="?/send"
    enctype="multipart/form-data"
    use:enhance={submit}
    class="min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-4 {size === 'minimised'
      ? 'hidden'
      : 'flex'}"
    hidden={size === 'minimised'}
    aria-busy={busy}
  >

    {#if draft.blocked}
      <p class="text-sm text-destructive" role="alert" data-testid="compose-blocked">
        {draft.blocked}
      </p>
    {/if}
    {#if error}
      <ErrorNotice
        {error}
        {agent}
        attempted={m.email_inbox_compose_attempted()}
        testid="compose-error"
      />
    {/if}

    <input type="hidden" name="mode" value={draft.mode} />
    <input type="hidden" name="parentId" value={draft.parentId ?? ''} />

    <div class={fieldClass}>
      <label for="compose-from" class={labelClass}>{m.email_inbox_compose_from()}</label>
      {#if draft.mode === 'new' && draft.fromChoices.length > 1}
        <select
          id="compose-from"
          name="mailboxId"
          bind:value={from}
          class="h-8 min-w-0 rounded-md border border-input bg-background px-2.5 text-sm"
          data-testid="compose-from"
        >
          {#each draft.fromChoices as c (c.id)}
            <option value={c.id}>{fromLabel(c)}</option>
          {/each}
        </select>
      {:else}
        <input type="hidden" name="mailboxId" value={from} />
        <output id="compose-from" class="truncate text-sm" data-testid="compose-from"
          >{fixedFrom ? fromLabel(fixedFrom) : '—'}</output
        >
      {/if}
    </div>

    <div class={fieldClass}>
      <label for="compose-to" class={labelClass}>{m.email_inbox_compose_to()}</label>
      <RecipientInput id="compose-to" name="to" bind:ref={toInput} bind:value={to} {suggest} testid="compose-to" />
    </div>
    <div class={fieldClass}>
      <label for="compose-cc" class={labelClass}>{m.email_inbox_compose_cc()}</label>
      <div class="flex min-w-0 items-center gap-2">
        <RecipientInput id="compose-cc" name="cc" bind:value={cc} {suggest} testid="compose-cc" />
        {#if !showBcc}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onclick={revealBcc}
            aria-controls="compose-bcc-row"
            aria-expanded="false"
            data-testid="compose-show-bcc">{m.email_inbox_compose_bcc()}</Button
          >
        {/if}
      </div>
    </div>
    {#if showBcc}
      <div class={fieldClass} id="compose-bcc-row">
        <label for="compose-bcc" class={labelClass}>{m.email_inbox_compose_bcc()}</label>
        <RecipientInput
          id="compose-bcc"
          name="bcc"
          bind:ref={bccInput}
          bind:value={bcc}
          {suggest}
          testid="compose-bcc"
        />
      </div>
    {:else}
      <input type="hidden" name="bcc" value={bcc} />
    {/if}
    <div class={fieldClass}>
      <label for="compose-subject" class={labelClass}>{m.email_inbox_compose_subject()}</label>
      <Input
        id="compose-subject"
        name="subject"
        bind:value={subject}
        maxlength={500}
        class="h-8"
        data-testid="compose-subject"
      />
    </div>

    <label for="compose-body" class="sr-only">{m.coworkers_message()}</label>
    <Textarea
      id="compose-body"
      name="body"
      bind:ref={bodyInput}
      bind:value={body}
      rows={14}
      class="min-h-[14rem] flex-1 font-sans text-sm"
      data-testid="compose-body"
    />

    {#if draft.forwarded.length > 0 || draft.notForwarded.length > 0}
      <ul
        class="flex flex-wrap gap-2"
        aria-label={m.email_inbox_compose_forwarded_attachments()}
        data-testid="compose-forwarded"
      >
        {#each draft.forwarded as a, i (i)}
          <li
            class="inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs"
          >
            <Paperclip class="size-3.5" aria-hidden="true" />{a.filename}
            <span class="text-muted-foreground">{fileSize(a.sizeBytes)}</span>
          </li>
        {/each}
        {#each draft.notForwarded as a, i (i)}
          <li
            class="inline-flex items-center gap-1.5 rounded-md border border-dashed border-border px-2 py-1 text-xs text-muted-foreground"
            data-testid="compose-not-forwarded"
          >
            <Paperclip class="size-3.5" aria-hidden="true" />{a.filename} · {m.email_inbox_compose_not_included({ reason: a.reason })}
          </li>
        {/each}
      </ul>
    {/if}

    <div class="grid gap-1">
      <label for="compose-attachments" class={labelClass}>{m.email_inbox_compose_attach()}</label
      >
      <input
        id="compose-attachments"
        name="attachments"
        type="file"
        multiple
        class="text-sm file:mr-3 file:rounded-md file:border file:border-input file:bg-background file:px-2.5 file:py-1 file:text-sm"
        data-testid="compose-attachments"
      />
    </div>

    <div class="flex flex-wrap items-center gap-2 pt-1">
      <Button
        type="submit"
        size="sm"
        disabled={busy || draft.blocked !== null}
        data-testid="compose-send">{busy ? m.email_inbox_compose_sending() : m.wish_composer_send()}</Button
      >
      <Button href={discardHref} size="sm" variant="outline" data-testid="compose-discard"
        >{m.email_inbox_compose_discard()}</Button
      >
      {#if busy}<span class="text-xs text-muted-foreground" role="status">{m.email_inbox_compose_sending()}</span>{/if}
    </div>
  </form>
</section>

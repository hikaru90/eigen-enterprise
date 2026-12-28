<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import type { ComposeDraft, SavedDraft } from '../send'
  import type { DraftSaveError, DraftSaveResult, DraftSaverStatus } from './draft-saver'
  import type { Person, Suggestion } from './recipient-field'
  import type { SubmitFunction } from '@sveltejs/kit'
  import Maximize2 from '@lucide/svelte/icons/maximize-2'
  import Minimize2 from '@lucide/svelte/icons/minimize-2'
  import Minus from '@lucide/svelte/icons/minus'
  import Paperclip from '@lucide/svelte/icons/paperclip'
  import SignatureIcon from '@lucide/svelte/icons/signature'
  import X from '@lucide/svelte/icons/x'
  import { onDestroy, onMount, tick } from 'svelte'
  import { enhance } from '$app/forms'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { NativeSelect } from '$lib/components/ui/native-select'
  import { Textarea } from '$lib/components/ui/textarea'
  import type { AgentReport, ShownError } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'
  import { fileSize } from './display'
  import { DraftSaver } from './draft-saver'
  import { placeSignature } from '../signature'
  import RecipientInput from './recipient-input.svelte'
  import SignatureDialog from './signature-dialog.svelte'

  /**
   * The compose form (S5): new mail, reply, reply all, forward. A plain
   * multipart POST to ?/send with `use:enhance` (`submit` is the page's
   * callback). Fields are this component's own state, so nothing typed is lost
   * when a send fails or the page reloads its data while you write.
   *
   * Drafts: every edit is saved after a short pause (`save`, the page's ?/saveDraft), files as soon
   * as they are picked; Save draft does it at once, closing keeps the draft, Discard deletes it. When
   * the draft changed elsewhere nothing is overwritten: the person opens that version or keeps
   * theirs as a draft of its own.
   */
  let {
    draft,
    submit,
    save,
    discard,
    openSaved,
    close,
    discardHref,
    saveSignature,
    busy = false,
    error = null,
    agent = null,
    suggest = suggestFromServer,
    company = companyFromServer,
  }: {
    draft: ComposeDraft
    submit: SubmitFunction
    /** Saves the form as a draft (creates it on the first save). */
    save: (form: FormData) => Promise<DraftSaveResult<SavedDraft>>
    /** Deletes the saved draft; null when done. */
    discard: (draft: SavedDraft) => Promise<DraftSaveError | null>
    /** Opens the draft as it is saved now, in place of this form. */
    openSaved: (draftId: string) => void
    /** Leaves the form (to discardHref). */
    close: () => void
    discardHref: string
    /** Saves this person's signature for a mailbox (the page's ?/saveSignature). */
    saveSignature: (mailboxId: string, text: string) => Promise<ShownError | null>
    busy?: boolean
    error?: string | null
    /** The server's agent report for `error` ("Copy agent instructions"). */
    agent?: AgentReport | null
    /** Address autocomplete (the registry read email.recipient_suggest, via the page's GET). */
    suggest?: (query: string) => Promise<Suggestion[]>
    /** Every person in the company for "Whole company" (the same read with company: true). */
    company?: () => Promise<Person[]>
  } = $props()

  async function suggestFromServer(query: string): Promise<Suggestion[]> {
    const res = await fetch(`/m/email/inbox/recipients?q=${encodeURIComponent(query)}`)
    if (!res.ok) throw new Error(`Address suggestions failed (${res.status}).`)
    return ((await res.json()) as { suggestions: Suggestion[] }).suggestions
  }

  async function companyFromServer(): Promise<Person[]> {
    const res = await fetch('/m/email/inbox/recipients?company=1')
    if (!res.ok) throw new Error(`The company's addresses failed to load (${res.status}).`)
    return ((await res.json()) as { company: Person[] }).company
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
  let bcc = $state(start.bcc)
  let showBcc = $state(start.bcc.trim() !== '')
  let subject = $state(start.subject)

  // ── the signature (wish 333c71dd): already in a new form's text; this opens and changes it ──
  let editingSignature = $state(false)
  /** What is saved per mailbox; the dialog's changes land here before the page reloads. */
  let signatures = $state.raw<Record<string, string | null>>(Object.fromEntries(start.fromChoices.map((c) => [c.id, c.signature])))
  /** The signature this form last put in the text. */
  // svelte-ignore state_referenced_locally
  let placed = signatures[from] ?? null
  function sign(next: string | null, add: boolean) {
    body = placeSignature(body, { previous: placed, next, quoted: start.quoted, add })
    placed = next
    saver.edited()
  }
  function signatureSaved(text: string | null) {
    signatures = { ...signatures, [from]: text }
    sign(text, true)
  }
  let body = $state(start.body)

  // ── the draft ───────────────────────────────────────────────────────────────
  let saved = $state.raw<SavedDraft | null>(start.saved?.gone ? null : start.saved)
  /** Picked files not yet in the saved draft. */
  let files = $state.raw<File[]>([])
  let removed = $state.raw<string[]>([])
  /** Keep mine: the draft whose files the new one takes along. */
  let copyFrom: SavedDraft | null = null
  let status = $state<DraftSaverStatus>('clean')
  let saveError = $state.raw<DraftSaveError | null>(null)
  let discarding = $state(false)
  /** Sent, discarded, or given up for the other version: nothing is left to keep. */
  let finished = $state(false)
  let left = false
  const origin = $derived(saved?.origin ?? 'person')
  /** The page reloaded and the open draft is no longer there (sent or deleted elsewhere). */
  const gone = $derived(
    !busy &&
      !finished &&
      (status === 'gone' ||
        (draft.saved?.gone === true && (saved === null || saved.id === draft.saved.id))),
  )
  const keptFiles = $derived(saved?.attachments.filter((a) => !removed.includes(a.id)) ?? [])

  /** Which files a request takes along; `sent` names them so later picks stay. */
  function addDraftTo(form: FormData): { files: File[]; removed: string[] } {
    form.set('draftId', saved?.id ?? '')
    form.set('draftVersion', saved ? String(saved.version) : '')
    form.delete('attachments')
    for (const f of files) form.append('attachments', f)
    for (const id of removed) form.append('removeAttachment', id)
    if (!saved && copyFrom) {
      form.set('copyFrom', copyFrom.id)
      for (const a of copyFrom.attachments) if (!removed.includes(a.id)) form.append('copyAttachment', a.id)
    }
    return { files, removed }
  }
  function adopt(next: SavedDraft, sent: { files: File[]; removed: string[] }) {
    saved = next
    copyFrom = null
    files = files.filter((f) => !sent.files.includes(f))
    removed = removed.filter((id) => !sent.removed.includes(id))
  }

  let inFlight: { files: File[]; removed: string[] } = { files: [], removed: [] }
  const saver = new DraftSaver<SavedDraft>({
    save: async () => {
      const form = new FormData()
      form.set('mode', start.mode)
      form.set('parentId', start.parentId ?? '')
      form.set('mailboxId', from)
      form.set('to', to)
      form.set('cc', cc)
      form.set('bcc', bcc)
      form.set('subject', subject)
      form.set('body', body)
      inFlight = addDraftTo(form)
      try {
        const result = await save(form)
        if (!left || (result.kind !== 'conflict' && result.kind !== 'gone')) return result
        // The form is already closed: nobody can choose, so the text is kept as a draft of its own.
        form.set('draftId', '')
        form.set('draftVersion', '')
        return await save(form)
      } catch (err) {
        console.error('[inbox] saving a draft failed', err)
        return { kind: 'failed', error: m.email_draft_save_failed(), agent: null }
      }
    },
    onsaved: (next) => adopt(next, inFlight),
    onstatus: (next, error) => {
      status = next
      saveError = error
    },
  })

  function edited(event: Event) {
    // The file input has its own handler.
    if (event.target instanceof HTMLInputElement && event.target.type === 'file') return
    saver.edited()
  }
  function pickFiles(event: Event) {
    const input = event.currentTarget as HTMLInputElement
    files = [...files, ...(input.files ?? [])]
    input.value = ''
    saver.edited()
    void saver.flush()
  }
  function dropFile(file: File) {
    files = files.filter((f) => f !== file)
    saver.edited()
  }
  function removeKept(id: string) {
    removed = [...removed, id]
    saver.edited()
  }

  /** Mine stays as it is on screen and becomes a draft of its own; the other version stays too. */
  function keepMine() {
    copyFrom = status === 'conflict' ? saved : null
    saved = null
    void saver.unblock()
  }
  function openOther() {
    const id = saved?.id
    finished = true
    saver.stop()
    if (id) openSaved(id)
  }

  async function closeForm(event: MouseEvent) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    await saver.flush()
    // Not saved: the form stays open and says why.
    if (status === 'failed' || status === 'conflict' || status === 'gone') return
    close()
  }
  async function discardForm(event: MouseEvent) {
    event.preventDefault()
    if (discarding) return
    discarding = true
    const notMine = status === 'conflict' || gone
    await saver.hold()
    const failed = saved && !notMine ? await discard(saved) : null
    discarding = false
    if (failed) {
      saver.resume()
      status = 'failed'
      saveError = failed
      return
    }
    finished = true
    saver.stop()
    close()
  }

  /** Send waits for a running save, then sends the saved draft with what is on screen. */
  const sendForm: SubmitFunction = async (input) => {
    await saver.hold()
    const sent = addDraftTo(input.formData)
    const after = await submit(input)
    return async (opts) => {
      const { result } = opts
      if (result.type === 'success') {
        finished = true
        saver.stop()
      } else {
        const data = result.type === 'failure' ? (result.data as { draft?: SavedDraft; code?: string } | undefined) : undefined
        if (data?.draft) adopt(data.draft, sent)
        if (data?.code === 'conflict' && !data.draft) saver.block('conflict')
        else saver.resume()
      }
      if (typeof after === 'function') await after(opts)
    }
  }

  function onHidden() {
    if (document.visibilityState === 'hidden') void saver.flush()
  }
  onDestroy(() => {
    // Leaving by any link keeps the draft.
    left = true
    if (!finished) {
      if (status === 'conflict' || status === 'gone') keepMine()
      else void saver.flush()
    }
    saver.stop()
  })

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

<svelte:document onvisibilitychange={onHidden} />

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
      <Heading level={3} id="compose-heading" class="flex-1">
        <span class="truncate">{TITLES[draft.mode]()}</span>
      </Heading>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        aria-label={m.email_inbox_compose_minimise()}
        onclick={() => (size = 'minimised')}><Minus aria-hidden="true" /></Button
      >
      <Button
        type="button"
        size="icon"
        variant="ghost"
        class="hidden md:inline-flex"
        aria-label={size === 'large' ? m.email_inbox_compose_shrink() : m.email_inbox_compose_expand()}
        onclick={() => (size = size === 'large' ? 'normal' : 'large')}
        >{#if size === 'large'}<Minimize2 aria-hidden="true" />{:else}<Maximize2
            aria-hidden="true"
          />{/if}</Button
      >
    {/if}
    <Button href={discardHref} onclick={closeForm} size="icon" variant="ghost" aria-label={m.graph_close()}
      ><X aria-hidden="true" /></Button
    >
  </header>
  <form
    method="POST"
    action="?/send"
    enctype="multipart/form-data"
    use:enhance={sendForm}
    oninput={edited}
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

    {#if gone || status === 'conflict'}
      <div
        class="grid gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2.5 type-body"
        role="alert"
        data-testid="draft-conflict"
      >
        <p>{gone ? m.email_draft_gone() : m.email_draft_conflict()}</p>
        <div class="flex flex-wrap gap-2">
          {#if !gone}
            <Button type="button" variant="outline" onclick={openOther}>{m.email_draft_open_other()}</Button>
          {/if}
          <Button type="button" variant="outline" onclick={keepMine}>{m.email_draft_keep_mine()}</Button>
        </div>
      </div>
    {/if}
    {#if saveError}
      <ErrorNotice
        error={saveError.error}
        agent={saveError.agent as AgentReport | null}
        attempted={m.email_draft_save_attempted()}
        testid="draft-save-error"
      />
    {/if}
    {#if origin === 'ai'}
      <p class="rounded-lg border border-border px-3 py-2 type-body text-muted-foreground" data-testid="draft-by-ai">
        {m.email_draft_by_ai_hint()}
      </p>
    {/if}

    <input type="hidden" name="mode" value={draft.mode} />
    <input type="hidden" name="parentId" value={draft.parentId ?? ''} />

    <div class={fieldClass}>
      <label for="compose-from" class={labelClass}>{m.email_inbox_compose_from()}</label>
      {#if draft.mode === 'new' && draft.fromChoices.length > 1}
        <NativeSelect
          id="compose-from"
          name="mailboxId"
          bind:value={from}
          onchange={() => sign(signatures[from] ?? null, false)}
          containerClass="w-full"
          data-testid="compose-from"
        >
          {#each draft.fromChoices as c (c.id)}
            <option value={c.id}>{fromLabel(c)}</option>
          {/each}
        </NativeSelect>
      {:else}
        <input type="hidden" name="mailboxId" value={from} />
        <output id="compose-from" class="truncate text-sm" data-testid="compose-from"
          >{fixedFrom ? fromLabel(fixedFrom) : '—'}</output
        >
      {/if}
    </div>

    <div class={fieldClass}>
      <label for="compose-to" class={labelClass}>{m.email_inbox_compose_to()}</label>
      <RecipientInput id="compose-to" name="to" bind:ref={toInput} bind:value={to} {suggest} {company} onpick={() => saver.edited()} testid="compose-to" />
    </div>
    <div class={fieldClass}>
      <label for="compose-cc" class={labelClass}>{m.email_inbox_compose_cc()}</label>
      <div class="flex min-w-0 items-center gap-2">
        <RecipientInput id="compose-cc" name="cc" bind:value={cc} {suggest} {company} onpick={() => saver.edited()} testid="compose-cc" />
        {#if !showBcc}
          <Button
            type="button"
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
          {company}
          onpick={() => saver.edited()}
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
    <div class="flex items-center">
      <Button
        type="button"
        variant="ghost"
        disabled={busy || from === ''}
        onclick={() => (editingSignature = true)}
        data-testid="compose-signature"><SignatureIcon aria-hidden="true" />{m.email_signature()}</Button
      >
    </div>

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
            <Paperclip class="size-3" aria-hidden="true" />{a.filename}
            <span class="text-muted-foreground">{fileSize(a.sizeBytes)}</span>
          </li>
        {/each}
        {#each draft.notForwarded as a, i (i)}
          <li
            class="inline-flex items-center gap-1.5 rounded-md border border-dashed border-border px-2 py-1 text-xs text-muted-foreground"
            data-testid="compose-not-forwarded"
          >
            <Paperclip class="size-3" aria-hidden="true" />{a.filename} · {m.email_inbox_compose_not_included({ reason: a.reason })}
          </li>
        {/each}
      </ul>
    {/if}

    {#if keptFiles.length > 0 || files.length > 0}
      <ul class="flex flex-wrap gap-2" aria-label={m.email_inbox_attachments()} data-testid="draft-attachments">
        {#each keptFiles as a (a.id)}
          <li class="inline-flex items-center gap-1.5 rounded-md border border-border py-0.5 pr-1 pl-2 text-xs">
            <Paperclip class="size-3" aria-hidden="true" />{a.filename}
            <span class="text-muted-foreground">{fileSize(a.sizeBytes)}</span>
            <Button
              variant="ghost"
              size="icon-xs"
              class="text-muted-foreground"
              aria-label={m.email_draft_remove_file({ name: a.filename })}
              onclick={() => removeKept(a.id)}><X aria-hidden="true" /></Button
            >
          </li>
        {/each}
        {#each files as f (f)}
          <li class="inline-flex items-center gap-1.5 rounded-md border border-dashed border-border py-0.5 pr-1 pl-2 text-xs">
            <Paperclip class="size-3" aria-hidden="true" />{f.name}
            <span class="text-muted-foreground">{fileSize(f.size)}</span>
            <Button
              variant="ghost"
              size="icon-xs"
              class="text-muted-foreground"
              aria-label={m.email_draft_remove_file({ name: f.name })}
              onclick={() => dropFile(f)}><X aria-hidden="true" /></Button
            >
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
        onchange={pickFiles}
        class="text-sm file:mr-3 file:rounded-(--button-radius-xs) file:border-0 file:bg-secondary file:text-secondary-foreground file:px-2.5 file:py-1 file:text-sm"
        data-testid="compose-attachments"
      />
    </div>

    <div class="flex flex-wrap items-center gap-2 pt-1">
      <Button
        type="submit"
        disabled={busy || draft.blocked !== null || gone || status === 'conflict'}
        data-testid="compose-send">{busy ? m.email_inbox_compose_sending() : m.wish_composer_send()}</Button
      >
      <Button
        type="button"
        variant="outline"
        disabled={busy || status === 'saving' || gone || status === 'conflict'}
        onclick={() => void saver.saveNow()}
        data-testid="compose-save-draft">{m.email_draft_save()}</Button
      >
      <Button href={discardHref} onclick={discardForm} variant="ghost" data-testid="compose-discard"
        >{m.email_inbox_compose_discard()}</Button
      >
      {#if busy}<span class="text-xs text-muted-foreground" role="status">{m.email_inbox_compose_sending()}</span>
      {:else if status === 'saving'}<span class="text-xs text-muted-foreground" role="status">{m.email_draft_saving()}</span>
      {:else if status === 'saved'}<span class="text-xs text-muted-foreground" role="status" data-testid="draft-saved">{m.email_draft_saved()}</span>{/if}
    </div>
  </form>
</section>

{#if editingSignature}
  <SignatureDialog
    mailboxId={from}
    address={fixedFrom?.address ?? ''}
    save={saveSignature}
    onsaved={signatureSaved}
    onuse={(text) => sign(text, true)}
    onclose={() => (editingSignature = false)}
  />
{/if}

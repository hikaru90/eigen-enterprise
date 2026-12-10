<script lang="ts" module>
  import type { OwlDoc } from '../../../../../modules/email/platform/templates/owl/studio'

  /** What the AI works on: the whole email, one section, or one element (or its section). */
  export type OwlAiTarget =
    | { kind: 'email' }
    | { kind: 'section'; sectionId: string; label: string }
    | { kind: 'element'; owlId: string; label: string }

  /** A finished AI run's result for the builder (nothing is saved until the person saves). */
  export type OwlAiResult = { doc: OwlDoc; subject?: string | null }
</script>

<script lang="ts">
  import { untrack } from 'svelte'
  import AiStreamFeed from '$lib/components/ai/ai-stream-feed.svelte'
  import { Button } from '$lib/components/ui/button'
  import * as Dialog from '$lib/components/ui/dialog'
  import { Textarea } from '$lib/components/ui/textarea'
  import { applyAiStreamEvent, createAiFeedReducer, readAiStream, type AiFeedLine, type AiStreamEvent } from '$lib/ai/stream-feed'
  import { m } from '$lib/paraglide/messages.js'
  import { serializeOwlDoc } from '../../../../../modules/email/platform/templates/owl/studio'

  /**
   * The builder's AI panel (Owlery's hammer modal and component Pi modal, on the gateway): for
   * the whole email — build it from a description, write its copy, or edit it by instruction; for
   * a section — write its copy or edit it; for an element — edit it or its section. The model's
   * work streams into the feed; Stop aborts it. A finished run hands the changed email to the
   * builder (`onapply`), unsaved. Edits keep their conversation for follow-ups until closed.
   */
  let {
    target,
    endpoint,
    name,
    subject,
    description = '',
    getDoc,
    onapply,
    onclose,
  }: {
    target: OwlAiTarget
    /** The email's AI routes: `/m/email/marketing/emails/<id>/ai`. */
    endpoint: string
    name: string
    subject: string
    /** What the email is for: the compose draft starts from it, every run sends it as context. */
    description?: string
    getDoc: () => OwlDoc
    onapply: (result: OwlAiResult) => void
    onclose: () => void
  } = $props()

  type Mode = 'compose' | 'copy' | 'edit'
  const modes: Mode[] = untrack(() => (target.kind === 'email' ? ['compose', 'copy', 'edit'] : target.kind === 'section' ? ['edit', 'copy'] : ['edit']))
  let mode = $state<Mode>(untrack(() => (target.kind === 'email' && getDoc().sections.length === 0 ? 'compose' : modes[0]!)))
  let draft = $state(untrack(() => (mode === 'compose' ? description : '')))
  let scope = $state<'element' | 'section'>('element')
  let busy = $state(false)
  let status = $state('')
  let failure = $state<string | null>(null)
  let feed = $state<AiFeedLine[]>([])
  let sessionId = $state<string | null>(null)
  let abort: AbortController | null = null

  const title = $derived(
    target.kind === 'email' ? m.email_ai_title_email() : m.email_ai_title_part({ label: target.label }),
  )
  const label = (mo: Mode) => (mo === 'compose' ? m.email_ai_mode_compose() : mo === 'copy' ? m.email_ai_mode_copy() : m.email_ai_mode_edit())

  function setMode(next: Mode) {
    if (busy) return
    mode = next
    if (next === 'compose' && !draft.trim()) draft = description
    failure = null
    status = ''
  }

  async function run() {
    const text = draft.trim()
    if (!text && mode !== 'copy') {
      failure = mode === 'compose' ? m.email_ai_need_description() : m.email_ai_need_instruction()
      return
    }
    const doc = getDoc()
    const body: Record<string, unknown> =
      mode === 'compose'
        ? { name, subject, description: text }
        : mode === 'copy'
          ? { doc: serializeOwlDoc(doc), prompt: text, name, subject, description, ...(target.kind === 'section' ? { sectionId: target.sectionId } : {}) }
          : {
              doc: serializeOwlDoc(doc),
              instruction: text,
              name,
              subject,
              description,
              ...(target.kind === 'section' ? { sectionId: target.sectionId } : {}),
              ...(target.kind === 'element' ? { owlId: target.owlId, scope } : {}),
              ...(sessionId ? { sessionId } : {}),
            }
    const followUp = mode === 'edit' && sessionId !== null
    const reducer = createAiFeedReducer()
    if (followUp) {
      reducer.feed = [...feed]
      reducer.nextId = feed.reduce((n, l) => Math.max(n, l.id), 0)
    }
    applyAiStreamEvent(reducer, { type: 'user', message: text || m.email_ai_copy_default() })
    feed = reducer.feed
    draft = ''
    busy = true
    failure = null
    status = m.email_ai_starting()
    abort = new AbortController()
    try {
      const res = await fetch(`${endpoint}/${mode}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify(body),
        signal: abort.signal,
      })
      if (!res.ok) {
        const out = (await res.json().catch(() => null)) as { message?: string } | null
        throw new Error(out?.message ?? m.email_ai_failed({ status: res.status }))
      }
      let result: (Record<string, unknown> & { doc?: OwlDoc }) | null = null
      await readAiStream(res, (event) => {
        if (event.type === 'done') result = event as typeof result
        else if (event.type === 'error') failure = String(event.message ?? m.email_ai_failed({ status: 500 }))
        else if (event.type === 'cancelled') status = String(event.message ?? m.email_ai_stopped())
        else {
          const s = applyAiStreamEvent(reducer, event as AiStreamEvent)
          feed = reducer.feed
          if (s) status = s
        }
      })
      const done = result as (Record<string, unknown> & { doc?: OwlDoc }) | null
      if (done?.doc) {
        if (typeof done.sessionId === 'string') sessionId = done.sessionId
        onapply({ doc: done.doc, subject: typeof done.subject === 'string' ? done.subject : null })
        const ignored = Array.isArray(done.ignored) && done.ignored.length ? ` ${m.email_ai_left_out({ items: (done.ignored as string[]).join(', ') })}` : ''
        status = `${mode === 'compose' ? m.email_ai_done_compose() : m.email_ai_done()}${ignored}`
        applyAiStreamEvent(reducer, { type: 'step', message: status })
        feed = reducer.feed
      } else if (!failure && status !== m.email_ai_stopped()) {
        failure = m.email_ai_no_result()
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') status = m.email_ai_stopped()
      else failure = err instanceof Error ? err.message : String(err)
    } finally {
      busy = false
      abort = null
    }
  }

  function stop() {
    abort?.abort()
    status = m.email_ai_stopping()
  }

  async function close() {
    if (busy) abort?.abort()
    if (sessionId) {
      const id = sessionId
      sessionId = null
      await fetch(`${endpoint}/edit`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: id }) }).catch(() => null)
    }
    onclose()
  }
</script>

<Dialog.Root
  open={true}
  onOpenChange={(open) => {
    if (!open) void close()
  }}
>
  <Dialog.Content class="max-w-2xl grid-cols-[minmax(0,1fr)]" data-testid="owl-ai-dialog">
    <Dialog.Header>
      <Dialog.Title>{title}</Dialog.Title>
      <Dialog.Description>{m.email_ai_intro()}</Dialog.Description>
    </Dialog.Header>

    {#if modes.length > 1}
      <div class="flex gap-1 rounded-md border border-border p-1" role="tablist">
        {#each modes as mo (mo)}
          <button
            type="button"
            role="tab"
            aria-selected={mode === mo}
            class="rounded px-3 py-1.5 text-sm {mode === mo ? 'bg-muted font-medium' : 'text-muted-foreground hover:bg-muted/50'}"
            disabled={busy}
            onclick={() => setMode(mo)}
            data-testid={`owl-ai-mode-${mo}`}>{label(mo)}</button
          >
        {/each}
      </div>
    {/if}

    {#if mode === 'compose' && getDoc().sections.length > 0}
      <p class="rounded-md border border-border bg-muted/30 px-3 py-2 text-sm">{m.email_ai_compose_replaces({ count: getDoc().sections.length })}</p>
    {/if}
    {#if mode === 'edit' && target.kind === 'element'}
      <div class="flex items-center gap-3 text-sm" role="radiogroup" aria-label={m.email_ai_scope()}>
        <label class="flex items-center gap-1.5"><input type="radio" bind:group={scope} value="element" disabled={busy} />{m.email_ai_scope_element()}</label>
        <label class="flex items-center gap-1.5"><input type="radio" bind:group={scope} value="section" disabled={busy} />{m.email_ai_scope_section()}</label>
      </div>
    {/if}

    <label class="grid gap-1.5 text-sm">
      <span class="font-medium">{mode === 'compose' ? m.email_ai_description() : mode === 'copy' ? m.email_ai_copy_prompt() : m.email_ai_instruction()}</span>
      <Textarea
        rows={4}
        bind:value={draft}
        disabled={busy}
        placeholder={mode === 'compose' ? m.email_ai_compose_placeholder() : mode === 'copy' ? m.email_ai_copy_placeholder() : m.email_ai_edit_placeholder()}
        onkeydown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            void run()
          }
        }}
        data-testid="owl-ai-input"
      />
      {#if mode === 'edit' && sessionId}<span class="text-xs text-muted-foreground">{m.email_ai_follow_up_hint()}</span>{/if}
    </label>

    <AiStreamFeed lines={feed} {busy} {status} error={failure} />

    <Dialog.Footer>
      <Button variant="outline" onclick={() => void close()} data-testid="owl-ai-close">{m.email_ai_close()}</Button>
      {#if busy}
        <Button variant="outline" onclick={stop} data-testid="owl-ai-stop">{m.email_ai_stop()}</Button>
      {:else}
        <Button onclick={() => void run()} data-testid="owl-ai-run">
          {mode === 'compose' ? m.email_ai_run_compose() : mode === 'copy' ? m.email_ai_run_copy() : sessionId ? m.email_ai_run_follow_up() : m.email_ai_run_edit()}
        </Button>
      {/if}
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>

<script lang="ts" module>
  /** What the DM shows of one team question (a slice of questions.list's view). */
  export type DmQuestion = {
    id: string
    text: string
    mine: boolean
    /** Open, asked of the viewer by the other person, not answered by the viewer yet (questions.list's forMe). */
    forMe: boolean
    answers: Array<{ id: string; text?: string }>
  }
</script>

<script lang="ts">
  import MessageCircleQuestion from '@lucide/svelte/icons/message-circle-question-mark'
  import X from '@lucide/svelte/icons/x'
  import { onMount } from 'svelte'
  import { resolve } from '$app/paths'
  import * as Dialog from '$lib/components/ui/dialog'
  import { m as msg } from '$lib/paraglide/messages.js'
  import DictationField from '$lib/voice/dictation-field.svelte'

  /**
   * Questions in a DM (wish: "I don't see questions in Messages, for each person"):
   * a header button "Questions to members" with the count of open questions the
   * two asked each other by name. It opens a pop-up over the conversation (wish:
   * stay in Messages) that lists them, answers the ones asked of you and asks this
   * person a new one. `load` / `ask` / `answer` are the page's calls to
   * /api/messages/questions/[personId] (questions.list with_person / questions.ask /
   * questions.answer) — the same registry tools the CLI and the assistant use.
   */
  let {
    person,
    load,
    ask,
    answer,
  }: {
    person: { id: string; name: string }
    load: (personId: string) => Promise<DmQuestion[]>
    ask: (personId: string, text: string) => Promise<void>
    answer: (questionId: string, text: string) => Promise<void>
  } = $props()

  let questions = $state<DmQuestion[] | null>(null)
  let open = $state(false)
  let text = $state('')
  let sending = $state(false)
  let asked = $state(false)
  let error = $state<string | null>(null)
  let inputEl = $state<HTMLInputElement | null>(null)
  let drafts = $state<Record<string, string>>({})
  let answering = $state<string | null>(null)
  let answered = $state(false)

  async function refresh() {
    try {
      questions = await load(person.id)
    } catch (err) {
      error = `${msg.messages_dm_questions_load_failed()}: ${err instanceof Error ? err.message : String(err)}`
    }
  }

  onMount(() => {
    void refresh()
  })

  async function submit(e: SubmitEvent) {
    e.preventDefault()
    const q = text.trim()
    if (!q || sending) return
    sending = true
    error = null
    asked = false
    try {
      await ask(person.id, q)
      text = ''
      asked = true
      await refresh()
    } catch (err) {
      error = `${msg.messages_dm_questions_ask_failed()}: ${err instanceof Error ? err.message : String(err)}`
    } finally {
      sending = false
    }
  }

  async function submitAnswer(e: SubmitEvent, questionId: string) {
    e.preventDefault()
    const a = (drafts[questionId] ?? '').trim()
    if (!a || answering) return
    answering = questionId
    error = null
    answered = false
    try {
      await answer(questionId, a)
      drafts[questionId] = ''
      answered = true
      await refresh()
    } catch (err) {
      error = `${msg.messages_dm_questions_answer_failed()}: ${err instanceof Error ? err.message : String(err)}`
    } finally {
      answering = null
    }
  }

  function setOpen(next: boolean) {
    open = next
    if (!next) {
      asked = false
      answered = false
      error = null
    }
  }

  const count = $derived(questions?.length ?? 0)
</script>

<button
  type="button"
  class="flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border px-2 text-xs font-semibold hover:bg-foreground/[0.04]"
  aria-label={msg.messages_dm_questions_label({ name: person.name })}
  title={msg.messages_dm_questions_label({ name: person.name })}
  aria-haspopup="dialog"
  aria-expanded={open}
  data-testid="messages-dm-questions"
  data-count={count}
  onclick={() => setOpen(true)}
>
  <MessageCircleQuestion class="size-4" aria-hidden="true" />
  <span class="hidden sm:inline">{msg.messages_dm_questions()}</span>
  {#if count > 0}
    <span class="tabular-nums" data-testid="messages-dm-questions-count">{count}</span>
  {/if}
</button>

<Dialog.Root {open} onOpenChange={setOpen}>
  <Dialog.Content
    class="max-h-[90dvh] w-[calc(100vw-2rem)] max-w-md gap-3 overflow-y-auto p-4 sm:p-5"
    data-testid="messages-dm-questions-panel"
  >
    <Dialog.Header class="flex-row items-start justify-between gap-2 text-left">
      <div class="min-w-0">
        <Dialog.Title>{msg.messages_dm_questions()}</Dialog.Title>
        <Dialog.Description>{msg.messages_dm_questions_dialog_line({ name: person.name })}</Dialog.Description>
      </div>
      <Dialog.Close
        class="flex size-8 shrink-0 items-center justify-center rounded-md hover:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={msg.messages_dm_questions_close()}
        data-testid="messages-dm-questions-close"
      >
        <X class="size-4" aria-hidden="true" />
      </Dialog.Close>
    </Dialog.Header>

    {#if questions && questions.length > 0}
      <ul class="flex flex-col gap-1">
        {#each questions as q (q.id)}
          <li class="rounded-md border border-border px-3 py-2" data-testid="messages-dm-question">
            <p class="text-xs text-muted-foreground">
              {q.mine
                ? msg.messages_dm_questions_from_you()
                : msg.messages_dm_questions_from_them({ name: person.name })}
            </p>
            <p class="text-sm break-words">{q.text}</p>
            {#if q.answers.length > 0}
              <p class="mt-1 text-xs text-muted-foreground">
                {msg.messages_dm_questions_answers({ count: q.answers.length })}
              </p>
            {/if}
            {#if q.forMe}
              <form
                class="mt-2 flex gap-1"
                onsubmit={(e) => submitAnswer(e, q.id)}
                data-testid="messages-dm-questions-answer"
              >
                <input
                  class="h-8 w-full min-w-0 rounded-md border border-border bg-background px-2 text-sm"
                  aria-label={msg.messages_dm_questions_answer_label({ question: q.text })}
                  placeholder={msg.messages_dm_questions_answer_placeholder()}
                  maxlength="4000"
                  bind:value={drafts[q.id]}
                />
                <button
                  type="submit"
                  class="h-8 shrink-0 rounded-md border border-border px-2 text-xs font-semibold hover:bg-foreground/[0.04] disabled:opacity-50"
                  disabled={answering !== null || !(drafts[q.id] ?? '').trim()}
                  >{msg.messages_dm_questions_answer()}</button
                >
              </form>
            {/if}
          </li>
        {/each}
      </ul>
    {:else if questions}
      <p class="text-sm text-muted-foreground" data-testid="messages-dm-questions-empty">
        {msg.messages_dm_questions_empty()}
      </p>
    {/if}

    <form class="flex gap-1 border-t border-border pt-3" onsubmit={submit} data-testid="messages-dm-questions-ask">
      <DictationField field={inputEl} kind="input" testid="messages-dm-questions-voice" class="flex-1">
        <input
          bind:this={inputEl}
          class="h-8 w-full min-w-0 rounded-md border border-border bg-background pr-9 pl-2 text-sm"
          aria-label={msg.messages_dm_questions_ask_label({ name: person.name })}
          placeholder={msg.messages_dm_questions_ask_placeholder({ name: person.name })}
          maxlength="500"
          bind:value={text}
          data-testid="messages-dm-questions-input"
        />
      </DictationField>
      <button
        type="submit"
        class="h-8 shrink-0 rounded-md border border-border px-2 text-xs font-semibold hover:bg-foreground/[0.04] disabled:opacity-50"
        disabled={sending || !text.trim()}>{msg.messages_dm_questions_ask()}</button
      >
    </form>
    {#if asked}
      <p class="text-xs text-muted-foreground" role="status" data-testid="messages-dm-questions-asked">
        {msg.messages_dm_questions_asked({ name: person.name })}
      </p>
    {/if}
    {#if answered}
      <p class="text-xs text-muted-foreground" role="status" data-testid="messages-dm-questions-answered">
        {msg.messages_dm_questions_answered({ name: person.name })}
      </p>
    {/if}
    {#if error}
      <p class="text-xs text-destructive" role="alert" data-testid="messages-dm-questions-error">{error}</p>
    {/if}
    <a
      href={resolve('/m/memory/questions')}
      class="text-xs text-muted-foreground underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring"
      data-testid="messages-dm-questions-all">{msg.messages_dm_questions_open_all()}</a
    >
  </Dialog.Content>
</Dialog.Root>

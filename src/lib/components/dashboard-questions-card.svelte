<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import type { Snippet } from 'svelte'
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { m } from '$lib/paraglide/messages.js'
  import DictationField from '$lib/voice/dictation-field.svelte'
  import type { TeamQuestionView } from '$lib/server/memory/team-questions/service'

  /**
   * Questions for me, on my dashboard (wishes f3fc516e, 3c1481b9): the team
   * questions asked of me that I have not answered yet (questions.list
   * for_me), each answerable right here — the answer posts to Memory ›
   * Questions' own action (questions.answer) — or opened there. Hidden when
   * none is open for me.
   */
  let {
    questions,
    done,
  }: {
    questions: TeamQuestionView[]
    /** The dashboard's Done tick for one question (wish 10323d4d): off my list, the question stays open for others. */
    done?: Snippet<[string]>
  } = $props()

  const page = resolve('/m/memory/questions')
  let errors = $state<Record<string, string>>({})
  /** Each question's answer field, for its dictation control. */
  let answerEls = $state<Record<string, HTMLInputElement | null>>({})
</script>

{#if questions.length > 0}
  <!-- Straight in Needs you (owner 2026-12-21: no box inside the box): a small heading, then each
       question as one of Needs you's raised item cards, its answer and Done on one row. -->
  <section class="flex min-w-0 flex-col gap-2" aria-labelledby="dashboard-questions-title" data-testid="dashboard-questions">
    <div class="mt-2">
      <Heading level={3} id="dashboard-questions-title">{m.dashboard_questions_title()}</Heading>
      <p class="text-sm text-(--tiles-soft)">{m.dashboard_questions_hint()}</p>
    </div>
    <ul class="flex min-w-0 flex-col gap-2">
      {#each questions as q (q.id)}
        <li class="flex min-w-0 flex-col gap-3 rounded-2xl bg-(--tiles-raised) py-3 pr-3 pl-4" data-testid="dashboard-question">
          <div class="flex min-w-0 flex-col gap-0.5">
            <p class="type-body wrap-break-word">{q.text}</p>
            <p class="text-sm text-(--tiles-soft)">{q.askedByBrain ? m.questions_from_brain() : m.dashboard_questions_from({ name: q.author.name })}</p>
          </div>
          <div class="flex min-w-0 items-end gap-2">
            <form
              method="POST"
              action="{page}?/answer"
              class="flex min-w-0 flex-1 flex-wrap gap-1.5"
              data-testid="dashboard-question-answer"
              use:enhance={() =>
                async ({ result, update }) => {
                  if (result.type === 'failure') {
                    const msg = (result.data as { error?: string } | undefined)?.error
                    errors = { ...errors, [q.id]: msg ?? m.dashboard_questions_save_error() }
                    return
                  }
                  errors = { ...errors, [q.id]: '' }
                  await update()
                }}
            >
              <input type="hidden" name="question_id" value={q.id} />
              <label class="sr-only" for="dash-answer-{q.id}">{m.dashboard_questions_your_answer()}</label>
              <DictationField field={answerEls[q.id] ?? null} kind="input" testid="dashboard-question-voice" class="min-w-0 grow basis-full @sm:basis-0">
                <Input
                  bind:ref={() => answerEls[q.id] ?? null, (el) => (answerEls[q.id] = el)}
                  dictation={false}
                  id="dash-answer-{q.id}"
                  name="text"
                  required
                  maxlength={4000}
                  placeholder={m.dashboard_questions_your_answer()}
                  class="pr-9"
                />
              </DictationField>
              <Button type="submit" class="shrink-0">{m.dashboard_questions_answer()}</Button>
              <Button href={page} variant="outline" class="shrink-0" data-testid="dashboard-question-open">{m.dashboard_open()}</Button>
            </form>
            {#if done}{@render done(q.id)}{/if}
          </div>
          {#if errors[q.id]}
            <ErrorNotice class="text-xs" error={errors[q.id]} attempted="Answering a team question from the dashboard" />
          {/if}
        </li>
      {/each}
    </ul>
  </section>
{/if}

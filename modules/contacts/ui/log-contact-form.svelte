<script lang="ts">
  import { untrack } from 'svelte'
  import { enhance } from '$app/forms'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { Label } from '$lib/components/ui/label'
  import { Textarea } from '$lib/components/ui/textarea'
  import type { AgentReport } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'
  import { readDescription, type ReadDescription } from '../client'
  import { LOG_FIELDS, planFields, type Change, type LogFieldKey } from '../prefill'
  import { CONTACT_LIMITS, PIPELINE_STAGES } from '../types'
  import DescribeThem from './describe-them.svelte'
  import { FIELD_LABEL, FIELD_LABEL_INLINE, STAGE_LABEL } from './labels'

  /**
   * "Log a contact": you were in touch (today unless you say otherwise) and
   * how it went (kept in the contact's history). The
   * follow-up this answered is done — set the next one here, or leave it
   * empty for none. "Tell me how it went" (say or type it) prefills the
   * fields; a field you already changed is offered as a change, never
   * overwritten. Nothing is logged until you press "Log it".
   */
  let {
    contactId,
    name,
    today,
    action = '?/log',
    error = null,
    agent = null,
    oncancel,
    ondone,
    read = readDescription,
    askStage = false,
  }: {
    contactId: string
    name: string
    today: string
    action?: string
    error?: string | null
    /** The server's agent report for `error` ("Copy agent instructions"). */
    agent?: AgentReport | null
    oncancel?: () => void
    /** After a successful log (the page data is already refreshed). */
    ondone?: () => void
    /** The AI's reading of a description (tests pass a double). */
    read?: ReadDescription
    /** Offer "Where they are now" (the pipeline list): left as it is unless the person picks one. */
    askStage?: boolean
  } = $props()

  const startDay = untrack(() => today)
  let fields = $state<Record<LogFieldKey, string>>({
    on: startDay,
    note: '',
    nextFollowUpOn: '',
    nextStep: '',
  })
  let prefilled = $state<string | null>(null)
  let changes = $state<Change<LogFieldKey>[]>([])

  async function onread(text: string): Promise<void> {
    const draft = await read('log', text)
    // "In touch on" starts at today: still today, it is not something you typed.
    const plan = planFields(LOG_FIELDS, fields, draft, { on: startDay })
    for (const f of plan.filled) fields[f.key] = f.value
    changes = plan.changes
    prefilled = [
      plan.filled.length > 0
        ? m.contacts_prefill_filled({ fields: plan.filled.map((f) => FIELD_LABEL[f.key]()).join(', ') })
        : changes.length > 0
          ? ''
          : m.contacts_prefill_nothing_new(),
      m.contacts_log_prefill_check(),
    ]
      .filter(Boolean)
      .join(' ')
  }

  function accept(c: Change<LogFieldKey>): void {
    fields[c.key] = c.to
    changes = changes.filter((x) => x.key !== c.key)
  }
  function keep(c: Change<LogFieldKey>): void {
    changes = changes.filter((x) => x.key !== c.key)
  }
</script>

<div class="grid gap-3 rounded-lg border border-border bg-muted/30 p-3">
  <DescribeThem
    summary={m.contacts_log_describe_summary()}
    hint={m.contacts_log_describe_hint()}
    placeholder={m.contacts_log_describe_placeholder()}
    testid={`log-describe-${contactId}`}
    {onread}
  />
  {#if prefilled}<p class="text-xs text-muted-foreground" role="status" data-testid="log-prefilled">
      {prefilled}
    </p>{/if}
  {#if changes.length > 0}
    <ul
      class="grid gap-1.5 text-sm"
      aria-label={m.contacts_changes_aria()}
      data-testid="log-changes"
    >
      {#each changes as c (c.key)}
        <li class="flex flex-wrap items-center gap-2" data-testid="log-change">
          <span class="text-muted-foreground">{FIELD_LABEL[c.key]()}</span>
          <span
            ><del class="text-muted-foreground">{c.from}</del><span aria-hidden="true">
              →
            </span><span class="sr-only"> {m.contacts_change_would_become()} </span><ins class="no-underline">{c.to}</ins
            ></span
          >
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-label={m.contacts_change_use_aria({ field: FIELD_LABEL_INLINE[c.key]() })}
            onclick={() => accept(c)}>{m.contacts_change_use()}</Button
          >
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label={m.contacts_change_keep_aria({ field: FIELD_LABEL_INLINE[c.key]() })}
            onclick={() => keep(c)}>{m.lightning_answer_keep()}</Button
          >
        </li>
      {/each}
    </ul>
  {/if}
  <form
    method="POST"
    {action}
    class="grid gap-3 sm:grid-cols-[auto_auto_1fr] sm:items-end"
    aria-label={m.contacts_log_form_aria({ name })}
    data-testid="log-contact-form"
    use:enhance={() =>
      async ({ result, update }) => {
        await update({ reset: false })
        if (result.type === 'success') ondone?.()
      }}
  >
    <input type="hidden" name="id" value={contactId} />
    <div class="grid gap-1.5">
      <Label for={`log-on-${contactId}`}>{m.contacts_field_on()}</Label>
      <Input
        id={`log-on-${contactId}`}
        name="on"
        type="date"
        required
        bind:value={fields.on}
        max={today}
      />
    </div>
    <div class="grid gap-1.5 sm:col-span-3">
      <Label for={`log-note-${contactId}`}>{m.contacts_field_note()}</Label>
      <Textarea
        id={`log-note-${contactId}`}
        name="note"
        rows={2}
        maxlength={CONTACT_LIMITS.logNote}
        placeholder={m.contacts_log_note_placeholder()}
        bind:value={fields.note}
      />
    </div>
    <div class="grid gap-1.5">
      <Label for={`log-next-${contactId}`}>{m.contacts_field_next_follow_up()}</Label>
      <Input
        id={`log-next-${contactId}`}
        name="nextFollowUpOn"
        type="date"
        bind:value={fields.nextFollowUpOn}
      />
    </div>
    <div class="grid gap-1.5">
      <Label for={`log-step-${contactId}`}>{m.contacts_field_next_step()}</Label>
      <Input
        id={`log-step-${contactId}`}
        name="nextStep"
        maxlength={CONTACT_LIMITS.nextStep}
        placeholder={m.contacts_log_step_placeholder()}
        bind:value={fields.nextStep}
      />
    </div>
    {#if askStage}
      <div class="grid gap-1.5 sm:col-span-3">
        <Label for={`log-stage-${contactId}`}>{m.contacts_log_stage_label()}</Label>
        <select
          id={`log-stage-${contactId}`}
          name="stage"
          class="border-input bg-card h-8 max-w-xs rounded-md border px-2 text-sm"
        >
          <option value="">{m.contacts_log_stage_keep()}</option>
          {#each PIPELINE_STAGES as s (s)}<option value={s}>{STAGE_LABEL[s].label()}</option>{/each}
        </select>
      </div>
    {/if}
    {#if error}<ErrorNotice
        {error}
        {agent}
        attempted={m.contacts_attempted_log()}
        class="sm:col-span-3"
      />{/if}
    <div class="flex gap-2 sm:col-span-3">
      <Button type="submit" size="sm" data-testid="log-contact-submit">{m.contacts_log_submit()}</Button>
      {#if oncancel}<Button type="button" size="sm" variant="ghost" onclick={oncancel}
          >{m.graph_cancel()}</Button
        >{/if}
    </div>
  </form>
</div>

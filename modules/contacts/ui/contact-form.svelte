<script lang="ts">
  import type { ChannelType, ContactDto, ContactDraft, ContactVisibility } from '../types'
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
  import {
    CONTACT_FIELDS,
    newChannels,
    newTags,
    planFields,
    type Change,
    type ContactFieldKey,
  } from '../prefill'
  import { CHANNEL_TYPES, CONTACT_LIMITS, DEFAULT_TAGS } from '../types'
  import DescribeThem from './describe-them.svelte'
  import { CHANNEL_LABEL, FIELD_LABEL, FIELD_LABEL_INLINE } from './labels'
  import VisibilityChoice from './visibility-choice.svelte'

  /**
   * Add or edit a contact: who they are, how to reach them (any number of
   * channels), where you met, why they matter (the default tags plus your
   * own), and the next follow-up. Posts every field; blank clears it.
   *
   * "Tell me about them" (above the fields): say or type who they are and the
   * AI prefills the form. Empty fields are filled in; a field that already
   * holds something else is listed as a change to accept or keep; channels and
   * tags are only added. Nothing is saved until the person presses Save.
   */
  let {
    contact = null,
    suggestedTags = [],
    action,
    submitLabel,
    error = null,
    agent = null,
    newVisibility = null,
    describeOpen = false,
    read = readDescription,
  }: {
    contact?: ContactDto | null
    /** Tags in use elsewhere, offered as choices beside the default ones. */
    suggestedTags?: readonly string[]
    /** The form action (`?/save`); omitted = the page's default action. */
    action?: string
    submitLabel: string
    error?: string | null
    /** The server's agent report for `error` ("Copy agent instructions"). */
    agent?: AgentReport | null
    /** The create form: who sees it, starting at the person's default (Private / Whole team). */
    newVisibility?: ContactVisibility | null
    /** Start with "Tell me about them" unfolded (the create form). */
    describeOpen?: boolean
    /** The AI's reading of a description (tests pass a double). */
    read?: ReadDescription
  } = $props()

  type Row = { key: number; type: ChannelType; value: string }
  let nextKey = 0
  const row = (type: ChannelType, value: string): Row => ({ key: nextKey++, type, value })
  const start = untrack(() => contact)
  const initial = start?.channels ?? []
  let rows = $state<Row[]>(
    initial.length > 0 ? initial.map((c) => row(c.type, c.value)) : [row('email', '')],
  )

  let fields = $state<Record<ContactFieldKey, string>>({
    name: start?.name ?? '',
    organisation: start?.organisation ?? '',
    title: start?.title ?? '',
    metHow: start?.metHow ?? '',
    whyRelevant: start?.whyRelevant ?? '',
    lastContactedOn: start?.lastContactedOn ?? '',
    nextFollowUpOn: start?.nextFollowUpOn ?? '',
    nextStep: start?.nextStep ?? '',
  })
  let checked = $state<string[]>([...(start?.tags ?? [])])

  const tagChoices = $derived([
    ...new Set([...DEFAULT_TAGS, ...suggestedTags, ...(contact?.tags ?? []), ...checked]),
  ])

  /** What the last reading did, and the changes still to decide on. */
  let prefilled = $state<string | null>(null)
  let changes = $state<Change<ContactFieldKey>[]>([])

  function addRow() {
    rows.push(row('phone', ''))
  }
  function removeRow(key: number) {
    rows = rows.filter((r) => r.key !== key)
    if (rows.length === 0) rows.push(row('email', ''))
  }

  function applyDraft(draft: ContactDraft): void {
    const plan = planFields(CONTACT_FIELDS, fields, draft)
    for (const f of plan.filled) fields[f.key] = f.value
    const channels = newChannels(rows, draft.channels)
    if (channels.length > 0)
      rows = [
        ...rows.filter((r) => r.value.trim() !== ''),
        ...channels.map((c) => row(c.type, c.value)),
      ]
    const tags = newTags(checked, draft.tags)
    checked = [...checked, ...tags]
    changes = plan.changes

    const done = [
      ...plan.filled.map((f) => FIELD_LABEL[f.key]()),
      ...(channels.length > 0
        ? [
            channels.length === 1
              ? m.contacts_prefill_ways_one({ count: channels.length })
              : m.contacts_prefill_ways_other({ count: channels.length }),
          ]
        : []),
      ...(tags.length > 0
        ? [
            tags.length === 1
              ? m.contacts_prefill_tags_one({ tags: tags.join(', ') })
              : m.contacts_prefill_tags_other({ tags: tags.join(', ') }),
          ]
        : []),
    ]
    const parts = [
      done.length > 0
        ? m.contacts_prefill_filled({ fields: done.join(', ') })
        : changes.length > 0
          ? ''
          : m.contacts_prefill_nothing_new(),
      changes.length > 0
        ? changes.length === 1
          ? m.contacts_prefill_changes_one({ count: changes.length })
          : m.contacts_prefill_changes_other({ count: changes.length })
        : '',
      m.contacts_prefill_check({ label: submitLabel }),
    ]
    prefilled = parts.filter(Boolean).join(' ')
  }

  async function onread(text: string): Promise<void> {
    applyDraft(await read('contact', text))
  }

  function accept(c: Change<ContactFieldKey>): void {
    fields[c.key] = c.to
    changes = changes.filter((x) => x.key !== c.key)
  }
  function keep(c: Change<ContactFieldKey>): void {
    changes = changes.filter((x) => x.key !== c.key)
  }
  function acceptAll(): void {
    for (const c of changes) fields[c.key] = c.to
    changes = []
  }
</script>

<div class="grid max-w-2xl gap-5">
  <DescribeThem
    summary={m.contacts_describe_summary()}
    hint={m.contacts_describe_hint()}
    placeholder={m.contacts_describe_placeholder()}
    open={describeOpen}
    testid="contact-describe"
    {onread}
  />

  {#if prefilled}
    <p class="text-sm text-muted-foreground" role="status" data-testid="contact-prefilled">
      {prefilled}
    </p>
  {/if}
  {#if changes.length > 0}
    <section
      class="grid gap-2 rounded-lg border border-border p-3"
      aria-label={m.contacts_changes_aria()}
      data-testid="contact-changes"
    >
      <p class="text-sm font-medium">
        {m.contacts_changes_title()}
      </p>
      <ul class="grid gap-2">
        {#each changes as c (c.key)}
          <li
            class="grid gap-1 text-sm sm:grid-cols-[10rem_1fr_auto] sm:items-center"
            data-testid="contact-change"
          >
            <span class="text-muted-foreground">{FIELD_LABEL[c.key]()}</span>
            <span class="min-w-0 [overflow-wrap:anywhere]">
              <del class="text-muted-foreground">{c.from}</del>
              <span aria-hidden="true"> → </span><span class="sr-only"> {m.contacts_change_would_become()} </span>
              <ins class="no-underline">{c.to}</ins>
            </span>
            <span class="flex gap-1">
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
            </span>
          </li>
        {/each}
      </ul>
      {#if changes.length > 1}
        <div>
          <Button type="button" size="sm" variant="outline" onclick={acceptAll}
            >{m.contacts_change_use_all()}</Button
          >
        </div>
      {/if}
    </section>
  {/if}

  <form
    method="POST"
    {action}
    class="grid gap-5"
    data-testid="contact-form"
    use:enhance={() =>
      async ({ update }) =>
        update({ reset: false })}
  >
    <div class="grid gap-4 sm:grid-cols-2">
      <div class="grid gap-1.5 sm:col-span-2">
        <Label for="contact-name">{m.coworkers_field_name()}</Label>
        <Input
          id="contact-name"
          name="name"
          required
          maxlength={CONTACT_LIMITS.name}
          bind:value={fields.name}
        />
      </div>
      <div class="grid gap-1.5">
        <Label for="contact-organisation">{m.contacts_field_organisation()}</Label>
        <Input
          id="contact-organisation"
          name="organisation"
          maxlength={CONTACT_LIMITS.organisation}
          bind:value={fields.organisation}
        />
      </div>
      <div class="grid gap-1.5">
        <Label for="contact-title">{m.contacts_field_title()}</Label>
        <Input
          id="contact-title"
          name="title"
          maxlength={CONTACT_LIMITS.title}
          bind:value={fields.title}
        />
      </div>
    </div>

    <fieldset class="grid gap-2" data-testid="contact-channels">
      <legend class="mb-1 text-sm font-medium">{m.contacts_how_to_reach()}</legend>
      {#each rows as r, i (r.key)}
        <div class="flex flex-wrap items-center gap-2" data-testid="channel-row">
          <select
            name="channelType"
            aria-label={m.contacts_channel_type_aria({ n: i + 1 })}
            class="border-input bg-card h-8 rounded-md border px-2 text-xs"
            bind:value={r.type}
          >
            {#each CHANNEL_TYPES as type (type)}
              <option value={type}>{CHANNEL_LABEL[type]()}</option>
            {/each}
          </select>
          <Input
            dictation={false}
            class="min-w-48 flex-1"
            name="channelValue"
            aria-label={m.contacts_channel_aria({ n: i + 1 })}
            maxlength={CONTACT_LIMITS.channelValue}
            placeholder={r.type === 'email'
              ? 'name@example.com'
              : r.type === 'phone'
                ? '+49 30 1234567'
                : r.type === 'linkedin'
                  ? 'https://www.linkedin.com/in/…'
                  : r.type === 'website'
                    ? 'https://…'
                    : m.contacts_channel_other_placeholder()}
            bind:value={r.value}
          />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onclick={() => removeRow(r.key)}
            aria-label={m.contacts_channel_remove_aria({ n: i + 1 })}
          >
            {m.coworkers_remove()}
          </Button>
        </div>
      {/each}
      {#if rows.length < CONTACT_LIMITS.channels}
        <div>
          <Button type="button" variant="outline" size="sm" onclick={addRow}>{m.contacts_channel_add()}</Button>
        </div>
      {/if}
    </fieldset>

    <div class="grid gap-1.5">
      <Label for="contact-met">{m.contacts_field_met_how()}</Label>
      <Textarea
        id="contact-met"
        name="metHow"
        rows={2}
        maxlength={CONTACT_LIMITS.metHow}
        placeholder={m.contacts_met_placeholder()}
        bind:value={fields.metHow}
      />
    </div>

    <fieldset class="grid gap-2" data-testid="contact-tags">
      <legend class="mb-1 text-sm font-medium">{m.contacts_field_why_relevant()}</legend>
      <div class="flex flex-wrap gap-2">
        {#each tagChoices as tag (tag)}
          <label
            class="flex cursor-pointer items-center gap-1.5 rounded-full border border-border px-3 py-1 text-xs has-[:checked]:border-foreground has-[:checked]:bg-muted"
          >
            <input type="checkbox" name="tag" value={tag} bind:group={checked} class="size-3.5" />
            {tag}
          </label>
        {/each}
      </div>
      <div class="grid gap-1.5">
        <Label for="contact-custom-tags" class="text-xs font-normal text-muted-foreground"
          >{m.contacts_custom_tags_label()}</Label
        >
        <Input id="contact-custom-tags" name="customTags" placeholder={m.contacts_custom_tags_placeholder()} />
      </div>
      <Textarea
        name="whyRelevant"
        aria-label={m.contacts_why_aria()}
        rows={3}
        maxlength={CONTACT_LIMITS.whyRelevant}
        placeholder={m.contacts_why_placeholder()}
        bind:value={fields.whyRelevant}
      />
    </fieldset>

    <div class="grid gap-4 sm:grid-cols-3">
      <div class="grid gap-1.5">
        <Label for="contact-last">{m.contacts_field_last_contacted()}</Label>
        <Input
          id="contact-last"
          name="lastContactedOn"
          type="date"
          bind:value={fields.lastContactedOn}
        />
      </div>
      <div class="grid gap-1.5">
        <Label for="contact-next">{m.contacts_field_next_follow_up()}</Label>
        <Input
          id="contact-next"
          name="nextFollowUpOn"
          type="date"
          bind:value={fields.nextFollowUpOn}
        />
      </div>
      <div class="grid gap-1.5">
        <Label for="contact-step">{m.contacts_field_next_step()}</Label>
        <Input
          id="contact-step"
          name="nextStep"
          maxlength={CONTACT_LIMITS.nextStep}
          placeholder={m.contacts_step_placeholder()}
          bind:value={fields.nextStep}
        />
      </div>
    </div>

    {#if newVisibility}
      <VisibilityChoice initial={newVisibility} />
    {/if}

    {#if error}<ErrorNotice {error} {agent} attempted={m.contacts_attempted_save()} />{/if}
    <div>
      <Button type="submit" data-testid="contact-submit">{submitLabel}</Button>
    </div>
  </form>
</div>

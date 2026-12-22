<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import type { PageProps } from './$types'
  import { untrack } from 'svelte'
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Checkbox } from '$lib/components/ui/checkbox'
  import { Input } from '$lib/components/ui/input'
  import { Label } from '$lib/components/ui/label'
  import { NativeSelect } from '$lib/components/ui/native-select'
  import * as RadioGroup from '$lib/components/ui/radio-group'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import { docTitle } from '$lib/shell/title'
  import { m } from '$lib/paraglide/messages.js'
  import { campaignStatusLabel, recipientStatusLabel } from '../labels'

  let { data, form }: PageProps = $props()
  const initial = untrack(() => data.campaign)
  let name = $state(initial.name)
  let templateId = $state(initial.templateId ?? '')
  let listIds = $state<string[]>([...initial.listIds])
  let from = $state(initial.fromAddress ?? '')
  let replyTo = $state(initial.replyTo ?? '')
  let subject = $state(initial.subject ?? '')
  let preheader = $state(initial.preheader ?? '')
  let batchSize = $state(initial.batchSize)
  let batchWindowMinutes = $state(initial.batchWindowMinutes)
  let sendRate = $state(initial.sendRate)
  let busy = $state(false)
  let sendMode = $state<'now' | 'later'>('now')
  let atLocal = $state('')

  const c = $derived(data.campaign)
  const isAdmin = $derived(data.email.isAdmin)
  const editable = $derived(isAdmin && ['draft', 'scheduled', 'paused'].includes(c.status))
  // The lists are fixed once the send started (the recipients were taken from them then).
  const listsFixed = $derived(c.startedAt !== null)
  const canSend = $derived(isAdmin && ['draft', 'scheduled', 'paused', 'sent'].includes(c.status))
  const template = $derived(data.templates.find((t) => t.id === templateId) ?? null)
  const atIso = $derived.by(() => {
    if (sendMode !== 'later' || !atLocal) return ''
    const d = new Date(atLocal)
    return Number.isNaN(d.getTime()) ? '' : d.toISOString()
  })

  const feedback = (action: string) =>
    form && form.action === action ? (form as { ok?: boolean; error?: string }) : null
  const saveError = $derived(shownErrorOf(feedback('save')))
  const scheduleError = $derived(shownErrorOf(feedback('schedule')))
  const pauseError = $derived(shownErrorOf(feedback('pause')))
  const resumeError = $derived(shownErrorOf(feedback('resume')))
  const deleteError = $derived(shownErrorOf(feedback('delete')))

  const when = (iso: string) =>
    new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  const pct = (n: number, of: number) => (of > 0 ? `${Math.round((n / of) * 1000) / 10}%` : '–')

  function toggleList(id: string, on: boolean) {
    listIds = on ? [...listIds, id] : listIds.filter((x) => x !== id)
  }

  const stats = $derived([
    { key: 'total', label: c.startedAt ? m.email_campaign_stat_total() : m.email_campaign_stat_audience(), value: c.stats.total, rate: null },
    { key: 'pending', label: m.email_campaign_stat_pending(), value: c.stats.pending, rate: null },
    { key: 'sent', label: m.email_campaign_stat_sent(), value: c.stats.sent, rate: null },
    { key: 'delivered', label: m.email_campaign_stat_delivered(), value: c.stats.delivered, rate: pct(c.stats.delivered, c.stats.sent) },
    { key: 'opened', label: m.email_campaign_stat_opened(), value: c.stats.opened, rate: pct(c.stats.opened, c.stats.delivered) },
    { key: 'clicked', label: m.email_campaign_stat_clicked(), value: c.stats.clicked, rate: pct(c.stats.clicked, c.stats.delivered) },
    { key: 'unsubscribed', label: m.email_campaign_stat_unsubscribed(), value: c.stats.unsubscribed, rate: pct(c.stats.unsubscribed, c.stats.delivered) },
    { key: 'bounced', label: m.email_campaign_stat_bounced(), value: c.stats.bounced, rate: pct(c.stats.bounced, c.stats.sent) },
    { key: 'complained', label: m.email_campaign_stat_complained(), value: c.stats.complained, rate: pct(c.stats.complained, c.stats.sent) },
    { key: 'suppressed', label: m.email_campaign_stat_suppressed(), value: c.stats.suppressed, rate: null },
    { key: 'skipped', label: m.email_campaign_stat_skipped(), value: c.stats.skipped, rate: null },
    { key: 'failed', label: m.email_campaign_stat_failed(), value: c.stats.failed, rate: null },
  ])

  function recipientDetail(r: (typeof data.recipients)[number]): string {
    const parts: string[] = []
    if (r.deliveredAt) parts.push(m.email_campaign_stat_delivered())
    if (r.openedAt) parts.push(m.email_campaign_stat_opened())
    if (r.clickedAt) parts.push(m.email_campaign_stat_clicked())
    if (r.bouncedAt) parts.push(m.email_campaign_stat_bounced())
    if (r.complainedAt) parts.push(m.email_campaign_stat_complained())
    if (r.unsubscribedAt) parts.push(m.email_campaign_stat_unsubscribed())
    return parts.join(' · ')
  }
</script>

<svelte:head><title>{docTitle(c.name, m.wish_area_email())}</title></svelte:head>

<div class="mt-8">
  <a
    class="type-body text-muted-foreground hover:text-foreground"
    href={resolve('/m/email/marketing/campaigns')}>{m.email_campaign_back()}</a
  >
  <div class="mt-2 flex flex-wrap items-center gap-3">
    <Heading level={2}>{c.name}</Heading>
    <span
      class="rounded-full border border-border px-2 py-0.5 text-xs font-medium"
      data-testid="campaign-status">{campaignStatusLabel(c.status)}</span
    >
    {#if isAdmin && (c.status === 'scheduled' || c.status === 'running')}
      <form method="POST" action="?/pause" use:enhance>
        <Button type="submit" variant="outline" data-testid="campaign-pause"
          >{m.coworkers_rhythm_pause()}</Button
        >
      </form>
    {/if}
    {#if isAdmin && c.status === 'paused'}
      <form method="POST" action="?/resume" use:enhance>
        <Button
          type="submit"
          data-testid="campaign-resume"
          onclick={(e) => {
            if (!confirm(m.email_campaign_resume_confirm({ name: c.name }))) e.preventDefault()
          }}>{m.coworkers_rhythm_resume()}</Button
        >
      </form>
    {/if}
  </div>
  {#if c.pausedReason}
    <p class="mt-2 max-w-3xl text-sm text-destructive" data-testid="campaign-paused-reason">
      {m.email_campaign_paused_reason({ reason: c.pausedReason })}
    </p>
  {/if}
  {#if c.status === 'scheduled' && c.scheduledAt}
    <p class="mt-2 text-sm text-muted-foreground">{m.email_campaign_scheduled_for({ when: when(c.scheduledAt) })}</p>
  {:else if c.status === 'sent' && c.finishedAt}
    <p class="mt-2 text-sm text-muted-foreground">{m.email_campaign_finished_at({ when: when(c.finishedAt) })}</p>
  {/if}
  {#if pauseError}<ErrorNotice {...pauseError} class="mt-2" />{/if}
  {#if resumeError}<ErrorNotice {...resumeError} class="mt-2" />{/if}
</div>

<div class="mt-6 grid gap-10 @5xl:grid-cols-[minmax(0,40rem)_minmax(0,1fr)]">
  <div class="flex flex-col gap-8">
    <form
      method="POST"
      action="?/save"
      class="flex flex-col gap-4"
      data-testid="campaign-editor"
      use:enhance={() => {
        busy = true
        return async ({ update }) => {
          await update({ reset: false })
          busy = false
        }
      }}
    >
      <Heading level={3}>{m.email_campaign_settings()}</Heading>
      <div class="grid gap-1.5">
        <Label for="campaign-name">{m.coworkers_field_name()}</Label>
        <Input id="campaign-name" name="name" bind:value={name} required disabled={!editable} />
      </div>
      <div class="grid gap-1.5">
        <Label for="campaign-email">{m.email_campaign_field_email()}</Label>
        <div class="flex flex-wrap items-center gap-2">
          <NativeSelect
            id="campaign-email"
            name="templateId"
            bind:value={templateId}
            disabled={!editable}
            containerClass="min-w-48 flex-1"
          >
            <option value="">{m.email_campaigns_choose_email()}</option>
            {#each data.templates as t (t.id)}<option value={t.id}>{t.name}</option>{/each}
          </NativeSelect>
          {#if template}
            <a
              class="text-sm underline underline-offset-4"
              href={resolve(
                template.builder
                  ? `/m/email/marketing/emails/${template.id}`
                  : `/m/email/templates/${template.id}`,
              )}>{m.email_campaign_open_email()}</a
            >
          {/if}
        </div>
        {#if initial.templateId && !initial.templateName}
          <p class="text-xs text-destructive">{m.email_campaign_email_deleted()}</p>
        {/if}
      </div>
      <fieldset class="grid gap-1.5" disabled={!editable || listsFixed}>
        <legend class="mb-1.5 text-sm font-medium">{m.email_campaign_field_lists()}</legend>
        {#if !listsFixed}<input type="hidden" name="listsShown" value="1" />{/if}
        <div class="flex flex-wrap gap-x-5 gap-y-2">
          {#each data.lists as l (l.id)}
            <label class="flex items-center gap-2 text-sm">
              <Checkbox
                name="listIds"
                value={l.id}
                checked={listIds.includes(l.id)}
                onCheckedChange={(on) => toggleList(l.id, on)}
              />
              <span>{l.name}</span>
              <span class="text-xs text-muted-foreground"
                >{m.email_campaigns_row_audience({ count: l.subscribed })}</span
              >
            </label>
          {/each}
        </div>
        <p class="text-xs text-muted-foreground">
          {listsFixed ? m.email_campaign_lists_fixed() : m.email_campaign_lists_hint()}
        </p>
      </fieldset>
      <div class="grid gap-3 sm:grid-cols-2">
        <div class="grid gap-1.5">
          <Label for="campaign-from">{m.email_campaign_field_from()}</Label>
          <NativeSelect
            id="campaign-from"
            name="from"
            bind:value={from}
            disabled={!editable}
            containerClass="w-full"
          >
            <option value="">{m.email_flow_default_sender()}</option>
            {#each data.senders as s (s)}<option value={s}>{s}</option>{/each}
            {#if from && !data.senders.includes(from)}<option value={from}>{from}</option>{/if}
          </NativeSelect>
        </div>
        <div class="grid gap-1.5">
          <Label for="campaign-reply-to">{m.email_campaign_field_reply_to()}</Label>
          <Input id="campaign-reply-to" name="replyTo" type="email" bind:value={replyTo} disabled={!editable} />
        </div>
      </div>
      <div class="grid gap-1.5">
        <Label for="campaign-subject">{m.email_campaign_field_subject()}</Label>
        <Input
          id="campaign-subject"
          name="subject"
          bind:value={subject}
          disabled={!editable}
          placeholder={template?.subject ?? ''}
        />
        <p class="text-xs text-muted-foreground">{m.email_campaign_subject_hint()}</p>
      </div>
      <div class="grid gap-1.5">
        <Label for="campaign-preheader">{m.email_campaign_field_preheader()}</Label>
        <Input id="campaign-preheader" name="preheader" bind:value={preheader} disabled={!editable} />
        <p class="text-xs text-muted-foreground">{m.email_campaign_preheader_hint()}</p>
      </div>
      <fieldset class="grid gap-1.5">
        <legend class="mb-1.5 text-sm font-medium">{m.email_campaign_sending_pace()}</legend>
        <div class="grid gap-3 sm:grid-cols-3">
          <div class="grid gap-1.5">
            <Label for="campaign-batch-size" class="text-xs font-normal text-muted-foreground"
              >{m.email_campaign_field_batch_size()}</Label
            >
            <Input id="campaign-batch-size" name="batchSize" type="number" min="1" max="10000" bind:value={batchSize} disabled={!editable} />
          </div>
          <div class="grid gap-1.5">
            <Label for="campaign-batch-window" class="text-xs font-normal text-muted-foreground"
              >{m.email_campaign_field_batch_window()}</Label
            >
            <Input
              id="campaign-batch-window"
              name="batchWindowMinutes"
              type="number"
              min="0"
              max="1440"
              bind:value={batchWindowMinutes}
              disabled={!editable}
            />
          </div>
          <div class="grid gap-1.5">
            <Label for="campaign-send-rate" class="text-xs font-normal text-muted-foreground"
              >{m.email_campaign_field_send_rate()}</Label
            >
            <Input id="campaign-send-rate" name="sendRate" type="number" min="1" max="100" bind:value={sendRate} disabled={!editable} />
          </div>
        </div>
        <p class="text-xs text-muted-foreground">{m.email_campaign_pace_hint()}</p>
      </fieldset>
      {#if editable}
        <div class="flex items-center gap-2">
          <Button type="submit" disabled={busy} data-testid="campaign-save">{m.graph_save()}</Button>
        </div>
        {#if feedback('save')?.ok}<p class="text-sm" role="status" data-testid="campaign-saved">{m.email_saved()}</p>{/if}
        {#if saveError}<ErrorNotice {...saveError} />{/if}
      {/if}
    </form>

    {#if canSend}
      <form
        method="POST"
        action="?/schedule"
        class="flex flex-col gap-3 rounded-lg border border-border px-4 py-3"
        data-testid="campaign-send"
        use:enhance
      >
        <Heading level={3}>{m.email_campaign_send()}</Heading>
        <div class="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
          <RadioGroup.Root
            bind:value={() => sendMode, (v) => (sendMode = v as typeof sendMode)}
            class="flex w-auto flex-wrap items-center gap-x-5 gap-y-2"
            aria-label={m.email_campaign_send()}
          >
            <label class="flex items-center gap-2">
              <RadioGroup.Item value="now" />
              {m.email_campaign_send_now()}
            </label>
            <label class="flex items-center gap-2">
              <RadioGroup.Item value="later" />
              {m.email_campaign_send_at()}
            </label>
          </RadioGroup.Root>
          {#if sendMode === 'later'}
            <Input
              type="datetime-local"
              bind:value={atLocal}
              required
              aria-label={m.email_campaign_send_at()}
            />
          {/if}
        </div>
        <input type="hidden" name="at" value={atIso} />
        {#if c.status === 'sent'}<p class="text-xs text-muted-foreground">{m.email_campaign_send_again_hint()}</p>{/if}
        <div>
          <Button
            type="submit"
            data-testid="campaign-schedule"
            disabled={sendMode === 'later' && !atIso}
            onclick={(e) => {
              const ok =
                sendMode === 'now'
                  ? confirm(m.email_campaign_send_confirm({ name: c.name, count: c.stats.total }))
                  : confirm(m.email_campaign_schedule_confirm({ name: c.name, when: when(atIso) }))
              if (!ok) e.preventDefault()
            }}>{sendMode === 'now' ? m.email_campaign_send_now() : m.email_campaign_schedule()}</Button
          >
        </div>
        {#if scheduleError}<ErrorNotice {...scheduleError} />{/if}
      </form>
    {/if}

    {#if isAdmin && c.status !== 'running'}
      <form method="POST" action="?/delete" use:enhance>
        <Button
          type="submit"
          variant="ghost"
          class="text-destructive"
          data-testid="campaign-delete"
          onclick={(e) => {
            if (!confirm(m.email_campaign_delete_confirm({ name: c.name }))) e.preventDefault()
          }}>{m.graph_delete()}</Button
        >
        {#if deleteError}<ErrorNotice {...deleteError} />{/if}
      </form>
    {/if}
  </div>

  <div class="flex min-w-0 flex-col gap-8">
    <section aria-labelledby="results-heading">
      <Heading level={3} id="results-heading">{m.email_campaign_stats()}</Heading>
      <dl class="mt-2 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-3" data-testid="campaign-stats">
        {#each stats as s (s.key)}
          <div class="bg-background px-4 py-3" data-testid={`campaign-stat-${s.key}`}>
            <dt class="text-xs text-muted-foreground">{s.label}</dt>
            <dd class="mt-0.5 flex items-center gap-2">
              <span class="type-section font-semibold tabular-nums">{s.value}</span>
              {#if s.rate}<span class="text-xs text-muted-foreground tabular-nums">{s.rate}</span>{/if}
            </dd>
          </div>
        {/each}
      </dl>
      <p class="mt-2 text-xs text-muted-foreground">{m.email_campaign_stats_note()}</p>
    </section>

    {#if isAdmin}
      <section aria-labelledby="recipients-heading">
        <Heading level={3} id="recipients-heading">{m.email_campaign_recipients()}</Heading>
        {#if data.recipients.length === 0}
          <p class="mt-2 text-sm text-muted-foreground">{m.email_campaign_recipients_empty()}</p>
        {:else}
          <ul class="mt-2 divide-y divide-border rounded-lg border border-border" data-testid="campaign-recipients">
            {#each data.recipients as r (r.id)}
              <li class="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 text-sm">
                <span class="min-w-0 flex-1 truncate">{r.email}</span>
                {#if recipientDetail(r)}<span class="text-xs text-muted-foreground">{recipientDetail(r)}</span>{/if}
                {#if r.messageId}
                  <a class="text-xs underline underline-offset-4" href={resolve(`/m/email/logs/${r.messageId}`)}
                    >{m.email_campaign_open_log()}</a
                  >
                {/if}
                <span
                  class="text-xs {r.status === 'failed' || r.status === 'suppressed'
                    ? 'text-destructive'
                    : 'text-muted-foreground'}"
                  title={r.error ?? undefined}
                  data-testid="recipient-status">{recipientStatusLabel(r.status)}</span
                >
              </li>
            {/each}
          </ul>
        {/if}
      </section>
    {/if}
  </div>
</div>

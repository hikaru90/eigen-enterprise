<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import type { PageProps } from './$types'
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import MessageStatus from '$lib/components/email/message-status.svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import { docTitle } from '$lib/shell/title'
  import { sourceLabel, statusLabel } from '$lib/components/email/status-labels'
  import { m } from '$lib/paraglide/messages.js'

  let { data, form }: PageProps = $props()
  const msg = $derived(data.message)
  const cancelError = $derived(form?.action === 'cancel' ? shownErrorOf(form) : null)
  let view = $state<'html' | 'text'>('html')
  const when = (iso: string) =>
    new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' })

  /** The detail of an event, in words (bounce diagnostic, clicked link …). */
  function describe(detail: Record<string, unknown> | null): string | null {
    if (!detail) return null
    const parts: string[] = []
    if (typeof detail.bounceType === 'string')
      parts.push(
        typeof detail.bounceSubType === 'string'
          ? m.email_log_bounce_sub({ type: detail.bounceType, sub: detail.bounceSubType })
          : m.email_log_bounce({ type: detail.bounceType }),
      )
    if (typeof detail.diagnostic === 'string') parts.push(detail.diagnostic)
    if (typeof detail.feedbackType === 'string') parts.push(m.email_log_feedback({ type: detail.feedbackType }))
    if (typeof detail.link === 'string') parts.push(detail.link)
    for (const k of ['reason', 'error', 'delayType'])
      if (typeof detail[k] === 'string') parts.push(detail[k] as string)
    if (typeof detail.at === 'string') parts.push(m.email_log_for({ when: when(detail.at) }))
    return parts.length > 0 ? parts.join(' · ') : null
  }
</script>

<svelte:head><title>{docTitle(m.email_logs_title(), m.wish_area_email())}</title></svelte:head>

<div class="mt-8">
  <a class="type-body text-muted-foreground hover:text-foreground" href={resolve('/m/email/logs')}
    >{m.email_log_back()}</a
  >
  <div class="mt-2 flex flex-wrap items-center gap-3">
    <Heading level={2} data-testid="log-subject">{msg.subject}</Heading>
    <MessageStatus status={msg.status} />
  </div>
</div>

<div class="mt-6 grid gap-8 @5xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
  <div class="min-w-0">
    <dl class="divide-y divide-border rounded-lg border border-border text-sm">
      {#each [[m.email_to(), msg.to], [m.email_from(), msg.from], [m.email_log_reply_to(), msg.replyTo], [m.email_sent_by(), `${sourceLabel(msg.source)}${msg.apiKeyName ? ` · ${m.email_log_key({ name: msg.apiKeyName })}` : ''}`], [m.email_log_created(), when(msg.createdAt)], [m.email_log_scheduled_for(), msg.scheduledAt ? when(msg.scheduledAt) : null], [m.email_log_ses_id(), msg.sesMessageId]] as [label, value] (label)}
        {#if value}
          <div class="flex gap-4 px-4 py-2.5">
            <dt class="w-36 shrink-0 text-muted-foreground">{label}</dt>
            <dd class="min-w-0 break-all">{value}</dd>
          </div>
        {/if}
      {/each}
    </dl>
    {#if data.mailError}<ErrorNotice {...data.mailError} class="mt-3" />{/if}

    {#if msg.status === 'scheduled' && data.email.isAdmin}
      <form method="POST" action="?/cancel" class="mt-4" use:enhance>
        <Button type="submit" variant="outline" data-testid="log-cancel"
          >{m.email_log_cancel_send()}</Button
        >
        {#if cancelError}<ErrorNotice {...cancelError} class="mt-2" />{/if}
      </form>
    {/if}

    <section class="mt-8" aria-labelledby="content-heading">
      <div class="flex items-center justify-between gap-3">
        <Heading level={3} id="content-heading">{m.email_log_content()}</Heading>
        {#if msg.contentStored}
          <div class="inline-flex gap-0.5 rounded-full bg-muted p-0.5 type-body">
            <Button
              variant="ghost"
              size="xs"
              class="{view === 'html' ? 'surface-light font-medium' : 'font-normal text-muted-foreground hover:bg-transparent hover:text-foreground dark:hover:bg-transparent'}"
              onclick={() => (view = 'html')}>HTML</Button
            >
            <Button
              variant="ghost"
              size="xs"
              class="{view === 'text' ? 'surface-light font-medium' : 'font-normal text-muted-foreground hover:bg-transparent hover:text-foreground dark:hover:bg-transparent'}"
              onclick={() => (view = 'text')}>{m.email_log_text()}</Button
            >
          </div>
        {/if}
      </div>
      {#if !msg.contentStored}
        <p class="mt-2 text-sm text-muted-foreground" data-testid="log-content-private">
          {m.email_log_content_private()}
        </p>
      {:else if view === 'html'}
        <iframe
          title={m.email_log_iframe_title()}
          class="mt-3 h-[28rem] w-full rounded-lg border border-border bg-white"
          sandbox=""
          srcdoc={msg.html ?? ''}
          data-testid="log-content-html"
        ></iframe>
      {:else}
        <pre
          class="mt-3 max-h-[28rem] overflow-auto rounded-lg border border-border px-4 py-3 text-xs whitespace-pre-wrap">{msg.text}</pre>
      {/if}
    </section>
  </div>

  <section aria-labelledby="timeline-heading">
    <Heading level={3} id="timeline-heading">{m.email_log_what_happened()}</Heading>
    <ol class="mt-3 border-l border-border pl-5" data-testid="log-timeline">
      {#each data.events as e (e.id)}
        <li class="relative pb-5 last:pb-0" data-testid={`log-event-${e.status}`}>
          <span
            class="absolute top-1.5 -left-[1.4rem] size-2 rounded-full bg-border ring-4 ring-background"
            aria-hidden="true"
          ></span>
          <p class="text-sm font-medium">{statusLabel(e.status)}</p>
          <p class="text-xs text-muted-foreground">{when(e.at)}</p>
          {#if describe(e.detail)}<p class="mt-0.5 text-xs break-all text-muted-foreground">
              {describe(e.detail)}
            </p>{/if}
        </li>
      {/each}
    </ol>
    {#if msg.status === 'sent'}
      <p class="mt-4 text-xs text-muted-foreground">
        {m.email_log_sent_hint()}
      </p>
    {/if}
  </section>
</div>

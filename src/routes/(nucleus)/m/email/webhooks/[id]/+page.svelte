<script lang="ts">
  import type { PageProps } from './$types'
  /* eslint-disable svelte/no-navigation-without-resolve -- the log's filter/paging/detail links carry a query string on resolve() */
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import CopyButton from '$lib/components/email/copy-button.svelte'
  import WebhookEventsPicker from '$lib/components/email/webhook-events-picker.svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import SectionHeader from '$lib/components/page/section-header.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { Label } from '$lib/components/ui/label'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import { docTitle } from '$lib/shell/title'
  import { m } from '$lib/paraglide/messages.js'

  let { data, form }: PageProps = $props()
  const w = $derived(data.webhook)
  const base = $derived(resolve(`/m/email/webhooks/${data.webhook.id}`))
  const errorOf = (action: string) => shownErrorOf(form && form.action === action ? form : null)
  const secret = $derived(
    form && (form.action === 'reveal' || form.action === 'rotate') && 'secret' in form ? (form.secret as string) : null,
  )
  const isAdmin = $derived(data.email.isAdmin)

  const STATUS: Record<string, () => string> = {
    active: m.email_webhooks_status_active,
    paused: m.email_webhooks_status_paused,
    auto_disabled: m.email_webhooks_status_auto_disabled,
  }
  const CALL: Record<string, () => string> = {
    pending: m.email_webhooks_call_pending,
    in_progress: m.email_webhooks_call_in_progress,
    delivered: m.email_webhooks_call_delivered,
    failed: m.email_webhooks_call_failed,
    discarded: m.email_webhooks_call_discarded,
  }
  const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' })
  const q = (params: Record<string, string | null | undefined>) =>
    `${base}?${Object.entries(params)
      .filter(([, v]) => v)
      .map(([k, v]) => `${k}=${encodeURIComponent(v!)}`)
      .join('&')}`
</script>

<svelte:head><title>{docTitle(m.email_webhooks_title(), m.wish_area_email())}</title></svelte:head>

<a class="mt-6 inline-block text-[13px] text-muted-foreground hover:text-foreground" href={resolve('/m/email/webhooks')}
  >← {m.email_webhooks_title()}</a
>

<SectionHeader title={w.url} description={w.description ?? null} testid="webhook-header">
  {#snippet actions()}
    {#if isAdmin}
      <form method="POST" action="?/test" use:enhance>
        <Button type="submit" size="sm" variant="outline" data-testid="webhook-test">{m.email_webhooks_send_test()}</Button>
      </form>
      <form method="POST" action="?/status" use:enhance>
        <input type="hidden" name="status" value={w.status === 'active' ? 'paused' : 'active'} />
        <Button type="submit" size="sm" variant="ghost" data-testid="webhook-toggle"
          >{w.status === 'active' ? m.email_webhooks_pause() : m.email_webhooks_resume()}</Button
        >
      </form>
    {/if}
  {/snippet}
</SectionHeader>

<p class="mt-2 text-sm {w.status === 'active' ? 'text-muted-foreground' : 'text-destructive'}" data-testid="webhook-status" data-status={w.status}>
  {STATUS[w.status]?.() ?? w.status}{#if w.status === 'auto_disabled'} — {m.email_webhooks_auto_disabled_hint()}{/if}
  · {m.email_webhooks_counts({
    delivered: w.deliveries.delivered ?? 0,
    failed: w.deliveries.failed ?? 0,
    pending: (w.deliveries.pending ?? 0) + (w.deliveries.in_progress ?? 0),
  })}
</p>
{#each ['test', 'status'] as a (a)}
  {@const e = errorOf(a)}
  {#if e}<ErrorNotice {...e} class="mt-2" />{/if}
{/each}
{#if form && form.action === 'test' && form.ok}
  <p class="mt-2 text-sm text-muted-foreground" data-testid="webhook-test-queued">{m.email_webhooks_test_queued()}</p>
{/if}

<div class="mt-6 grid gap-x-10 gap-y-8 @5xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
  <section aria-labelledby="webhook-log">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h3 id="webhook-log" class="text-sm font-medium">{m.email_webhooks_log()}</h3>
      <nav class="flex flex-wrap gap-1 text-xs">
        <a href={q({})} class={data.filter.status === '' ? 'font-medium' : 'text-muted-foreground'}>{m.email_webhooks_log_all()}</a>
        {#each ['failed', 'pending', 'delivered'] as s (s)}
          <span class="text-muted-foreground">·</span>
          <a href={q({ status: s })} class={data.filter.status === s ? 'font-medium' : 'text-muted-foreground'}>{CALL[s]?.()}</a>
        {/each}
      </nav>
    </div>
    {#if errorOf('retry')}<ErrorNotice {...errorOf('retry')!} class="mt-2" />{/if}
    {#if data.calls.length === 0}
      <p class="mt-2 text-sm text-muted-foreground" data-testid="webhook-log-empty">{m.email_webhooks_log_empty()}</p>
    {:else}
      <ul class="mt-2 divide-y divide-border rounded-lg border border-border" data-testid="webhook-log">
        {#each data.calls as c (c.id)}
          <li class="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 sm:px-5" data-testid={`webhook-call-${c.id}`} data-status={c.status}>
            <a class="min-w-0 flex-1 truncate text-sm underline-offset-4 hover:underline" href={q({ status: data.filter.status, call: c.id })}
              ><code class="text-[13px]">{c.type}</code></a
            >
            <span class="text-xs {c.status === 'failed' ? 'text-destructive' : 'text-muted-foreground'}"
              >{CALL[c.status]?.() ?? c.status}{c.responseStatus ? ` · HTTP ${c.responseStatus}` : ''}{c.attempt > 1
                ? ` · ${m.email_queue_attempts({ n: c.attempt })}`
                : ''} · {when(c.createdAt)}</span
            >
            {#if isAdmin && c.status !== 'pending' && c.status !== 'in_progress'}
              <form method="POST" action="?/retry" use:enhance>
                <input type="hidden" name="callId" value={c.id} />
                <Button type="submit" size="sm" variant="ghost">{m.email_webhooks_retry()}</Button>
              </form>
            {/if}
          </li>
        {/each}
      </ul>
      {#if data.older}
        <a class="mt-2 inline-block text-sm text-muted-foreground hover:text-foreground" href={q({ status: data.filter.status, before: data.older })}
          >{m.email_webhooks_older()}</a
        >
      {/if}
    {/if}

    {#if data.call}
      <div class="mt-4 rounded-lg border border-border px-4 py-3 sm:px-5" data-testid="webhook-call-detail">
        <div class="flex items-baseline justify-between gap-2">
          <h4 class="text-sm font-medium"><code>{data.call.type}</code></h4>
          <a class="text-xs text-muted-foreground hover:text-foreground" href={q({ status: data.filter.status })}>{m.email_webhooks_close()}</a>
        </div>
        <p class="mt-1 text-xs text-muted-foreground">
          {CALL[data.call.status]?.() ?? data.call.status} · {m.email_queue_attempts({ n: data.call.attempt })}{data.call.responseTimeMs !== null
            ? ` · ${data.call.responseTimeMs} ms`
            : ''} · {m.email_webhooks_event_id({ id: data.call.eventId })}
        </p>
        {#if data.call.lastError}<p class="mt-1 text-xs text-destructive">{data.call.lastError}</p>{/if}
        <p class="mt-3 text-xs font-medium">{m.email_webhooks_sent_json()}</p>
        <pre class="mt-1 max-h-72 overflow-auto rounded bg-muted px-3 py-2 text-xs">{JSON.stringify(data.call.payload, null, 2)}</pre>
        {#if data.call.responseText !== null}
          <p class="mt-3 text-xs font-medium">{m.email_webhooks_response({ status: String(data.call.responseStatus ?? '—') })}</p>
          <pre class="mt-1 max-h-48 overflow-auto rounded bg-muted px-3 py-2 text-xs whitespace-pre-wrap">{data.call.responseText}</pre>
        {/if}
      </div>
    {/if}
  </section>

  <aside class="grid content-start gap-8">
    <section aria-labelledby="webhook-secret-title">
      <h3 id="webhook-secret-title" class="text-sm font-medium">{m.email_webhooks_secret()}</h3>
      <p class="mt-1 text-xs text-muted-foreground">{m.email_webhooks_secret_hint()}</p>
      {#if secret}
        <div class="mt-2 flex items-center gap-2">
          <code class="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1 text-xs" data-testid="webhook-secret">{secret}</code>
          <CopyButton value={secret} label={m.email_webhooks_copy_secret()} />
        </div>
      {/if}
      {#if isAdmin}
        <div class="mt-2 flex flex-wrap gap-2">
          {#if !secret}
            <form method="POST" action="?/reveal" use:enhance>
              <Button type="submit" size="sm" variant="outline" data-testid="webhook-reveal">{m.email_webhooks_reveal()}</Button>
            </form>
          {/if}
          <form
            method="POST"
            action="?/rotate"
            use:enhance={({ cancel }) => {
              if (!confirm(m.email_webhooks_rotate_confirm())) cancel()
            }}
          >
            <Button type="submit" size="sm" variant="ghost" data-testid="webhook-rotate">{m.email_webhooks_rotate()}</Button>
          </form>
        </div>
        {#if errorOf('reveal')}<ErrorNotice {...errorOf('reveal')!} class="mt-2" />{/if}
        {#if errorOf('rotate')}<ErrorNotice {...errorOf('rotate')!} class="mt-2" />{/if}
      {/if}
    </section>

    {#if isAdmin}
      <form method="POST" action="?/save" class="grid gap-4" use:enhance={() => async ({ update }) => update({ reset: false })} data-testid="webhook-edit">
        <h3 class="text-sm font-medium">{m.email_webhooks_settings()}</h3>
        <div class="grid gap-1.5">
          <Label for="webhook-url">{m.email_webhooks_url()}</Label>
          <Input id="webhook-url" name="url" type="url" required value={w.url} dictation={false} />
        </div>
        <div class="grid gap-1.5">
          <Label for="webhook-description">{m.email_webhooks_description_label()}</Label>
          <Input id="webhook-description" name="description" maxlength={500} value={w.description ?? ''} />
        </div>
        <WebhookEventsPicker events={data.events} selected={w.eventTypes} domains={data.domains} selectedDomains={w.domains} idPrefix="webhook-edit" />
        <div><Button type="submit" variant="outline">{m.email_webhooks_save()}</Button></div>
        {#if errorOf('save')}<ErrorNotice {...errorOf('save')!} />{/if}
        {#if form && form.action === 'save' && form.ok}<p class="text-xs text-muted-foreground">{m.email_webhooks_saved()}</p>{/if}
      </form>

      <form
        method="POST"
        action="?/delete"
        use:enhance={({ cancel }) => {
          if (!confirm(m.email_webhooks_delete_confirm())) cancel()
        }}
      >
        <Button type="submit" size="sm" variant="ghost" class="text-destructive" data-testid="webhook-delete">{m.email_webhooks_delete()}</Button>
        {#if errorOf('delete')}<ErrorNotice {...errorOf('delete')!} class="mt-2" />{/if}
      </form>
    {:else}
      <div class="text-sm">
        <h3 class="font-medium">{m.email_webhooks_events()}</h3>
        <p class="mt-1 text-muted-foreground">{w.eventTypes.length === 0 ? m.email_webhooks_all_events() : w.eventTypes.join(', ')}</p>
      </div>
    {/if}
  </aside>
</div>

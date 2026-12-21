<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import type { PageProps } from './$types'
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

  /** Email › Setup › Webhooks: the endpoints, adding one (admins), its secret shown once after adding. */
  let { data, form }: PageProps = $props()
  const created = $derived(
    form && form.action === 'create' && 'secret' in form ? (form as { id: string; url: string; secret: string }) : null,
  )
  const createError = $derived(shownErrorOf(form && form.action === 'create' ? form : null))
  let adding = $state(false)

  const STATUS: Record<string, () => string> = {
    active: m.email_webhooks_status_active,
    paused: m.email_webhooks_status_paused,
    auto_disabled: m.email_webhooks_status_auto_disabled,
  }
  const when = (iso: string | null) =>
    iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : null
</script>

<svelte:head><title>{docTitle(m.email_webhooks_title(), m.wish_area_email())}</title></svelte:head>

<SectionHeader title={m.email_webhooks_title()} description={m.email_webhooks_description()}>
  {#snippet actions()}
    {#if data.email.isAdmin && !adding}
      <Button variant="outline" onclick={() => (adding = true)} data-testid="webhook-add-open"
        >{m.email_webhooks_add()}</Button
      >
    {/if}
  {/snippet}
</SectionHeader>

{#if created}
  <div class="mt-5 max-w-3xl rounded-lg border border-border px-4 py-3 sm:px-5" data-testid="webhook-created">
    <p class="text-sm font-medium">{m.email_webhooks_created({ url: created.url })}</p>
    <p class="mt-1 text-xs text-muted-foreground">{m.email_webhooks_secret_hint()}</p>
    <div class="mt-2 flex items-center gap-2">
      <code class="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1 text-xs" data-testid="webhook-secret">{created.secret}</code>
      <CopyButton value={created.secret} label={m.email_webhooks_copy_secret()} />
    </div>
    <a class="mt-2 flex w-fit items-center type-body underline underline-offset-4" href={resolve(`/m/email/webhooks/${created.id}`)}
      >{m.email_webhooks_open()}</a
    >
  </div>
{/if}

{#if adding && data.email.isAdmin}
  <form
    method="POST"
    action="?/create"
    class="mt-5 grid max-w-3xl gap-4 rounded-lg border border-border px-4 py-4 sm:px-5"
    use:enhance={() =>
      async ({ result, update }) => {
        await update()
        if (result.type === 'success') adding = false
      }}
    data-testid="webhook-add"
  >
    <div class="grid gap-1.5">
      <Label for="webhook-url">{m.email_webhooks_url()}</Label>
      <Input id="webhook-url" name="url" type="url" required placeholder="https://example.com/webhooks/mail" dictation={false} />
    </div>
    <div class="grid gap-1.5">
      <Label for="webhook-description">{m.email_webhooks_description_label()}</Label>
      <Input id="webhook-description" name="description" maxlength={500} placeholder={m.email_webhooks_description_placeholder()} />
    </div>
    <WebhookEventsPicker events={data.events} domains={data.domains} idPrefix="webhook-new" />
    <div class="flex gap-2">
      <Button type="submit">{m.email_webhooks_add()}</Button>
      <Button type="button" variant="ghost" onclick={() => (adding = false)}>{m.email_webhooks_cancel()}</Button>
    </div>
    {#if createError}<ErrorNotice {...createError} />{/if}
  </form>
{/if}

{#if data.webhooks.length === 0}
  <p class="mt-5 text-sm text-muted-foreground" data-testid="webhooks-empty">{m.email_webhooks_empty()}</p>
{:else}
  <ul class="mt-5 divide-y divide-border rounded-lg border border-border" data-testid="webhooks-list">
    {#each data.webhooks as w (w.id)}
      <li>
        <a
          href={resolve(`/m/email/webhooks/${w.id}`)}
          class="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-muted/40 sm:px-5"
          data-testid={`webhook-${w.id}`}
        >
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm font-medium">{w.url}</span>
            <span class="block truncate text-xs text-muted-foreground"
              >{w.description ? `${w.description} · ` : ''}{w.domains.length > 0 ? `${w.domains.join(', ')} · ` : ''}{w.eventTypes.length === 0
                ? m.email_webhooks_all_events()
                : w.eventTypes.join(', ')}</span
            >
          </span>
          <span class="text-xs {w.status === 'active' ? 'text-muted-foreground' : 'text-destructive'}"
            >{STATUS[w.status]?.() ?? w.status}{#if w.lastFailureAt && (!w.lastSuccessAt || w.lastFailureAt > w.lastSuccessAt)}
              · {m.email_webhooks_last_failure({ when: when(w.lastFailureAt) ?? '' })}{:else if w.lastSuccessAt}
              · {m.email_webhooks_last_success({ when: when(w.lastSuccessAt) ?? '' })}{/if}</span
          >
        </a>
      </li>
    {/each}
  </ul>
{/if}

<section class="mt-8 max-w-3xl text-sm text-muted-foreground" data-testid="webhooks-howto">
  <Heading level={3} class="text-foreground">{m.email_webhooks_howto_title()}</Heading>
  <p class="mt-1">{m.email_webhooks_howto_body()}</p>
  <pre class="mt-2 overflow-x-auto rounded bg-muted px-3 py-2 text-xs text-foreground">{`X-Eigen-Event: email.delivered
X-Eigen-Event-Id: <id, the same on every retry>
X-Eigen-Timestamp: <unix ms>
X-Eigen-Signature: v1=hex(HMAC-SHA256(secret, timestamp + "." + body))

{ "id", "type", "version", "createdAt", "data", "callId", "attempt" }`}</pre>
  <p class="mt-2">{m.email_webhooks_howto_retry()}</p>
</section>

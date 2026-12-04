<script lang="ts">
  import type { PageProps } from './$types'
  import { resolve } from '$app/paths'
  import CopyButton from '$lib/components/email/copy-button.svelte'
  import SendingKeys from '$lib/components/email/sending-keys.svelte'
  import SectionHeader from '$lib/components/page/section-header.svelte'
  import { docTitle } from '$lib/shell/title'
  import { m } from '$lib/paraglide/messages.js'

  let { data }: PageProps = $props()
  /** The key just created (shown once) fills the example; otherwise the env var. */
  let createdKey = $state<string | null>(null)
  const from = $derived(data.sender ?? m.email_ses_from_placeholder())
  const curl = $derived(
    `curl -X POST ${data.endpoint} \\\n` +
      `  -H "Authorization: Bearer ${createdKey ?? '$EE_API_KEY'}" \\\n` +
      `  -H "Content-Type: application/json" \\\n` +
      `  -d '{\n` +
      `    "from": "${from}",\n` +
      `    "to": "someone@example.com",\n` +
      `    "subject": "Your order has shipped",\n` +
      `    "text": "Hi! Your order is on its way.",\n` +
      `    "idempotencyKey": "order-1001-shipped"\n` +
      `  }'`,
  )

  const required = () => m.email_api_required()
  const requiredUnlessTemplate = () => `${m.email_api_required()}*`
  const optional = () => m.email_api_optional()
  const FIELDS: [string, () => string, () => string][] = [
    ['to', required, m.email_api_field_to],
    ['subject', requiredUnlessTemplate, m.email_api_field_subject],
    ['text', requiredUnlessTemplate, m.email_api_field_text],
    ['html', optional, m.email_api_field_html],
    ['from', optional, m.email_api_field_from],
    ['replyTo', optional, m.email_api_field_reply_to],
    ['scheduledAt', optional, m.email_api_field_scheduled_at],
    ['templateId', optional, m.email_api_field_template_id],
    [
      'variables',
      optional,
      () =>
        m.email_api_field_variables({
          variables: '{{ variables }}',
          example: '{ "firstName": "Ada" }',
        }),
    ],
    ['idempotencyKey', optional, m.email_api_field_idempotency_key],
  ]
  const ANSWERS: [string, () => string][] = [
    [
      '200',
      () =>
        m.email_api_answer_200({
          shape: '{ "id", "status": "sent" | "scheduled" | "suppressed", "to" }',
        }),
    ],
    ['400', m.email_api_answer_400],
    ['401 / 403', m.email_api_answer_401],
    ['404 / 422', m.email_api_answer_404],
    ['429', m.email_api_answer_429],
    ['502 / 503', m.email_api_answer_502],
  ]
</script>

<svelte:head><title>{docTitle(m.email_api_doc_title(), m.wish_area_email())}</title></svelte:head>

<SectionHeader
  title={m.email_api_title()}
  description={m.email_api_description()}
/>

<div class="mt-6 grid max-w-4xl gap-8">
  <section aria-labelledby="step-key" data-testid="api-step-key">
    <h3 id="step-key" class="text-sm font-medium">
      <span class="text-muted-foreground">1.</span> {m.email_api_step_key()}
    </h3>
    <p class="mt-1 text-sm text-muted-foreground">
      {m.email_api_step_key_hint()}
    </p>
    <div class="mt-3">
      <SendingKeys canManage={data.email.isAdmin} onCreated={(k) => (createdKey = k)} />
    </div>
  </section>

  <section aria-labelledby="step-send" data-testid="api-step-send">
    <h3 id="step-send" class="text-sm font-medium">
      <span class="text-muted-foreground">2.</span> {m.email_api_step_send()}
    </h3>
    <p class="mt-1 text-sm text-muted-foreground">
      {createdKey ? m.email_api_step_send_hint_key() : m.email_api_step_send_hint_env()}
    </p>
    {#if !data.sender}
      <p class="mt-2 text-sm text-destructive">
        {m.email_api_not_connected()}
      </p>
    {/if}
    <div class="relative mt-3">
      <pre
        class="overflow-x-auto rounded-lg bg-muted px-4 py-3 pr-12 font-mono text-xs leading-relaxed"
        data-testid="api-curl">{curl}</pre>
      <div class="absolute top-2 right-2">
        <CopyButton value={curl} label={m.email_api_copy_example()} testid="api-curl-copy" />
      </div>
    </div>
    <p class="mt-2 flex items-center gap-1 text-xs text-muted-foreground">
      {m.email_api_endpoint()} <code class="font-mono">{data.endpoint}</code>
      <CopyButton value={data.endpoint} label={m.email_api_copy_endpoint()} />
    </p>
  </section>

  <section aria-labelledby="step-check">
    <h3 id="step-check" class="text-sm font-medium">
      <span class="text-muted-foreground">3.</span> {m.email_api_step_check()}
    </h3>
    <p class="mt-1 text-sm text-muted-foreground">
      {m.email_api_step_check_before()} <a class="underline underline-offset-4" href={resolve('/m/email/logs')}
        >{m.email_logs_title()}</a
      > {m.email_api_step_check_after()}
    </p>
  </section>

  <section aria-labelledby="ref-heading" class="border-t border-border pt-6">
    <h3 id="ref-heading" class="text-sm font-medium">{m.email_api_reference()}</h3>
    <p class="mt-1 text-xs text-muted-foreground">{m.email_api_unless_template()}</p>
    <div class="mt-3 overflow-x-auto rounded-lg border border-border">
      <table class="w-full text-left text-sm">
        <thead class="border-b border-border text-xs text-muted-foreground">
          <tr
            ><th class="px-4 py-2 font-medium">{m.email_api_field()}</th><th class="px-4 py-2 font-medium"></th><th
              class="px-4 py-2 font-medium">{m.email_api_what_it_is()}</th
            ></tr
          >
        </thead>
        <tbody class="divide-y divide-border">
          {#each FIELDS as [name, need, what] (name)}
            <tr>
              <td class="px-4 py-2 font-mono text-xs">{name}</td>
              <td class="px-4 py-2 text-xs text-muted-foreground">{need()}</td>
              <td class="px-4 py-2 text-muted-foreground">{what()}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    <dl class="mt-4 grid gap-2 text-sm">
      {#each ANSWERS as [code, what] (code)}
        <div class="flex gap-4">
          <dt class="w-20 shrink-0 font-mono text-xs leading-5">{code}</dt>
          <dd class="text-muted-foreground">{what()}</dd>
        </div>
      {/each}
    </dl>
    <p class="mt-4 text-sm text-muted-foreground">
      {m.email_api_agent_before()} <code class="font-mono">{data.howtoUrl}</code> {m.email_api_agent_after()}
    </p>
  </section>
</div>

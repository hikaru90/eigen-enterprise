<script lang="ts">
  import * as Item from '$lib/components/ui/item'
  import { Heading } from '$lib/components/ui/typography'
  import type { PageProps } from './$types'
  import Check from '@lucide/svelte/icons/check'
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import CopyButton from '$lib/components/email/copy-button.svelte'
  import DnsStatus from '$lib/components/email/dns-status.svelte'
  import ManagedMailCard from '$lib/components/email/managed-mail-card.svelte'
  import MessageStatus from '$lib/components/email/message-status.svelte'
  import SesConnectForm from '$lib/components/email/ses-connect-form.svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import SectionHeader from '$lib/components/page/section-header.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { NativeSelect } from '$lib/components/ui/native-select'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import { docTitle } from '$lib/shell/title'
  import { m } from '$lib/paraglide/messages.js'

  let { data, form }: PageProps = $props()
  const isAdmin = $derived(data.email.isAdmin)
  const account = $derived(data.account)
  const firstDomain = $derived(data.domains[0] ?? null)
  const verifiedDomain = $derived(data.domains.find((d) => d.sendable) ?? null)
  const feedback = (action: string) =>
    form && form.action === action
      ? (form as { ok?: boolean; error?: string; sentTo?: string })
      : null
  const addDomainError = $derived(shownErrorOf(feedback('addDomain')))
  const testError = $derived(shownErrorOf(feedback('test')))
  const eventsError = $derived(shownErrorOf(feedback('events')))
  const receivingError = $derived(shownErrorOf(feedback('receiving')))
  const reputationLabel: Record<string, () => string> = {
    unjudged: m.email_reputation_band_unjudged,
    healthy: m.email_reputation_band_healthy,
    watch: m.email_reputation_band_watch,
    held: m.email_reputation_band_held,
    paused: m.email_reputation_band_paused,
  }
  const pctOf = (r: number | null) => (r === null ? '—' : `${(r * 100).toFixed(r < 0.01 ? 2 : 1)}%`)
  let busy = $state<string | null>(null)
  let changingKeys = $state(false)

  type Step = { id: string; title: string; done: boolean; detail: string }
  const steps = $derived<Step[]>([
    account?.managed
      ? {
          id: 'connect',
          title: m.email_setup_step_managed_title(),
          done: true,
          detail: account.sender
            ? m.email_setup_step_managed_detail_sender({ sender: account.sender })
            : m.email_setup_step_managed_detail(),
        }
      : {
          id: 'connect',
          title: m.email_setup_step_connect_title(),
          done: Boolean(account),
          detail: account
            ? m.email_setup_step_connect_detail_done({ region: account.region, sender: account.sender })
            : m.email_setup_step_connect_detail(),
        },
    {
      id: 'domain',
      title: m.email_setup_step_domain_title(),
      done: data.domains.length > 0,
      detail:
        data.domains.length > 0
          ? `${data.domains.map((d) => d.name).join(', ')}`
          : data.suggestedDomain
            ? m.email_setup_step_domain_detail_suggested({ domain: data.suggestedDomain })
            : m.email_setup_step_domain_detail(),
    },
    {
      id: 'dns',
      title: m.email_setup_step_dns_title(),
      done: Boolean(verifiedDomain),
      detail: verifiedDomain
        ? verifiedDomain.adopted
          ? m.email_setup_step_dns_detail_adopted({ domain: verifiedDomain.name })
          : m.email_setup_step_dns_detail_verified({ domain: verifiedDomain.name })
        : firstDomain
          ? m.email_setup_step_dns_detail_pending({ domain: firstDomain.name })
          : m.email_setup_step_dns_detail(),
    },
    {
      id: 'test',
      title: m.email_setup_step_test_title(),
      done: data.sentAny,
      detail: data.sentAny
        ? m.email_setup_step_test_detail_done()
        : m.email_setup_step_test_detail({ email: data.me.email }),
    },
  ])

  const eventsCopy: Record<string, () => string> = {
    not_set_up: m.email_setup_events_not_set_up,
    waiting: m.email_setup_events_waiting,
    ready: m.email_setup_events_ready,
    failed: m.email_setup_not_working,
  }

  const receivingCopy: Record<string, () => string> = {
    not_set_up: m.email_setup_receiving_not_set_up,
    waiting: m.email_setup_receiving_waiting,
    ready: m.email_setup_receiving_ready,
    failed: m.email_setup_not_working,
  }

  const when = (iso: string) =>
    new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
</script>

<svelte:head><title>{docTitle(m.email_setup_doc_title())}</title></svelte:head>

{#snippet addDomainForm(where: 'step' | 'list')}
  <form
    method="POST"
    action="?/addDomain"
    class="mt-3 flex max-w-xl flex-wrap items-center gap-2"
    data-testid="domain-add"
    use:enhance={() => {
      busy = 'addDomain'
      return async ({ update }) => {
        await update()
        busy = null
      }
    }}
  >
    <label class="sr-only" for={`domain-name-${where}`}>{m.email_domain()}</label>
    <Input
      dictation={false}
      id={`domain-name-${where}`}
      name="name"
      required
      class="h-5 max-w-64 flex-1"
      placeholder={m.email_setup_domain_placeholder()}
      autocomplete="off"
      value={where === 'step' ? (data.suggestedDomain ?? '') : ''}
      disabled={busy === 'addDomain'}
    />
    <Button
      type="submit"
      variant={where === 'step' ? 'default' : 'outline'}
      disabled={busy === 'addDomain'}
      data-testid={where === 'step' ? 'email-step-add-domain' : undefined}
      >{busy === 'addDomain'
        ? m.email_setup_adding()
        : where === 'step'
          ? m.email_setup_add_domain()
          : m.email_setup_add_another_domain()}</Button
    >
    {#if addDomainError}
      <ErrorNotice {...addDomainError} class="w-full" />
    {/if}
  </form>
{/snippet}

<div class="grid gap-x-10 gap-y-2 @5xl:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
  <section aria-labelledby="setup-heading">
    <SectionHeader
      title={m.email_setup_title()}
      description={m.email_setup_description()}
      testid="email-setup"
    />
    <span id="setup-heading" class="sr-only">{m.email_setup_title()}</span>
    <ol
      class="mt-4 divide-y divide-border rounded-lg border border-border"
      data-testid="email-checklist"
    >
      {#each steps as step, i (step.id)}
        <li
          class="flex gap-4 px-4 py-4 sm:px-5"
          data-testid={`email-step-${step.id}`}
          data-done={step.done}
        >
          <span
            class="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border text-xs font-medium {step.done
              ? 'border-primary bg-primary text-primary-foreground'
              : 'border-border text-muted-foreground'}"
            aria-hidden="true"
            >{#if step.done}<Check class="size-3" />{:else}{i + 1}{/if}</span
          >
          <div class="min-w-0 flex-1">
            <Heading level={3}>
              {step.title}<span class="sr-only">{step.done ? ` ${m.email_setup_step_done()}` : ` ${m.email_setup_step_todo()}`}</span>
            </Heading>
            <p class="mt-0.5 text-sm text-muted-foreground">{step.detail}</p>

            {#if step.id === 'connect'}
              {#if account?.managed}
                {#if isAdmin}
                  <details class="mt-3" data-testid="email-own-ses">
                    <summary class="cursor-pointer type-body text-muted-foreground"
                      >{m.email_setup_own_ses()}</summary
                    >
                    <p class="mt-2 text-xs text-muted-foreground">
                      {m.email_setup_own_ses_hint()}
                    </p>
                    <div class="mt-3"><SesConnectForm /></div>
                  </details>
                {/if}
              {:else if !account}
                {#if isAdmin}
                  <div class="mt-4"><SesConnectForm /></div>
                {:else}
                  <p class="mt-2 text-sm text-muted-foreground">
                    {m.email_setup_owner_connects()}
                  </p>
                {/if}
              {:else if isAdmin}
                {#if changingKeys}
                  <div class="mt-4">
                    <SesConnectForm
                      initialRegion={account.region}
                      initialSender={account.sender}
                      submitLabel={m.email_setup_save_and_test()}
                    />
                  </div>
                {:else}
                  <Button
                    class="mt-3"
                    variant="outline"
                    onclick={() => (changingKeys = true)}>{m.email_setup_change_keys()}</Button
                  >
                {/if}
              {/if}
            {:else if step.id === 'domain' && account && !step.done && isAdmin}
              {@render addDomainForm('step')}
            {:else if step.id === 'dns' && firstDomain && !step.done}
              <Button
                class="mt-3"
                href={`/m/email/domains/${firstDomain.id}`}
                data-testid="email-step-dns">{m.email_setup_see_dns()}</Button
              >
            {:else if step.id === 'test' && account && isAdmin}
              <form
                method="POST"
                action="?/test"
                class="mt-3 flex flex-wrap items-center gap-2"
                use:enhance={() => {
                  busy = 'test'
                  return async ({ update }) => {
                    await update({ reset: false })
                    busy = null
                  }
                }}
              >
                {#if data.senders.length > 1}
                  <label class="sr-only" for="test-from">{m.email_from()}</label>
                  <NativeSelect
                    id="test-from"
                    name="from"
                    value={(data.senders.find((s) => s.isDefault) ?? data.senders[0])?.address}
                  >
                    {#each data.senders as s (s.address)}<option
                        value={s.address}>{s.address}</option
                      >{/each}
                  </NativeSelect>
                {/if}
                <Button
                  type="submit"
                  variant={step.done ? 'outline' : 'default'}
                  disabled={busy === 'test'}
                  data-testid="email-send-test">{m.email_setup_send_test_to({ email: data.me.email })}</Button
                >
              </form>
              {#if feedback('test')?.ok}
                <p class="mt-2 text-sm" role="status" data-testid="email-test-sent">
                  {m.email_setup_sent_to({ to: feedback('test')?.sentTo ?? '' })}
                  <a class="underline underline-offset-4" href={resolve('/m/email/logs')}
                    >{m.email_setup_see_in_logs()}</a
                  >
                </p>
              {:else if testError}
                <ErrorNotice {...testError} class="mt-2" />
              {/if}
            {/if}
          </div>
        </li>
      {/each}
    </ol>

    {#if account}
      <section id="domains" class="mt-8 scroll-mt-6" aria-labelledby="domains-heading">
        <SectionHeader
          title={m.email_setup_domains_title()}
          description={m.email_setup_domains_description()}
        />
        <span id="domains-heading" class="sr-only">{m.email_setup_domains_title()}</span>
        {#if data.domains.length === 0}
          <p class="mt-3 text-sm text-muted-foreground" data-testid="domains-empty">
            {m.email_setup_domains_empty()}
          </p>
        {:else}
          <ul
            class="mt-3 divide-y divide-border rounded-lg border border-border"
            data-testid="domains-list"
          >
            {#each data.domains as d (d.id)}
              <li>
                <a
                  class="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-muted/50 sm:px-5"
                  href={resolve(`/m/email/domains/${d.id}`)}
                  data-testid={`domain-row-${d.name}`}
                >
                  <span class="min-w-0 flex-1 truncate text-sm font-medium">{d.name}</span>
                  <span class="text-xs text-muted-foreground"
                    >{m.email_setup_records_found({ done: d.recordsDone, required: d.recordsRequired })}</span
                  >
                  {#if d.receiving}<span class="text-xs text-muted-foreground">{m.email_setup_receives_mail()}</span
                    >{/if}
                  {#if d.tracking}<span class="text-xs text-muted-foreground"
                      >{m.email_setup_tracking()}</span
                    >{/if}
                  <DnsStatus status={d.status} />
                </a>
              </li>
            {/each}
          </ul>
        {/if}
        {#if isAdmin && data.domains.length > 0}
          <div class="mt-3">{@render addDomainForm('list')}</div>
        {/if}
        <p class="mt-3 text-xs text-muted-foreground" data-testid="email-domains-settings-link">
          {m.email_setup_settings_domains_hint()}
          <a class="underline underline-offset-2" href={resolve('/settings/domains')}
            >{m.email_setup_settings_domains_link()}</a
          >.
        </p>
      </section>
    {/if}
  </section>

  <aside class="flex flex-col gap-6" aria-label={m.email_setup_account()}>
    <div>
      <SectionHeader title={account?.managed ? m.email_setup_mail_account() : m.email_setup_ses_account()} />
      {#if account?.managed}
        <ManagedMailCard
          region={account.region}
          sender={account.sender}
          paused={account.managed.paused}
          error={account.accountError?.error ?? null}
          agent={account.accountError?.agent ?? null}
        />
      {:else if account}
        <dl
          class="mt-3 divide-y divide-border rounded-lg border border-border text-sm"
          data-testid="email-account"
        >
          <div class="flex justify-between gap-4 px-4 py-2.5">
            <dt class="text-muted-foreground">{m.email_region()}</dt>
            <dd>{account.region}</dd>
          </div>
          <div class="flex justify-between gap-4 px-4 py-2.5">
            <dt class="text-muted-foreground">{m.email_default_sender()}</dt>
            <dd class="min-w-0 truncate">{account.sender}</dd>
          </div>
          <div class="px-4 py-2.5">
            <div class="flex justify-between gap-4">
              <dt class="text-muted-foreground">{m.email_setup_sending_to()}</dt>
              <dd>
                {account.sandbox === null
                  ? '—'
                  : account.sandbox
                    ? m.email_setup_verified_only()
                    : m.email_setup_anyone()}
              </dd>
            </div>
            {#if account.sandbox}
              <p class="mt-1.5 text-xs text-muted-foreground" data-testid="email-sandbox">
                {m.email_setup_sandbox()}
                <a
                  class="underline underline-offset-4"
                  href="https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html"
                  target="_blank"
                  rel="noopener noreferrer">{m.email_setup_request_production()}</a
                > {m.email_setup_to_mail_anyone()}
              </p>
            {/if}
            {#if account.accountError}<ErrorNotice
                {...account.accountError}
                class="mt-1.5 text-xs"
              />{/if}
          </div>
        </dl>

        <div
          class="mt-4 rounded-lg border border-border px-4 py-3 text-sm"
          data-testid="email-events"
          data-status={account.events.status}
        >
          <Heading level={3}>{m.email_setup_delivery_tracking()}</Heading>
          <p class="mt-1 text-muted-foreground">{eventsCopy[account.events.status]?.()}</p>
          {#if account.events.error}<ErrorNotice {...account.events.error} class="mt-1" />{/if}
          {#if eventsError}<ErrorNotice {...eventsError} class="mt-1" />{/if}
          {#if isAdmin && account.events.status !== 'ready'}
            <form method="POST" action="?/events" class="mt-2" use:enhance>
              <Button type="submit" variant="outline">{m.email_setup_again()}</Button>
            </form>
          {/if}
        </div>
        {#if account.receiving}
          {@const r = account.receiving}
          <div
            class="mt-4 rounded-lg border border-border px-4 py-3 text-sm"
            data-testid="email-receiving"
            data-status={r.status}
          >
            <Heading level={3}>{m.email_setup_receiving()}</Heading>
            <p class="mt-1 text-muted-foreground">{receivingCopy[r.status]?.()}</p>
            {#if r.error}<ErrorNotice
                {...r.error}
                class="mt-1"
                testid="email-receiving-error"
              />{/if}
            {#if receivingError}<ErrorNotice {...receivingError} class="mt-1" />{/if}
            {#if r.domains.length > 0}
              <ul class="mt-2 divide-y divide-border rounded-md border border-border">
                {#each r.domains as d (d.id)}
                  <li class="flex items-center justify-between gap-3 px-3 py-1.5">
                    <a
                      class="min-w-0 truncate underline-offset-4 hover:underline"
                      href={resolve(`/m/email/domains/${d.id}`)}>{d.name}</a
                    >
                    <span class="shrink-0 text-xs text-muted-foreground"
                      >{d.mx === 'SUCCESS'
                        ? m.email_setup_mx_ok()
                        : d.mx === 'TEMPORARY_FAILURE'
                          ? m.email_setup_mx_failed()
                          : m.email_setup_mx_pending()}</span
                    >
                  </li>
                {/each}
              </ul>
            {/if}
            {#if isAdmin && r.status !== 'ready'}
              <form
                method="POST"
                action="?/receiving"
                class="mt-2"
                use:enhance={() => {
                  busy = 'receiving'
                  return async ({ update }) => {
                    await update()
                    busy = null
                  }
                }}
              >
                <Button
                  type="submit"
                  variant="outline"
                  disabled={busy === 'receiving'}
                  data-testid="email-receiving-setup"
                  >{r.status === 'not_set_up'
                    ? m.email_setup_receiving_setup()
                    : m.email_setup_receiving_again()}</Button
                >
              </form>
            {/if}
            {#if isAdmin}
              <details class="mt-3">
                <summary class="cursor-pointer type-body text-muted-foreground"
                  >{m.email_setup_iam_summary()}</summary
                >
                <p class="mt-2 text-xs text-muted-foreground">
                  {m.email_setup_iam_hint()}
                </p>
                <div class="mt-2 flex items-start gap-1">
                  <pre
                    class="max-h-64 min-w-0 flex-1 overflow-auto rounded-md bg-muted px-3 py-2 font-mono text-xs"
                    data-testid="email-receiving-iam">{r.iamPolicy}</pre>
                  <CopyButton value={r.iamPolicy} label={m.email_setup_copy_iam()} />
                </div>
              </details>
            {/if}
          </div>
        {/if}
      {:else}
        <p class="mt-3 text-sm text-muted-foreground">{m.email_setup_not_connected()}</p>
      {/if}
    </div>

    {#if data.reputation}
      {@const rep = data.reputation}
      <Item.Root variant="outline" class={rep.sendingHeld ? 'border-destructive/50' : ''}>
        {#snippet child({ props })}
          <a {...props} href={resolve('/m/email/reputation')} data-testid="email-reputation" data-band={rep.band}>
            <Item.Content>
        <span class="flex items-center justify-between gap-3">
          <span class="font-medium">{m.email_setup_sender_reputation()}</span>
          <span class="text-xs {rep.sendingHeld ? 'text-destructive' : 'text-muted-foreground'}"
            >{reputationLabel[rep.band]?.() ?? rep.band}</span
          >
        </span>
        <span class="mt-1 block text-muted-foreground tabular-nums"
          >{rep.bounceRate === null ? m.email_setup_no_mail_counted() : m.email_setup_rates({ bounced: pctOf(rep.bounceRate), spam: pctOf(rep.complaintRate) })}{rep.flagged > 0
            ? ` · ${m.email_setup_flagged({ count: rep.flagged })}`
            : ''}</span
        >
            </Item.Content>
          </a>
        {/snippet}
      </Item.Root>
    {/if}

    {#if account}
      <div>
        <SectionHeader title={m.email_setup_recent_mail()}>
          {#snippet actions()}
            <a
              class="type-body text-muted-foreground underline-offset-4 hover:underline"
              href={resolve('/m/email/logs')}>{m.email_setup_all_logs()}</a
            >
          {/snippet}
        </SectionHeader>
        {#if data.recent.length === 0}
          <p class="mt-3 text-sm text-muted-foreground">{m.email_setup_nothing_sent()}</p>
        {:else}
          <ul class="mt-3 divide-y divide-border rounded-lg border border-border">
            {#each data.recent as msg (msg.id)}
              <li>
                <a
                  class="flex items-center gap-3 px-4 py-2.5 hover:bg-muted/50"
                  href={resolve(`/m/email/logs/${msg.id}`)}
                >
                  <span class="min-w-0 flex-1">
                    <span class="block truncate text-sm">{msg.subject}</span>
                    <span class="block truncate text-xs text-muted-foreground"
                      >{msg.to} · {when(msg.createdAt)}</span
                    >
                  </span>
                  <MessageStatus status={msg.status} />
                </a>
              </li>
            {/each}
          </ul>
        {/if}
      </div>
    {/if}
  </aside>
</div>

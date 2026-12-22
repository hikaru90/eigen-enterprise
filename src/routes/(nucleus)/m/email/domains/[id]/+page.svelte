<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import type { PageProps } from './$types'
  import RefreshCw from '@lucide/svelte/icons/refresh-cw'
  import { tick } from 'svelte'
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import DnsRecordsTable from '$lib/components/email/dns-records-table.svelte'
  import DnsStatus from '$lib/components/email/dns-status.svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Switch } from '$lib/components/ui/switch'
  import { shownErrorOf, type ErrorReport } from '$lib/errors/agent-report'
  import { docTitle } from '$lib/shell/title'
  import { m } from '$lib/paraglide/messages.js'

  let { data, form }: PageProps = $props()
  const d = $derived(data.domain)
  let busy = $state<string | null>(null)

  const when = (iso: string | null) =>
    iso
      ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
      : m.email_domain_not_yet()
  const feedback = (action: string) =>
    form && form.action === action
      ? (form as {
          ok?: boolean
          error?: string
          receiving?: boolean
          receivingError?: ErrorReport | null
        })
      : null
  const recheckError = $derived(shownErrorOf(feedback('recheck')))
  const receivingFormError = $derived(shownErrorOf(feedback('receiving')))
  const receivingSetupError = $derived(feedback('receiving')?.receivingError ?? null)
  const deleteError = $derived(shownErrorOf(feedback('delete')))
  const receiving = $derived(data.receiving)
  const mxList = $derived(receiving.currentMx.map((r) => `${r.priority} ${r.exchange}`).join(', '))
  /** Both switches save at once: the form is posted when its hidden field has taken the new value. */
  let trackingForm = $state<HTMLFormElement | null>(null)
  let receivingForm = $state<HTMLFormElement | null>(null)
  /** What was just switched, until the server answered (or the question was declined); then the saved state shows. */
  let receivingWanted = $state<boolean | null>(null)
  const enhanced = (name: string) => () => {
    busy = name
    return async ({ update }: { update: () => Promise<void> }) => {
      await update()
      busy = null
    }
  }
</script>

<svelte:head><title>{docTitle(m.email_setup_domains_title(), m.wish_area_email())}</title></svelte:head>

<div class="mt-8">
  <a
    class="type-body text-muted-foreground hover:text-foreground"
    href={resolve('/m/email/setup')}>{m.email_domain_back()}</a
  >
  <div class="mt-2 flex flex-wrap items-center gap-3">
    <Heading level={2} data-testid="domain-name">{d.name}</Heading>
    <DnsStatus status={d.status} />
  </div>
  <p class="mt-1 text-sm text-muted-foreground" data-testid="domain-summary">
    {#if d.sendable}
      {m.email_domain_verified({ domain: d.name })}
      {#if d.isVerifying}{m.email_domain_still_confirming()}{/if}
    {:else}
      {d.isVerifying
        ? m.email_domain_add_records_verifying({ domain: d.name })
        : m.email_domain_add_records({ domain: d.name })}
    {/if}
  </p>
  {#if d.adopted}
    <p class="mt-1 text-sm text-muted-foreground" data-testid="domain-adopted">
      {m.email_domain_adopted()}
    </p>
  {/if}
  {#if data.domainError}<ErrorNotice
      {...data.domainError}
      class="mt-2"
      testid="domain-error"
    />{/if}
</div>

<div class="mt-6">
  <DnsRecordsTable domain={d.name} records={d.records} />
</div>

<p class="mt-2 text-xs text-muted-foreground">{m.email_domain_last_checked({ when: when(d.lastCheckedAt) })}</p>

{#if data.email.isAdmin}
  <div class="mt-6 flex max-w-3xl flex-col gap-6">
    <form method="POST" action="?/recheck" use:enhance={enhanced('recheck')}>
      <Button
        type="submit"
        variant="outline"
        disabled={busy === 'recheck'}
        data-testid="domain-recheck"
      >
        <RefreshCw class="size-4 {busy === 'recheck' ? 'animate-spin' : ''}" /> {m.email_domain_recheck()}
      </Button>
      {#if recheckError}<ErrorNotice {...recheckError} class="mt-2" />{/if}
    </form>

    <form
      bind:this={trackingForm}
      method="POST"
      action="?/tracking"
      use:enhance={enhanced('tracking')}
      class="rounded-lg border border-border px-4 py-3"
    >
      <label class="flex items-start gap-3 text-sm">
        <Switch
          name="tracking"
          class="mt-px"
          checked={d.tracking}
          onCheckedChange={() => void tick().then(() => trackingForm?.requestSubmit())}
          data-testid="domain-tracking"
        />
        <span>
          <span class="font-medium">{m.email_domain_tracking()}</span>
          <span class="block text-muted-foreground"
            >{m.email_domain_tracking_hint()}</span
          >
        </span>
      </label>
    </form>

    {#if d.sendable || receiving.on}
      <form
        bind:this={receivingForm}
        method="POST"
        action="?/receiving"
        use:enhance={({ formData, cancel }) => {
          if (
            formData.has('receiving') &&
            !confirm(
              receiving.currentMx.length > 0
                ? m.email_domain_receiving_move_confirm({ domain: d.name, mx: mxList })
                : m.email_domain_receiving_confirm({ domain: d.name }),
            )
          ) {
            receivingWanted = null
            return cancel()
          }
          const done = enhanced('receiving')()
          return async (result) => {
            await done(result)
            receivingWanted = null
          }
        }}
        class="rounded-lg border border-border px-4 py-3"
        data-testid="domain-receiving"
      >
        <label class="flex items-start gap-3 text-sm">
          <Switch
            name="receiving"
            class="mt-px"
            bind:checked={() => receivingWanted ?? receiving.on, (on) => (receivingWanted = on)}
            disabled={busy === 'receiving'}
            onCheckedChange={() => void tick().then(() => receivingForm?.requestSubmit())}
            data-testid="domain-receiving-switch"
          />
          <span>
            <span class="font-medium">{m.email_domain_receiving()}</span>
            <span class="block text-muted-foreground"
              >{m.email_domain_receiving_hint()}</span
            >
          </span>
        </label>
        {#if !receiving.on}
          {#if receiving.mxError}
            <ErrorNotice {...receiving.mxError} class="mt-2" />
          {:else if receiving.currentMx.length > 0}
            <div
              class="mt-3 rounded-md border border-destructive/40 px-3 py-2 text-sm"
              role="note"
              data-testid="domain-receiving-warning"
            >
              <p class="font-medium">{m.email_domain_elsewhere({ domain: d.name })}</p>
              <p class="mt-1 text-muted-foreground">{m.email_domain_mx_point_to()}</p>
              <ul class="mt-1 font-mono text-xs">
                {#each receiving.currentMx as r (r.exchange)}<li>
                    {r.priority}
                    {r.exchange}
                  </li>{/each}
              </ul>
              <p class="mt-1 text-muted-foreground">
                {m.email_domain_switch_before()} <strong>{m.email_domain_switch_all()}</strong>
                {m.email_domain_switch_after({ domain: d.name })}
              </p>
            </div>
          {:else}
            <p class="mt-2 text-xs text-muted-foreground">
              {m.email_domain_no_mx({ domain: d.name })}
            </p>
          {/if}
        {/if}
        {#if receivingFormError}<ErrorNotice {...receivingFormError} class="mt-2" />{/if}
        {#if receivingSetupError}<ErrorNotice
            error={m.email_domain_receiving_setup_error({ error: receivingSetupError.error })}
            agent={receivingSetupError.agent}
            class="mt-2"
            testid="domain-receiving-error"
          >
            <a class="underline underline-offset-4" href={resolve('/m/email/setup')}
              >{m.email_domain_retry_setup()}</a
            >
          </ErrorNotice>{/if}
        {#if feedback('receiving')?.ok && feedback('receiving')?.receiving === false}<p
            class="mt-2 text-sm"
            role="status"
            data-testid="domain-receiving-off"
          >
            {m.email_domain_receiving_off({ domain: d.name })}
          </p>{/if}
      </form>
    {/if}

    <form
      method="POST"
      action="?/delete"
      use:enhance={({ cancel }) => {
        if (
          !confirm(
            d.adopted
              ? m.email_domain_remove_adopted_confirm({ domain: d.name })
              : m.email_domain_remove_confirm({ domain: d.name }),
          )
        )
          return cancel()
        return enhanced('delete')()
      }}
    >
      <Button type="submit" variant="outline" class="text-destructive" disabled={busy === 'delete'}
        >{m.email_domain_remove()}</Button
      >
      {#if deleteError}<ErrorNotice {...deleteError} class="mt-2" />{/if}
    </form>
  </div>
{/if}

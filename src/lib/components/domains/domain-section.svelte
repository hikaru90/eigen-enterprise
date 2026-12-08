<script lang="ts">
  import { enhance } from '$app/forms'
  import CopyButton from '$lib/components/email/copy-button.svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import StatusPill from '$lib/components/page/status-pill.svelte'
  import { Button } from '$lib/components/ui/button'
  import { STATE_LABEL } from '$lib/domains/contract'
  import {
    dnsSummary,
    encodeShows,
    hostReadiness,
    recordsToFix,
    showsLabel,
    targetChoices,
    type HostView,
    type ObservedRecord,
    type ShowsTarget,
  } from '$lib/domains/host-status'
  import type { DomainView } from '$lib/domains/list'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * One domain on Settings › Domains (plan/domains-one-claim.md): its
   * hostnames — what each shows (a picker, with a confirmation naming what it
   * shows now), email, DNS, claim, certificate — then "Records to add" (only
   * what is missing or wrong) and "Add a hostname". Every button is a form
   * action that runs a domains registry tool; the page shows its answer.
   */
  let {
    domain,
    managed,
    apps,
    mailNote = null,
  }: {
    domain: DomainView
    /** Under ee: what a host shows can be changed. */
    managed: boolean
    /** The apps a host can show. */
    apps: string[]
    mailNote?: string | null
  } = $props()

  /** A picked target waiting for its confirmation. */
  let pending = $state<{ host: string; to: ShowsTarget } | null>(null)
  let removing = $state<string | null>(null)
  /** A picked encryption waiting for its confirmation. */
  let encryption = $state<{ host: string; httpsOnly: boolean } | null>(null)

  const choices = $derived(targetChoices(apps))
  const date = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' })
  const anyClaim = $derived(domain.hosts.some((h) => h.claim !== null))

  /** Records to add across the domain's hosts, each once. */
  const toAdd = $derived.by(() => {
    const seen: string[] = []
    const out: ObservedRecord[] = []
    for (const h of domain.hosts) {
      for (const r of recordsToFix(h.records)) {
        const key = `${r.type} ${r.name} ${r.value}`
        if (seen.includes(key)) continue
        seen.push(key)
        out.push(r)
      }
    }
    return out
  })

  const PURPOSE: Record<string, () => string> = {
    web: () => m.domains_purpose_web(),
    calls: () => m.domains_purpose_calls(),
    claim: () => m.domains_purpose_claim(),
    mail_dkim: () => m.domains_purpose_mail_dkim(),
    mail_mail_from_mx: () => m.domains_purpose_mail_from_mx(),
    mail_spf: () => m.domains_purpose_mail_spf(),
    mail_dmarc: () => m.domains_purpose_mail_dmarc(),
    mail_inbound_mx: () => m.domains_purpose_mail_inbound_mx(),
  }

  function pick(h: HostView, value: string): void {
    const to = choices.find((c) => encodeShows(c) === value)
    pending = to ? { host: h.host, to } : null
  }

  const email = (h: HostView) =>
    !h.email
      ? '—'
      : [
          h.email.sending ? m.domains_email_sending() : null,
          h.email.receiving ? m.domains_email_receiving() : null,
        ]
          .filter(Boolean)
          .join(' · ') || m.domains_email_not_verified()

  /** The host's readiness as the one status pill (on = live). */
  function hostReadinessPill(h: HostView): { label: string; on: boolean } {
    const r = hostReadiness(h)
    return { label: r.label, on: r.tone === 'ok' }
  }

  const removable = (h: HostView) =>
    managed && h.shows.kind !== 'console' && h.shows.kind !== 'calls' && h.shows.kind !== 'nothing'
  /** Only the website and apps may answer on HTTP; the console and calls never do. */
  const httpChoice = (h: HostView) => managed && (h.shows.kind === 'site' || h.shows.kind === 'app')
  const certWaiting = (h: HostView) =>
    managed && (h.certificate?.state === 'failing' || h.certificate?.state === 'pending')

  /** Close the confirmation once the action answered (the page shows the answer). */
  const closing = () => {
    return async ({ update }: { update: () => Promise<void> }) => {
      await update()
      pending = null
      removing = null
      encryption = null
    }
  }
</script>

<section
  id={domain.name}
  class="mt-8 rounded-lg border border-border"
  data-testid="domain-section"
  aria-label={domain.name}
>
  <header class="flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-3">
    <div class="min-w-0">
      <h3 class="truncate text-sm font-semibold">{domain.name}</h3>
      <p class="mt-0.5 text-xs text-muted-foreground" data-testid="domain-source">
        {#if domain.bought}
          {m.domains_bought_through()}
          {#if domain.bought.renewsAt}
            · {domain.bought.autoRenew
              ? m.domains_renews({ date: date(domain.bought.renewsAt) })
              : m.domains_runs_out({ date: date(domain.bought.renewsAt) })}
          {/if}
          · <span data-testid="domain-state">{STATE_LABEL[domain.bought.state]}</span>
        {:else if domain.source === 'hosted'}
          Free address from eigenEnterprise · DNS records written for you
        {:else}
          {m.domains_own_dns()}
        {/if}
      </p>
      {#if domain.bought?.error}
        <ErrorNotice
          class="mt-1 text-xs"
          error={domain.bought.error}
          attempted={m.domains_attempted_register_failed({ name: domain.name })}
        />
      {/if}
      {#if mailNote}<p class="mt-1 text-xs text-muted-foreground">{mailNote}</p>{/if}
    </div>
    {#if domain.hosts.length > 0}
      <form method="POST" action="?/recheck" use:enhance>
        <input type="hidden" name="domain" value={domain.name} />
        {#each domain.hosts as h (h.host)}<input type="hidden" name="host" value={h.host} />{/each}
        <Button type="submit" size="sm" variant="outline">{m.domains_check_now()}</Button>
      </form>
    {/if}
  </header>

  {#if domain.hosts.length === 0}
    <p class="px-4 py-4 text-sm text-muted-foreground">{m.domains_no_hostnames()}</p>
  {:else}
    <div class="overflow-x-auto">
      <table class="w-full min-w-[56rem] text-left text-sm">
        <thead class="border-b border-border text-xs text-muted-foreground">
          <tr>
            <th class="px-4 py-2.5 font-medium">{m.domains_col_address()}</th>
            <th class="px-4 py-2.5 font-medium">{m.domains_col_shows()}</th>
            <th class="px-4 py-2.5 font-medium">{m.wish_area_email()}</th>
            <th class="px-4 py-2.5 font-medium">{m.domains_col_dns()}</th>
            {#if anyClaim}<th class="px-4 py-2.5 font-medium">{m.domains_col_claim()}</th>{/if}
            <th class="px-4 py-2.5 font-medium">{m.domains_col_certificate()}</th>
            <th class="px-4 py-2.5 font-medium">{m.domains_col_encryption()}</th>
            <th class="px-4 py-2.5"><span class="sr-only">{m.domains_col_actions()}</span></th>
          </tr>
        </thead>
        <tbody class="divide-y divide-border align-top">
          {#each domain.hosts as h (h.host)}
            {@const dns = dnsSummary(h.records)}
            <tr id={h.host} data-testid="host-row" class="target:bg-muted/40">
              <td class="px-4 py-3">
                <p class="min-w-36 font-medium break-words">{h.host}</p>
                <div class="mt-1"><StatusPill {...hostReadinessPill(h)} /></div>
              </td>
              <td class="px-4 py-3">
                {#if h.shows.kind === 'calls'}
                  <span data-testid="host-shows">{m.nav_calls()}</span>
                {:else if !managed}
                  <span class="text-muted-foreground" data-testid="host-shows">—</span>
                {:else}
                  <select
                    class="h-9 border border-input bg-card px-2 text-xs"
                    aria-label={m.domains_what_host_shows({ host: h.host })}
                    value={pending?.host === h.host
                      ? encodeShows(pending.to)
                      : encodeShows(h.shows as ShowsTarget)}
                    onchange={(e) => pick(h, e.currentTarget.value)}
                  >
                    {#each choices as c (encodeShows(c))}
                      <option value={encodeShows(c)}>{showsLabel(c)}</option>
                    {/each}
                    {#if h.shows.kind === 'app' && !apps.includes(h.shows.app)}
                      <option value={encodeShows(h.shows)}>{showsLabel(h.shows)}</option>
                    {/if}
                  </select>
                {/if}
              </td>
              <td class="px-4 py-3 text-xs" data-testid="host-email">{email(h)}</td>
              <td class="px-4 py-3" data-testid="host-dns">
                <StatusPill label={dns.label} on={dns.tone === 'ok'} />
              </td>
              {#if anyClaim}
                <td class="px-4 py-3 text-xs" data-testid="host-claim">
                  {#if h.claim === null}—{:else if h.claim.verified}{m.domains_claim_verified()}{:else}{m.domains_claim_waiting()}{/if}
                </td>
              {/if}
              <td class="px-4 py-3 text-xs" data-testid="host-certificate">
                {#if h.certificate === null}
                  <span class="text-muted-foreground">—</span>
                {:else if h.certificate.state === 'issued'}
                  {h.certificate.notAfter
                    ? m.domains_cert_issued_until({ date: date(h.certificate.notAfter) })
                    : m.domains_cert_issued()}
                {:else if h.certificate.state === 'pending'}
                  {m.domains_cert_pending()}
                {:else}
                  <p class="text-destructive">{m.domains_cert_failing()}</p>
                  {#if h.certificate.lastError}
                    <p class="mt-1 break-all text-muted-foreground">{h.certificate.lastError}</p>
                  {/if}
                  {#if h.certificate.nextRetryAt}
                    <p class="mt-1 text-muted-foreground">
                      {m.domains_cert_next_try({
                        when: new Date(h.certificate.nextRetryAt).toLocaleString(),
                      })}
                    </p>
                  {/if}
                {/if}
              </td>
              <td class="px-4 py-3 text-xs" data-testid="host-encryption">
                {#if h.httpsOnly === null}
                  <span class="text-muted-foreground">—</span>
                {:else if httpChoice(h)}
                  <select
                    class="h-9 border border-input bg-card px-2 text-xs"
                    aria-label={m.domains_encryption_of_host({ host: h.host })}
                    value={String(encryption?.host === h.host ? encryption.httpsOnly : h.httpsOnly)}
                    onchange={(e) => {
                      const httpsOnly = e.currentTarget.value === 'true'
                      encryption = httpsOnly === h.httpsOnly ? null : { host: h.host, httpsOnly }
                    }}
                  >
                    <option value="true">{m.domains_https_only()}</option>
                    <option value="false">{m.domains_http_allowed()}</option>
                  </select>
                {:else}
                  {m.domains_https_only()}
                {/if}
              </td>
              <td class="px-4 py-3">
                <div class="flex flex-wrap justify-end gap-2">
                  {#if certWaiting(h)}
                    <form method="POST" action="?/retryCertificate" use:enhance>
                      <input type="hidden" name="host" value={h.host} />
                      <Button type="submit" size="sm" variant="outline"
                        >{m.domains_retry_certificate()}</Button
                      >
                    </form>
                  {/if}
                  {#if removable(h)}
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onclick={() => (removing = h.host)}>{m.coworkers_remove()}</Button
                    >
                  {/if}
                </div>
              </td>
            </tr>
            {#if pending?.host === h.host}
              {@const to = pending.to}
              <tr data-testid="shows-confirm">
                <td colspan="8" class="bg-muted/30 px-4 py-3">
                  <form
                    method="POST"
                    action="?/setTarget"
                    use:enhance={closing}
                    class="flex flex-wrap items-center gap-3"
                  >
                    <input type="hidden" name="host" value={h.host} />
                    <input type="hidden" name="shows" value={encodeShows(to)} />
                    <p class="text-sm">
                      {m.domains_shows_confirm({
                        host: h.host,
                        now: showsLabel(h.shows).toLowerCase(),
                        to: showsLabel(to).toLowerCase(),
                      })}
                    </p>
                    <Button type="submit" size="sm">{m.one_door_change()}</Button>
                    <Button type="button" size="sm" variant="ghost" onclick={() => (pending = null)}
                      >{m.graph_cancel()}</Button
                    >
                  </form>
                </td>
              </tr>
            {/if}
            {#if encryption?.host === h.host}
              <tr data-testid="encryption-confirm">
                <td colspan="8" class="bg-muted/30 px-4 py-3">
                  <form
                    method="POST"
                    action="?/setHttpsOnly"
                    use:enhance={closing}
                    class="flex flex-wrap items-center gap-3"
                  >
                    <input type="hidden" name="host" value={h.host} />
                    <input type="hidden" name="httpsOnly" value={String(encryption.httpsOnly)} />
                    <p class="text-sm">
                      {encryption.httpsOnly
                        ? m.domains_https_only_confirm({ host: h.host })
                        : m.domains_http_allowed_confirm({ host: h.host })}
                    </p>
                    <Button type="submit" size="sm">{m.one_door_change()}</Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onclick={() => (encryption = null)}>{m.graph_cancel()}</Button
                    >
                  </form>
                </td>
              </tr>
            {/if}
            {#if removing === h.host}
              <tr data-testid="remove-confirm">
                <td colspan="8" class="bg-muted/30 px-4 py-3">
                  <form
                    method="POST"
                    action="?/remove"
                    use:enhance={closing}
                    class="flex flex-wrap items-center gap-3"
                  >
                    <input type="hidden" name="host" value={h.host} />
                    <p class="text-sm">
                      {m.domains_remove_confirm({
                        host: h.host,
                        now: showsLabel(h.shows).toLowerCase(),
                      })}
                    </p>
                    <Button type="submit" size="sm" variant="destructive"
                      >{m.coworkers_remove()}</Button
                    >
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onclick={() => (removing = null)}>{m.domains_keep_it()}</Button
                    >
                  </form>
                </td>
              </tr>
            {/if}
          {/each}
        </tbody>
      </table>
    </div>
  {/if}

  {#if toAdd.length > 0}
    <div class="border-t border-border px-4 py-3" data-testid="records-to-add">
      <h4 class="text-xs font-semibold">{m.domains_records_to_add()}</h4>
      <p class="mt-0.5 text-xs text-muted-foreground">
        {m.domains_records_to_add_hint({ domain: domain.name })}
      </p>
      <ul class="mt-3 space-y-3">
        {#each toAdd as r (`${r.type} ${r.name} ${r.value}`)}
          <li class="text-xs" data-testid="record-to-add">
            <div class="flex flex-wrap items-start gap-x-4 gap-y-1">
              <span class="w-12 font-mono">{r.type}</span>
              <span class="flex min-w-0 items-start gap-1">
                <code class="font-mono break-all">{r.name}</code>
                <CopyButton value={r.name} label={m.domains_copy_record_name({ type: r.type })} />
              </span>
              <span class="flex min-w-0 items-start gap-1">
                <code class="font-mono break-all" data-testid="record-value"
                  >{r.priority !== undefined ? `${r.priority} ` : ''}{r.value}</code
                >
                <CopyButton value={r.value} label={m.domains_copy_record_value({ type: r.type })} />
              </span>
            </div>
            <p class="mt-1 text-muted-foreground">
              {PURPOSE[r.purpose]?.() ?? r.purpose}
              {#if r.status === 'wrong'}
                <span data-testid="record-observed"
                  >{m.domains_dns_shows_now({ observed: r.observed.join(', ') })}</span
                >
              {/if}
            </p>
          </li>
        {/each}
      </ul>
    </div>
  {/if}

  {#if managed}
    <form
      method="POST"
      action="?/addHost"
      use:enhance
      class="flex flex-wrap items-end gap-2 border-t border-border px-4 py-3"
      data-testid="add-host"
    >
      <input type="hidden" name="domain" value={domain.name} />
      <label class="text-xs text-muted-foreground">
        {m.domains_add_hostname()}
        <span class="mt-1 flex items-center gap-1">
          <input
            name="label"
            class="h-9 w-32 border border-input bg-card px-2 text-sm text-foreground"
            placeholder="www"
            autocomplete="off"
            spellcheck="false"
            aria-label={m.domains_new_hostname_label({ domain: domain.name })}
          />
          <span class="text-sm text-foreground">.{domain.name}</span>
        </span>
      </label>
      <label class="text-xs text-muted-foreground">
        {m.domains_col_shows()}
        <select
          name="shows"
          class="mt-1 block h-9 border border-input bg-card px-2 text-xs text-foreground"
          aria-label={m.domains_new_hostname_shows({ domain: domain.name })}
        >
          {#each choices.filter((c) => c.kind !== 'nothing') as c (encodeShows(c))}
            <option value={encodeShows(c)}>{showsLabel(c)}</option>
          {/each}
        </select>
      </label>
      <Button type="submit" size="sm" variant="outline">{m.domains_add()}</Button>
    </form>
  {/if}
</section>

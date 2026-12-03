<script lang="ts">
  import type {
    HostingData,
    HostingDomainSummary,
  } from '../routes/m/website/settings/settings-data.server'
  import { resolve } from '$app/paths'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import SectionHeader from '$lib/components/page/section-header.svelte'
  import * as Alert from '$lib/components/ui/alert'
  import * as Card from '$lib/components/ui/card'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'

  let { data }: { data: HostingData } = $props()

  /**
   * Shared settings surface for the canonical settings route and legacy hosting link.
   * Domains are a global setting: a summary here, everything else in Settings › Domains.
   */

  const shortRev = (rev: string | null) =>
    rev ? rev.slice(0, 7) : m.website_settings_rev_not_applied()
  /** "4 addresses point at this server: the console, the company website, 1 app and calls." */
  function summary(d: HostingDomainSummary): string {
    if (d.total === 0) return m.website_settings_domains_none()
    const parts = ([
      d.console ? m.website_settings_domains_part_console() : null,
      d.site ? m.website_settings_domains_part_site() : null,
      d.apps
        ? d.apps === 1
          ? m.website_apps_count_one({ count: d.apps })
          : m.website_apps_count_other({ count: d.apps })
        : null,
      d.calls ? m.website_settings_domains_part_calls() : null,
    ] as (string | null)[]).filter((p): p is string => p !== null)
    const list: string =
      parts.length > 1
        ? m.website_settings_list_and({
            rest: parts.slice(0, -1).join(', '),
            last: parts.at(-1) ?? '',
          })
        : (parts[0] ?? '')
    return d.total === 1
      ? m.website_settings_domains_summary_one({ count: d.total, list })
      : m.website_settings_domains_summary_other({ count: d.total, list })
  }
</script>

<svelte:head
  ><title>{docTitle(m.wish_area_settings(), m.wish_area_website())}</title></svelte:head
>

<div class="max-w-3xl">
  <SectionHeader
    title={m.wish_area_settings()}
    description={m.website_settings_description()}
  />

  {#if !data.managed}
    <Alert.Root class="mt-6" data-testid="hosting-unmanaged">
      <Alert.Title>{m.website_settings_unmanaged_title()}</Alert.Title>
      <Alert.Description>
        {m.website_settings_unmanaged_body()}
        <details class="mt-3">
          <summary class="cursor-pointer">{m.website_settings_connection_details()}</summary>
          <p class="mt-2 break-words font-mono text-xs">{data.reason}</p>
        </details>
      </Alert.Description>
    </Alert.Root>
    <Card.Root class="mt-6" id="domains">
      <Card.Header>
        <Card.Title>{m.website_domains()}</Card.Title>
        <Card.Description>{m.website_settings_domains_unmanaged_description()}</Card.Description>
      </Card.Header>
      <Card.Content class="text-sm text-muted-foreground">
        {m.website_settings_domains_unmanaged_before()}
        <a class="underline" href={resolve('/settings/domains')}
          >{m.website_settings_domains_link()}</a
        >{m.website_settings_domains_unmanaged_after()}
      </Card.Content>
    </Card.Root>
  {:else}
    <div class="mt-6 space-y-6">
      {#if data.server.lastReconcileError}
        <ErrorNotice
          class="rounded-lg border border-destructive/40 px-4 py-3"
          testid="hosting-reconcile-error"
          title={m.website_settings_reconcile_error_title()}
          error={data.server.lastReconcileError}
          attempted="ee applying the server's latest desired state (reconcile), shown in Website → Settings; `ee status` and the ee journal on the server have the full error"
        />
      {/if}

      <Card.Root data-testid="hosting-server">
        <Card.Header>
          <Card.Title>{m.website_settings_server_title()}</Card.Title>
          <Card.Description>{m.website_settings_server_description()}</Card.Description>
        </Card.Header>
        <Card.Content>
          <dl class="text-sm">
            <div class="flex items-baseline justify-between gap-4 py-1.5">
              <dt class="text-muted-foreground">{m.website_settings_console()}</dt>
              <dd>
                <a
                  class="underline underline-offset-2"
                  href={data.server.consoleUrl}
                  target="_blank"
                  rel="external noopener noreferrer">{data.server.consoleHost}</a
                >
              </dd>
            </div>
            <div class="flex items-baseline justify-between gap-4 py-1.5">
              <dt class="text-muted-foreground">{m.website_settings_site()}</dt>
              <dd>
                {#if data.server.siteHost}
                  <a
                    class="underline underline-offset-2"
                    href="https://{data.server.siteHost}"
                    target="_blank"
                    rel="external noopener noreferrer">{data.server.siteHost}</a
                  >
                {:else}
                  <span class="text-muted-foreground">{m.website_settings_no_domain_yet()}</span>
                {/if}
              </dd>
            </div>
            <div class="flex items-baseline justify-between gap-4 py-1.5">
              <dt class="text-muted-foreground">{m.website_settings_revision()}</dt>
              <dd class="tabular-nums">
                {m.website_settings_revision_value({
                  applied: shortRev(data.server.appliedRev),
                  desired: shortRev(data.server.desiredRev),
                })}
              </dd>
            </div>
          </dl>
        </Card.Content>
      </Card.Root>

      <Card.Root id="domains" data-testid="hosting-domains">
        <Card.Header>
          <Card.Title>{m.website_domains()}</Card.Title>
          <Card.Description>{summary(data.domains)}</Card.Description>
        </Card.Header>
        <Card.Content class="text-sm text-muted-foreground">
          {m.website_settings_domains_managed_before()}
          <a class="underline underline-offset-2" href={resolve('/settings/domains')}
            >{m.website_settings_domains_link()}</a
          >{m.website_settings_domains_managed_after()}
        </Card.Content>
      </Card.Root>
    </div>
  {/if}

  <Card.Root class="mt-6" id="https">
    <Card.Header>
      <Card.Title>{m.website_settings_https_title()}</Card.Title>
      <Card.Description>{m.website_settings_https_description()}</Card.Description>
    </Card.Header>
    <Card.Content class="space-y-3 text-sm text-muted-foreground">
      <p>
        {m.website_settings_https_public()}
      </p>
      <p>
        {m.website_settings_https_local()}
      </p>
      <p>
        {m.website_settings_https_certs_before()}
        <a class="underline underline-offset-2" href={resolve('/settings/domains')}
          >{m.website_settings_domains_link()}</a
        >{m.website_settings_https_certs_after()}
      </p>
    </Card.Content>
  </Card.Root>
</div>

<script lang="ts">
  import type { load, actions } from './+page.server'
  import { enhance } from '$app/forms'
  import { invalidateAll } from '$app/navigation'
  import DomainBuy from '$lib/components/domains/domain-buy.svelte'
  import DomainConnect from '$lib/components/domains/domain-connect.svelte'
  import DomainProgress from '$lib/components/domains/domain-progress.svelte'
  import DomainSection from '$lib/components/domains/domain-section.svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import { EMPTY_REGISTRANT } from '$lib/domains/registrant-defaults'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import type { PageProps } from '$lib/module-kit/types'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'

  /**
   * Settings › Domains — the one place (plan/domains-one-claim.md): every
   * domain the company has, each hostname under it with what it shows, its
   * email, DNS, claim and certificate, and the records still to add. Domains
   * are a global setting edited only here; the company website, apps and
   * Email show their address and link here. "Buy a domain" (managed boxes)
   * and "Connect one you have" stay as they were.
   */
  let { data, form }: PageProps<typeof load, typeof actions> = $props()

  let panel = $state<'buy' | 'connect' | null>(null)
  /** A purchase just made here: its progress shows until it is ready. */
  let buying = $state<string | null>(null)

  const list = $derived(data.list)
  const hosted = $derived(data.list?.hosted ?? null)

  const MAIL_STATE = {
    unused: 'Not used yet',
    verifying: 'Being verified (usually a few minutes)',
    ready: 'Sending · Receiving',
  } as const
  const SITE_STATE = {
    live: 'Live: shows the company website',
    waiting: 'Coming online',
    own_domain: 'Your own domain shows the website',
  } as const
  const answer = $derived.by(() => {
    if (!form || typeof form !== 'object' || !('action' in form)) return null
    const failed = shownErrorOf(form)
    if (failed) return { kind: 'error' as const, ...failed }
    const f = form as { message?: string; reconcileError?: string | null }
    if (f.reconcileError)
      return {
        kind: 'error' as const,
        error: m.domains_reconcile_failed({
          message: f.message ?? m.coworkers_saved(),
          error: f.reconcileError,
        }),
        agent: null,
      }
    return { kind: 'ok' as const, text: f.message ?? m.domains_done() }
  })

  function onBought(detail: { name: string }): void {
    panel = null
    buying = detail.name
    void invalidateAll()
  }

  function onSettled(): void {
    buying = null
    void invalidateAll()
  }
</script>

<svelte:head>
  <title>{docTitle(m.domains_title(), m.wish_area_settings())}</title>
</svelte:head>

<h2 class="text-base font-semibold tracking-tight">{m.domains_title()}</h2>
<p class="mt-1 text-sm text-foreground/60">
  {m.domains_intro()}
</p>

{#if data.listError}
  <ErrorNotice class="mt-4" error={data.listError.error} agent={data.listError.agent} />
{/if}
{#each list?.errors ?? [] as e (e.source)}
  <ErrorNotice class="mt-4" error={e.error} agent={e.agent} testid={`domains-error-${e.source}`} />
{/each}
{#if list && !list.managed && list.reason}
  <p class="mt-4 text-xs text-muted-foreground" data-testid="domains-unmanaged">
    {m.domains_unmanaged({ reason: list.reason })}
  </p>
{/if}

{#if answer}
  <div class="mt-4" role="status" data-testid="domains-answer">
    {#if answer.kind === 'ok'}
      <p class="text-sm">{answer.text}</p>
    {:else}
      <ErrorNotice error={answer.error} agent={answer.agent} />
    {/if}
  </div>
{/if}

{#if hosted}
  <section
    class="mt-8 rounded-lg border border-border px-4 py-3"
    data-testid="domains-free-address"
    aria-label="Free address"
  >
    <h3 class="text-sm font-semibold">Free address</h3>
    <p class="mt-0.5 text-xs text-muted-foreground">
      Hosted by eigenEnterprise, free until you bring your own domain. Flows (marketing mail) need
      your own domain.
    </p>
    <dl class="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
      <dt class="text-muted-foreground">Email</dt>
      <dd data-testid="free-address-mail">
        <span class="font-medium">{hosted.mailDomain}</span>
        <span class="text-muted-foreground"> · {MAIL_STATE[hosted.mail]}</span>
      </dd>
      <dt class="text-muted-foreground">Website</dt>
      <dd data-testid="free-address-site">
        <span class="font-medium">{hosted.siteHost}</span>
        <span class="text-muted-foreground"> · {SITE_STATE[hosted.site]}</span>
      </dd>
    </dl>
    {#if hosted.mail === 'unused'}
      <form class="mt-3" method="POST" action="?/useHosted" use:enhance>
        <Button type="submit" size="sm">Use it for email</Button>
      </form>
    {/if}
  </section>
{/if}

<div data-testid="settings-domains">
  {#if list && list.domains.length === 0}
    <p class="mt-8 rounded-lg border border-border px-4 py-6 text-sm text-muted-foreground">
      {m.domains_none()}
    </p>
  {/if}
  {#each list?.domains ?? [] as d (d.name)}
    <DomainSection
      domain={d}
      managed={list?.managed ?? false}
      apps={list?.apps ?? []}
      mailNote={data.mailNotes[d.name] ?? null}
    />
  {/each}
</div>

{#if buying}
  <div class="mt-6 rounded-lg border border-border p-4">
    <DomainProgress name={buying} onactive={onSettled} onfailed={onSettled} />
  </div>
{/if}

<div class="mt-6 flex flex-wrap gap-3">
  {#if data.canBuy}
    <Button
      variant={panel === 'buy' ? 'default' : 'outline'}
      onclick={() => (panel = panel === 'buy' ? null : 'buy')}
      data-testid="domains-buy">{m.domains_buy_domain()}</Button
    >
  {/if}
  <Button
    variant={panel === 'connect' ? 'default' : 'outline'}
    onclick={() => (panel = panel === 'connect' ? null : 'connect')}
    data-testid="domains-connect">{m.domains_connect_one()}</Button
  >
</div>
{#if !data.canBuy}
  <p class="mt-2 text-xs text-muted-foreground">
    {m.domains_buy_hosted_only()}
  </p>
{/if}

{#if panel === 'buy'}
  <div class="mt-6 rounded-lg border border-border p-4">
    <DomainBuy registrant={data.registrant ?? EMPTY_REGISTRANT} onbought={onBought} />
  </div>
{:else if panel === 'connect'}
  <div class="mt-6 rounded-lg border border-border p-4">
    <p class="mb-3 text-xs text-muted-foreground" data-testid="domains-connect-note">
      {m.domains_connect_note()}
    </p>
    <DomainConnect onconnected={() => void invalidateAll()} />
  </div>
{/if}

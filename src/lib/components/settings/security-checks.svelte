<script lang="ts">
   
  import { enhance } from '$app/forms'
  import type { Pathname } from '$app/types'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import SectionHeader from '$lib/components/page/section-header.svelte'
  import SettingsHeader from '$lib/components/settings/settings-header.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Label } from '$lib/components/ui/label'
  import { Textarea } from '$lib/components/ui/textarea'
  import type { AgentReport } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'
  import type { SecurityCheckView, SecurityEvent, SecurityStatus, SecurityView } from '$lib/security/types'
  import { appHref } from '$lib/shell/href'

  /**
   * Settings → Security: open findings first (critical on top), then what could not be checked,
   * what is public, what an admin accepted; everything in order is collapsed. Counts, no score.
   */
  let {
    security,
    canOpenPage,
    error = null,
  }: {
    security: SecurityView
    /** Whether this person may open the page that fixes a finding (Backups is the owner's alone). */
    canOpenPage: (href: string) => boolean
    error?: { error: string; agent?: AgentReport | null; checkId: string | null } | null
  } = $props()

  const isOpen = (c: SecurityCheckView) => (c.status === 'critical' || c.status === 'attention') && !c.accepted
  const open = $derived(security.checks.filter(isOpen))
  const unknown = $derived(security.checks.filter((c) => c.status === 'unknown'))
  const accepted = $derived(security.checks.filter((c) => c.accepted))
  const listed = $derived(security.checks.filter((c) => c.status === 'ok' && c.listing))
  const fine = $derived(security.checks.filter((c) => c.status === 'ok' && !c.listing))

  let busy = $state(false)
  let accepting = $state<string | null>(null)

  const DOT: Record<SecurityStatus, string> = {
    critical: 'bg-destructive',
    attention: 'bg-coral',
    unknown: 'border border-muted-foreground',
    ok: 'bg-success',
  }
  const STATUS: Record<SecurityStatus, () => string> = {
    critical: m.security_status_critical,
    attention: m.security_status_attention,
    unknown: m.security_status_unknown,
    ok: m.security_status_ok,
  }
  const EVENT: Record<SecurityEvent, () => string> = {
    appeared: m.security_event_appeared,
    worse: m.security_event_worse,
    changed: m.security_event_changed,
    resolved: m.security_event_resolved,
    accepted: m.security_event_accepted,
    accept_undone: m.security_event_accept_undone,
  }
  const counts = $derived([
    { id: 'critical', label: STATUS.critical(), n: security.counts.critical, dot: DOT.critical },
    { id: 'attention', label: STATUS.attention(), n: security.counts.attention, dot: DOT.attention },
    { id: 'unknown', label: STATUS.unknown(), n: security.counts.unknown, dot: DOT.unknown },
    { id: 'accepted', label: m.security_count_accepted(), n: security.counts.accepted, dot: 'bg-muted-foreground/40' },
    { id: 'ok', label: STATUS.ok(), n: security.counts.ok, dot: DOT.ok },
  ])
  const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
</script>

{#snippet mark(status: SecurityStatus)}
  <span class="inline-flex shrink-0 items-center gap-2 text-sm text-muted-foreground">
    <span class="size-2 rounded-full {DOT[status]}" aria-hidden="true"></span>{STATUS[status]()}
  </span>
{/snippet}

{#snippet items(c: SecurityCheckView)}
  {#if c.items.length > 0}
    <ul class="flex flex-col gap-1 text-sm" data-testid="security-items">
      {#each c.items as item, i (i)}
        <li class="min-w-0 break-words">
          {item.label}{#if item.detail}<span class="text-muted-foreground">{` · ${item.detail}`}</span>{/if}
        </li>
      {/each}
    </ul>
  {/if}
{/snippet}

{#snippet pageLink(c: SecurityCheckView)}
  {#if canOpenPage(c.href)}
    <Button href={appHref(c.href as Pathname)} variant="outline" size="sm" data-testid="security-open-page">{m.security_open_page()}</Button>
  {:else}
    <span class="text-sm text-muted-foreground" data-testid="security-owner-page">{m.security_owner_page()}</span>
  {/if}
{/snippet}

{#snippet card(c: SecurityCheckView)}
  <li class="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-card p-4 text-card-foreground" data-testid="security-check-{c.id}" data-status={c.status}>
    <div class="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-1">
      <h3 class="min-w-0 text-sm font-medium">{c.title}</h3>
      {@render mark(c.status)}
    </div>
    <p class="text-sm">{c.found}</p>
    {@render items(c)}
    <dl class="flex flex-col gap-2 text-sm">
      <div>
        <dt class="text-muted-foreground">{m.security_why_label()}</dt>
        <dd>{c.why}</dd>
      </div>
      {#if c.status !== 'unknown'}
        <div>
          <dt class="text-muted-foreground">{m.security_fix_label()}</dt>
          <dd>{c.fix}</dd>
        </div>
      {/if}
    </dl>
    {#if c.accepted}
      <div class="rounded-md bg-muted px-3 py-2 text-sm" data-testid="security-accepted-note">
        <p class="break-words whitespace-pre-line">{c.accepted.note}</p>
        <p class="text-muted-foreground">
          {c.accepted.by ? m.security_accepted_by({ name: c.accepted.by, when: when(c.accepted.at) }) : m.security_accepted_at({ when: when(c.accepted.at) })}
        </p>
      </div>
    {:else if c.since && c.status !== 'unknown'}
      <p class="text-xs text-muted-foreground">{m.security_since({ when: when(c.since) })}</p>
    {/if}
    {#if error?.checkId === c.id}
      <ErrorNotice error={error.error} agent={error.agent} attempted="Settings → Security" testid="security-check-error" />
    {/if}
    {#if accepting === c.id && isOpen(c)}
      <form
        method="post"
        action="?/accept"
        class="flex flex-col gap-2"
        data-testid="security-accept-form"
        use:enhance={() =>
          async ({ result, update }) => {
            await update({ reset: false })
            if (result.type === 'success') accepting = null
          }}
      >
        <input type="hidden" name="check_id" value={c.id} />
        <Label for="security-note-{c.id}">{m.security_accept_note()}</Label>
        <Textarea id="security-note-{c.id}" name="note" required maxlength={500} />
        <div class="flex flex-wrap gap-2">
          <Button type="submit" size="sm">{m.security_accept_save()}</Button>
          <Button type="button" variant="ghost" size="sm" onclick={() => (accepting = null)}>{m.security_accept_cancel()}</Button>
        </div>
      </form>
    {:else}
      <div class="flex flex-wrap items-center gap-2">
        {@render pageLink(c)}
        {#if c.accepted}
          <form method="post" action="?/undoAccept" use:enhance>
            <input type="hidden" name="check_id" value={c.id} />
            <Button type="submit" variant="ghost" size="sm" data-testid="security-undo">{m.security_accept_undo()}</Button>
          </form>
        {:else if isOpen(c)}
          <Button type="button" variant="ghost" size="sm" onclick={() => (accepting = c.id)} data-testid="security-accept">{m.security_accept()}</Button>
        {/if}
      </div>
    {/if}
  </li>
{/snippet}

{#snippet cards(list: SecurityCheckView[])}
  <ul class="mt-3 flex flex-col gap-2">
    {#each list as c (c.id)}{@render card(c)}{/each}
  </ul>
{/snippet}

<div class="min-w-0">
  <SettingsHeader title={m.security_title()} description={m.security_intro()}>
    {#snippet actions()}
      <form
        method="post"
        action="?/check"
        use:enhance={() => {
          busy = true
          return async ({ update }) => {
            await update({ reset: false })
            busy = false
          }
        }}
      >
        <Button type="submit" size="sm" disabled={busy || security.running} data-testid="security-check-now">
          {busy || security.running ? m.security_checking() : m.security_check_now()}
        </Button>
      </form>
    {/snippet}
  </SettingsHeader>

  <p class="mt-4 text-sm text-muted-foreground" data-testid="security-last-checked">
    {security.lastCheckedAt ? m.security_last_checked({ when: when(security.lastCheckedAt) }) : m.security_never_checked()}
  </p>
  {#if error && error.checkId === null}
    <ErrorNotice class="mt-3" error={error.error} agent={error.agent} attempted="Settings → Security" testid="security-error" />
  {/if}

  {#if security.lastCheckedAt}
    <ul class="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-sm" data-testid="security-counts">
      {#each counts as c (c.id)}
        <li class="inline-flex items-center gap-2" data-testid="security-count-{c.id}">
          <span class="size-2 rounded-full {c.dot}" aria-hidden="true"></span>
          <span class="font-mono">{c.n}</span>
          <span class="text-muted-foreground">{c.label}</span>
        </li>
      {/each}
    </ul>

    <section data-testid="security-open">
      <SectionHeader title={m.security_section_open()} />
      {#if open.length === 0}
        <p class="mt-3 text-sm text-muted-foreground" data-testid="security-nothing-open">{m.security_nothing_open()}</p>
      {:else}
        {@render cards(open)}
      {/if}
    </section>
    {#if unknown.length > 0}
      <section data-testid="security-unknown">
        <SectionHeader title={m.security_section_unknown()} />
        {@render cards(unknown)}
      </section>
    {/if}
    {#if listed.length > 0}
      <section data-testid="security-public">
        <SectionHeader title={m.security_section_public()} description={m.security_section_public_hint()} />
        <ul class="mt-3 flex flex-col gap-2">
          {#each listed as c (c.id)}
            <li class="flex min-w-0 flex-col items-start gap-2 rounded-lg border border-border bg-card p-4 text-card-foreground" data-testid="security-check-{c.id}">
              <h3 class="text-sm font-medium">{c.title}</h3>
              <p class="text-sm">{c.found}</p>
              {@render items(c)}
              {#if c.items.length > 0}
                <p class="text-sm text-muted-foreground">{c.why} {c.fix}</p>
                {@render pageLink(c)}
              {/if}
            </li>
          {/each}
        </ul>
      </section>
    {/if}
    {#if accepted.length > 0}
      <section data-testid="security-accepted">
        <SectionHeader title={m.security_section_accepted()} />
        {@render cards(accepted)}
      </section>
    {/if}

    {#if fine.length > 0}
      <details class="mt-8 rounded-lg border border-border p-4" data-testid="security-fine">
        <summary class="cursor-pointer text-sm font-medium">{m.security_section_ok({ count: fine.length })}</summary>
        <ul class="mt-3 flex flex-col gap-3 text-sm">
          {#each fine as c (c.id)}
            <li class="flex min-w-0 items-start gap-3" data-testid="security-check-{c.id}">
              <span class="mt-1.5 size-2 shrink-0 rounded-full {DOT.ok}" aria-hidden="true"></span>
              <span class="min-w-0"><span class="font-medium">{c.title}</span><br /><span class="text-muted-foreground">{c.found}</span></span>
            </li>
          {/each}
        </ul>
      </details>
    {/if}
    <details class="mt-2 rounded-lg border border-border p-4" data-testid="security-history">
      <summary class="cursor-pointer text-sm font-medium">{m.security_section_history()}</summary>
      {#if security.history.length === 0}
        <p class="mt-3 text-sm text-muted-foreground">{m.security_history_empty()}</p>
      {:else}
        <ul class="mt-3 flex flex-col gap-3 text-sm">
          {#each security.history as h (h.id)}
            <li class="min-w-0">
              <span class="font-medium">{h.title}</span>: {EVENT[h.event]()}
              <span class="text-muted-foreground">· {when(h.at)}{h.by ? ` · ${h.by}` : ''}</span>
              {#if h.note}<p class="break-words text-muted-foreground">{h.note}</p>{/if}
            </li>
          {/each}
        </ul>
      {/if}
    </details>
  {/if}
</div>

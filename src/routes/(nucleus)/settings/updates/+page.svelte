<script lang="ts">
  import { Heading, Text } from '$lib/components/ui/typography'
  import SettingsHeader from '$lib/components/settings/settings-header.svelte'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import type { PageProps } from './$types'
  import { onMount, untrack } from 'svelte'
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import type { UpgradeJob, UpgradeStep } from '$lib/server/ee/client'
  import { docTitle } from '$lib/shell/title'
  import { m } from '$lib/paraglide/messages.js'
  import { installsByItself, planIsDue, planIsStale } from '$lib/updates/install-time'

  let { data, form }: PageProps = $props()

  const info = $derived(data.updates)

  /** eigenenterprise-0.5.16-14424746613a-linux-arm64.tar.gz → { version, build } */
  const parts = (name: string) => {
    const m = /^eigenenterprise-(\d+\.\d+\.\d+)-([0-9a-f]{12})/.exec(name)
    return m ? { version: m[1]!, build: m[2]! } : { version: name, build: '' }
  }

  // The update as last heard from ee — seeded from the load, then from polling.
  let job = $state<UpgradeJob | null>(untrack(() => (data.updates.onBox ? data.updates.job : null)))
  /** live: ee answers; offline: ee or the app is restarting (reconnecting); signed-out: back, but this sign-in is not. */
  let conn = $state<'live' | 'offline' | 'signed-out'>('live')
  let busy = $state(false)
  /** This page watched the update run (a success seen on load is just a line, not the whole panel). */
  let watched = $state(untrack(() => job?.status === 'running'))
  const error = $derived(shownErrorOf(form))

  const latest = $derived(info.onBox && info.latest?.ok ? info.latest.release : null)
  const offered = $derived(
    latest !== null &&
      (latest.state === 'newer' || latest.state === 'rebuild') &&
      job?.status !== 'running' &&
      !(job?.status === 'succeeded' && job.release === latest.name),
  )

  /** The time the planned update is told against; it moves on while the page is open. */
  let now = $state(new Date())
  /** Only the browser knows the reader's time zone: the clock time keeps its place until it is there. */
  let inBrowser = $state(false)
  /** The hosting's planned update, on the bell's terms: ahead of what runs (the load), not long past. */
  const plan = $derived(
    info.onBox && info.plan && !planIsStale(info.plan.installsAt, now) ? info.plan : null,
  )

  const STEPS: Array<{ label: string; steps: UpgradeStep[] }> = [
    { label: m.settings_updates_step_check(), steps: ['handover', 'verifying'] },
    {
      label: m.settings_updates_step_safety(),
      steps: ['safety-copy', 'backup'],
    },
    {
      label: m.settings_updates_step_install(),
      steps: ['installing'],
    },
    {
      label: m.settings_updates_step_watch(),
      steps: ['watching', 'rolling-back'],
    },
  ]
  const current = $derived(
    job === null
      ? -1
      : job.step === 'done'
        ? STEPS.length
        : STEPS.findIndex((s) => s.steps.includes(job!.step)),
  )

  let polling = false
  let stopped = false
  async function poll() {
    if (polling) return
    polling = true
    try {
      while (!stopped) {
        await new Promise((r) => setTimeout(r, 2000))
        let res: Response
        try {
          res = await fetch(resolve('/(nucleus)/settings/updates/job'), {
            redirect: 'manual',
            headers: { accept: 'application/json' },
          })
        } catch {
          conn = 'offline'
          continue
        }
        if (res.type === 'opaqueredirect' || res.status === 401 || res.status === 403) {
          conn = 'signed-out'
          break
        }
        // ee or the app is restarting: Caddy's 502, our 503 — keep trying.
        if (!res.ok || !(res.headers.get('content-type') ?? '').includes('application/json')) {
          conn = 'offline'
          continue
        }
        const body = (await res.json()) as { job: UpgradeJob | null }
        conn = 'live'
        job = body.job
        if (!job || job.status !== 'running') break
      }
    } finally {
      polling = false
    }
  }

  onMount(() => {
    inBrowser = true
    now = new Date()
    const clock = setInterval(() => (now = new Date()), 30_000)
    if (job?.status === 'running') void poll()
    return () => {
      clearInterval(clock)
      stopped = true
    }
  })

</script>

<svelte:head>
  <title>{docTitle(m.settings_section_updates(), m.settings_title())}</title>
</svelte:head>

<SettingsHeader title={m.settings_section_updates()} />

{#if !info.onBox}
  <p
    class="mt-6 rounded-lg border border-border px-4 py-3 text-sm text-foreground/60"
    data-testid="updates-unmanaged"
  >
    {m.settings_updates_unmanaged()}
  </p>
{:else}
  <p class="mt-4 text-sm" data-testid="updates-installed">
    {#if info.installed}
      {@const p = parts(info.installed.tarball)}
      {m.settings_updates_runs()} <strong>{m.settings_updates_product_version({ version: p.version })}</strong>
      {#if p.build}<span class="text-xs text-foreground/60">{m.settings_updates_build({ build: p.build })}</span>{/if}.
    {:else}
      {m.settings_updates_none_installed()}
    {/if}
  </p>

  {#if job && job.status === 'succeeded' && !watched}
    <p class="mt-2 text-xs text-foreground/60" data-testid="updates-last">
      {job.endedAt
        ? m.settings_updates_last_at({
            version: parts(job.installedAfter ?? job.release).version,
            when: new Date(job.endedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }),
          })
        : m.settings_updates_last({ version: parts(job.installedAfter ?? job.release).version })}
    </p>
  {:else if job}
    <section
      class="mt-6 space-y-4"
      data-testid="updates-progress"
      data-status={job.status}
      data-step={job.step}
    >
      {#if job.status === 'running'}
        <p class="text-sm">
          {m.settings_updates_updating_to()} <strong>{m.settings_updates_product_version({ version: parts(job.release).version })}</strong>{m.settings_updates_updating_note()}
        </p>
      {:else if job.status === 'succeeded'}
        <div class="rounded-lg border border-eigen-green/60 px-4 py-3" data-testid="updates-done">
          <p class="text-sm font-medium">
            {m.settings_updates_done({ version: parts(job.installedAfter ?? job.release).version })}
          </p>
          <p class="mt-1 text-xs text-foreground/70">
            {job.safetyCopy
              ? m.settings_updates_kept_with_copy({ copy: job.safetyCopy })
              : m.settings_updates_kept()}
          </p>
          <Button
            variant="outline"
            href={resolve('/(nucleus)/settings/updates')}
            data-sveltekit-reload
            class="mt-3">{m.settings_updates_reload()}</Button
          >
        </div>
      {:else}
        <ErrorNotice
          class="rounded-lg border border-red-700/60 dark:border-destructive/35 px-4 py-3"
          testid="updates-failed"
          title={m.settings_updates_failed_title({ version: parts(job.release).version })}
          error={job.error ?? m.settings_updates_failed_no_reason()}
          attempted={m.settings_updates_failed_attempted({ release: job.release, id: job.id })}
        >
          {#if job.safetyCopy}
            <p class="mt-2 text-xs text-foreground/70">
              {m.settings_updates_rollback_before()}
              <code class="font-mono">{job.safetyCopy}/ROLLBACK.txt</code>{m.settings_updates_rollback_after()}
            </p>
          {:else}
            <p class="mt-2 text-xs text-foreground/70">
              {m.settings_updates_stopped_early()}
            </p>
          {/if}
        </ErrorNotice>
      {/if}

      {#if job.status === 'running' && job.step === 'watching'}
        <p
          class="rounded-lg border border-border px-4 py-3 text-xs text-foreground/70"
          data-testid="updates-watching"
        >
          {m.settings_updates_watching_note()}
        </p>
      {/if}

      {#if conn === 'offline' && job.status === 'running'}
        <p class="text-xs text-amber-700 dark:text-warning" data-testid="updates-offline">
          {m.settings_updates_offline()}
        </p>
      {:else if conn === 'signed-out'}
        <p class="text-xs text-foreground/70" data-testid="updates-signed-out">
          {m.settings_updates_signed_out_before()} <a
            href={resolve('/login')}
            data-sveltekit-reload
            class="underline">{m.settings_updates_sign_in_again()}</a
          >
          {m.settings_updates_signed_out_after()}
        </p>
      {/if}

      <ol class="space-y-1.5 text-xs" data-testid="updates-steps">
        {#each STEPS as s, i (s.label)}
          {@const st =
            i < current
              ? 'done'
              : i === current
                ? job.status === 'failed'
                  ? 'failed'
                  : 'now'
                : 'todo'}
          <li class="flex items-center gap-2" data-state={st}>
            <span
              class="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border text-xs {st ===
              'done'
                ? 'border-eigen-green bg-eigen-green text-white'
                : st === 'now'
                  ? 'border-primary text-primary'
                  : st === 'failed'
                    ? 'border-red-700 bg-red-700 text-white'
                    : 'border-border text-muted-foreground'}"
              aria-hidden="true">{st === 'done' ? '✓' : st === 'failed' ? '!' : i + 1}</span
            >
            <span class={st === 'todo' ? 'text-muted-foreground' : ''}
              >{s.label}{st === 'now' && job.status === 'running' ? '…' : ''}</span
            >
          </li>
        {/each}
      </ol>

      {#if job.log.length > 0}
        <details class="text-xs text-foreground/60">
          <summary class="cursor-pointer">{m.settings_updates_details()}</summary>
          <pre
            class="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded border border-border p-2 font-mono">{job.log.join(
              '\n',
            )}</pre>
        </details>
      {/if}
    </section>
  {/if}

  {#if plan}
    <section class="mt-6 space-y-1 rounded-lg border border-border p-4" data-testid="updates-plan">
      <Heading level={3}>{m.release_notice_title({ version: plan.version })}</Heading>
      <Text as="p">{installsByItself(plan.installsAt, now)}</Text>
      {#if !planIsDue(plan.installsAt, now)}
        <div class={inBrowser ? '' : 'invisible'}>
          <Text as="p" size="small" tone="muted" data-testid="updates-plan-when">
            {m.settings_updates_plan_when({
              when: new Date(plan.installsAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }),
            })}
          </Text>
        </div>
      {/if}
    </section>
  {/if}
  {#if info.managed}
    <p
      class="mt-6 rounded-lg border border-border px-4 py-3 text-sm text-foreground/70"
      data-testid="updates-managed"
    >
      {m.settings_updates_managed()}
    </p>
  {:else if job?.status !== 'running'}
    <section class="mt-6 space-y-3">
      {#if info.latest && !info.latest.ok}
        <ErrorNotice
          class="rounded-lg border border-red-700/60 dark:border-destructive/35 px-4 py-3 text-xs"
          testid="updates-check-error"
          error={info.latest.error}
          agent={info.latest.agent}
        />
      {:else if latest && offered}
        <div class="space-y-3 rounded-lg border border-border p-4" data-testid="updates-available">
          <Heading level={3}>
            {latest.state === 'rebuild'
              ? m.settings_updates_rebuild_available({ version: latest.version })
              : m.settings_updates_available({ version: latest.version })}
          </Heading>
          {#if latest.notes}
            <pre
              class="max-h-72 overflow-auto whitespace-pre-wrap rounded border border-border p-3 font-mono text-xs text-foreground/80"
              data-testid="updates-notes">{latest.notes}</pre>
          {:else}
            <p class="text-xs text-foreground/60" data-testid="updates-notes">
              {m.settings_updates_no_notes()}
            </p>
          {/if}
          <ul class="list-disc space-y-1 pl-5 text-xs text-foreground/70">
            <li>
              {m.settings_updates_bullet_signature()}
            </li>
            <li>
              {m.settings_updates_bullet_safety()}
            </li>
            <li>
              {m.settings_updates_bullet_online()}
            </li>
          </ul>
          <form
            method="post"
            action="?/update"
            data-testid="updates-start-form"
            data-release={latest.name}
            use:enhance={() => {
              busy = true
              return async ({ result, update }) => {
                await update({ reset: false })
                busy = false
                if (result.type === 'success' && result.data && 'job' in result.data) {
                  job = result.data.job as UpgradeJob
                  watched = true
                  void poll()
                }
              }
            }}
          >
            <input type="hidden" name="release" value={latest.name} />
            <Button type="submit" disabled={busy} data-testid="updates-start"
              >{busy ? m.settings_updates_starting() : m.settings_updates_start({ version: latest.version })}</Button
            >
          </form>
        </div>
      {:else if latest}
        <p class="text-sm" data-testid="updates-current">
          {latest.state === 'older'
            ? m.settings_updates_newer_than_release({ version: latest.version })
            : m.settings_updates_up_to_date()}
        </p>
      {/if}
      {#if error}
        <ErrorNotice
          class="text-xs"
          testid="updates-error"
          error={error.error}
          agent={error.agent}
          attempted={m.settings_updates_start_attempted()}
        />
      {/if}
      <a
        href={resolve('/(nucleus)/settings/updates')}
        data-sveltekit-reload
        class="text-xs text-foreground/60 underline hover:text-foreground">{m.settings_updates_check_again()}</a
      >
    </section>
  {/if}
{/if}

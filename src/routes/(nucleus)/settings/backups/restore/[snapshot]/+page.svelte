<script lang="ts">
  import SettingsHeader from '$lib/components/settings/settings-header.svelte'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import type { PageProps } from './$types'
  import { onMount, untrack } from 'svelte'
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import type { RestoreJob, RestoreStep } from '$lib/server/ee/client'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'

  let { data, form }: PageProps = $props()

  const info = $derived(data.restore)

  const when = (iso: string) =>
    new Date(iso).toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'short' })
  /** A snapshot id is its UTC start time: 20261103T031700Z. */
  const snapshotTime = (id: string) =>
    id.replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/, '$1-$2-$3T$4:$5:$6Z')

  // The job as last heard from ee — seeded from the load, then from polling.
  let job = $state<RestoreJob | null>(
    untrack(() => (data.restore.managed ? data.restore.job : null)),
  )
  /** live: ee answers; offline: the company is restarting (reconnecting); signed-out: back, but this sign-in is gone. */
  let conn = $state<'live' | 'offline' | 'signed-out'>('live')
  /** The owner chose to start over after a finished restore of this backup. */
  let dismissed = $state(false)

  const showProgress = $derived(
    !dismissed &&
      job !== null &&
      job.kind === 'restore' &&
      (job.status === 'running' || (info.managed && job.snapshotId === info.snapshotId)),
  )

  let confirmName = $state('')
  let recoveryCode = $state('')
  let showCode = $state(false)
  let busy = $state(false)
  const nameOk = $derived(
    info.managed && info.companyName !== null && confirmName.trim() === info.companyName.trim(),
  )
  const error = $derived(shownErrorOf(form))

  const STEPS: Array<{ label: string; steps: RestoreStep[] }> = [
    // Labels are read in the current locale each time (Paraglide getters).
    { get label() { return m.settings_restore_step_verify() }, steps: ['verifying'] },
    { get label() { return m.settings_restore_step_stop() }, steps: ['handover', 'stopping'] },
    { get label() { return m.settings_restore_step_state() }, steps: ['restoring-state'] },
    { get label() { return m.settings_restore_step_database() }, steps: ['restoring-database'] },
    { get label() { return m.settings_restore_step_files() }, steps: ['restoring-files'] },
    { get label() { return m.settings_restore_step_start() }, steps: ['starting'] },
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
          res = await fetch(resolve('/(nucleus)/settings/backups/job'), {
            redirect: 'manual',
            headers: { accept: 'application/json' },
          })
        } catch {
          conn = 'offline'
          continue
        }
        // Signed out (the restored company doesn't know this sign-in) or no longer the owner.
        if (res.type === 'opaqueredirect' || res.status === 401 || res.status === 403) {
          conn = 'signed-out'
          break
        }
        // ee or the whole company is restarting: Caddy's 502, our 503 — keep trying.
        if (!res.ok || !(res.headers.get('content-type') ?? '').includes('application/json')) {
          conn = 'offline'
          continue
        }
        const body = (await res.json()) as { job: RestoreJob | null }
        conn = 'live'
        job = body.job
        if (!job || job.status !== 'running') break
      }
    } finally {
      polling = false
    }
  }

  onMount(() => {
    if (job?.kind === 'restore' && job.status === 'running') void poll()
    return () => {
      stopped = true
    }
  })

  const input =
    'border-input bg-card h-9 w-full border px-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-ring'
  const danger =
    'h-9 bg-red-700 px-3 text-xs font-medium text-white hover:bg-red-800 disabled:cursor-not-allowed disabled:opacity-50'
  const secondary =
    'inline-flex h-9 items-center border border-border px-3 text-xs hover:border-primary disabled:cursor-not-allowed disabled:opacity-50'
</script>

<svelte:head>
  <title>{docTitle(m.settings_restore_title(), m.settings_title())}</title>
</svelte:head>

<SettingsHeader title={m.settings_restore_title()}>
  {#snippet before()}
    <a href={resolve('/(nucleus)/settings/backups')} class="text-xs text-foreground/60 hover:text-foreground"
      >{m.settings_restore_back()}</a
    >
  {/snippet}
</SettingsHeader>

{#if !info.managed}
  <p
    class="mt-8 rounded-lg border border-border px-4 py-3 text-sm text-foreground/60"
    data-testid="restore-unmanaged"
  >
    {m.settings_restore_unmanaged()}
  </p>
{:else if showProgress && job}
  <section
    class="mt-6 space-y-4"
    data-testid="restore-progress"
    data-status={job.status}
    data-step={job.step}
  >
    {#if job.status === 'running'}
      <p class="text-sm">
        {m.settings_restore_running_before()} <strong>{when(snapshotTime(job.snapshotId))}</strong
        >{m.settings_restore_running_after()}
      </p>
    {:else if job.status === 'succeeded'}
      <div class="rounded-lg border border-eigen-green/60 px-4 py-3" data-testid="restore-done">
        <p class="text-sm font-medium">{m.settings_restore_restored()}</p>
        <p class="mt-1 text-xs text-foreground/70">
          {m.settings_restore_restored_body({ when: when(snapshotTime(job.snapshotId)) })}
        </p>
        <a href={resolve('/')} data-sveltekit-reload class="{secondary} mt-3">{m.settings_restore_open_company()}</a>
      </div>
    {:else}
      <ErrorNotice
        class="rounded-lg border border-red-700/60 dark:border-destructive/35 px-4 py-3"
        testid="restore-failed"
        title={m.settings_restore_failed_title()}
        error={job.error ?? m.settings_restore_no_reason()}
        attempted={`Restoring the backup ${job.snapshotId} (ee restore job ${job.id})`}
      >
        <button type="button" class="{secondary} mt-2" onclick={() => (dismissed = true)}
          >{m.settings_restore_start_over()}</button
        >
      </ErrorNotice>
    {/if}

    {#if conn === 'offline' && job.status === 'running'}
      <p class="text-xs text-amber-700 dark:text-warning" data-testid="restore-offline">
        {m.settings_restore_offline()}
      </p>
    {:else if conn === 'signed-out'}
      <div class="rounded-lg border border-border px-4 py-3" data-testid="restore-signed-out">
        <p class="text-sm">{m.settings_restore_back_online()}</p>
        <p class="mt-1 text-xs text-foreground/70">
          {m.settings_restore_signed_out_body()}
        </p>
        <a href={resolve('/login')} data-sveltekit-reload class="{secondary} mt-3">{m.settings_restore_sign_in()}</a>
      </div>
    {/if}

    <ol class="space-y-1.5 text-xs" data-testid="restore-steps">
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

    {#if job.checked}
      <p class="text-xs text-foreground/60">
        {m.settings_restore_checked({ files: job.checked.files.length, blobs: job.checked.blobs })}
      </p>
    {/if}
    {#if job.log.length > 0}
      <details class="text-xs text-foreground/60">
        <summary class="cursor-pointer">{m.settings_restore_details()}</summary>
        <pre
          class="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded border border-border p-2 font-mono">{job.log.join(
            '\n',
          )}</pre>
      </details>
    {/if}
  </section>
{:else if !info.configured}
  <p class="mt-8 rounded-lg border border-border px-4 py-3 text-sm text-foreground/60">
    {m.settings_restore_not_configured()} <a
      href={resolve('/(nucleus)/settings/backups')}
      class="underline">{m.settings_restore_set_them_up()}</a
    >.
  </p>
{:else}
  <section class="mt-6 space-y-4" data-testid="restore-confirm">
    <div class="space-y-2 rounded-lg border-2 border-red-700/60 dark:border-destructive/35 p-4">
      <h3 class="text-sm font-semibold">
        {m.settings_restore_replaces({ when: when(info.takenAt) })}
      </h3>
      <ul class="list-disc space-y-1 pl-5 text-xs text-foreground/75">
        <li>
          <strong>{m.settings_restore_lost_strong()}</strong>{m.settings_restore_lost_rest()}
        </li>
        <li>
          {m.settings_restore_whole_before()} <strong>{m.settings_restore_whole_strong()}</strong
          >{m.settings_restore_whole_after()}
        </li>
        <li>
          {m.settings_restore_first_check()}
        </li>
        <li>
          {m.settings_restore_then_offline()}
        </li>
      </ul>
      <p class="text-xs text-foreground/60">
        {m.settings_restore_today_before()} <a
          href={resolve('/(nucleus)/settings/backups')}
          class="underline">{m.settings_restore_back_up_now()}</a
        > {m.settings_restore_today_after()}
      </p>
    </div>

    {#if job && job.kind === 'restore' && job.status !== 'running'}
      <p class="text-xs text-foreground/60" data-testid="restore-last">
        {job.status === 'succeeded'
          ? m.settings_restore_last_restored({ id: job.snapshotId })
          : m.settings_restore_last_failed({ id: job.snapshotId, error: job.error ?? '' })}
      </p>
    {/if}

    {#if info.companyName === null}
      <p class="text-xs text-red-700 dark:text-destructive">
        {m.settings_restore_no_name()} <a
          href={resolve('/(nucleus)/settings/company')}
          class="underline">{m.settings_restore_name_it()}</a
        >
        {m.settings_restore_name_first()}
      </p>
    {:else}
      <form
        method="post"
        action="?/restore"
        class="space-y-3"
        use:enhance={() => {
          busy = true
          return async ({ result, update }) => {
            await update({ reset: false })
            busy = false
            if (result.type === 'success' && result.data && 'job' in result.data) {
              job = result.data.job as RestoreJob
              recoveryCode = ''
              dismissed = false
              void poll()
            }
          }
        }}
      >
        <div class="space-y-1">
          <label class="text-xs" for="r-code">{m.settings_restore_code_label()}</label>
          <div class="flex gap-2">
            <input
              id="r-code"
              name="recoveryCode"
              type={showCode ? 'text' : 'password'}
              class="{input} font-mono"
              required
              autocomplete="off"
              spellcheck="false"
              placeholder="EE1-…"
              data-testid="restore-code"
              bind:value={recoveryCode}
            />
            <button type="button" class={secondary} onclick={() => (showCode = !showCode)}
              >{showCode ? m.settings_restore_hide() : m.settings_restore_show()}</button
            >
          </div>
          <p class="text-xs text-muted-foreground">
            {m.settings_restore_code_help()}
          </p>
        </div>
        <div class="space-y-1">
          <label class="text-xs" for="r-name"
            >{m.settings_restore_type_before()} <strong>{info.companyName}</strong>
            {m.settings_restore_type_after()}</label
          >
          <input
            id="r-name"
            name="confirmName"
            class={input}
            required
            autocomplete="off"
            data-testid="restore-confirm-name"
            bind:value={confirmName}
          />
        </div>
        <button
          type="submit"
          class={danger}
          disabled={!nameOk || recoveryCode.trim() === '' || busy}
          data-testid="restore-submit">{busy ? m.settings_restore_starting() : m.settings_restore_submit()}</button
        >
        {#if error}
          <ErrorNotice
            class="text-xs"
            testid="restore-error"
            error={error.error}
            agent={error.agent}
            attempted="Starting the restore of this backup"
          />
        {/if}
      </form>
    {/if}
  </section>
{/if}

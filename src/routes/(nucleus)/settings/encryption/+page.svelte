<script lang="ts">
  import type { PageProps } from './$types'
  import { onMount, untrack } from 'svelte'
  import { enhance } from '$app/forms'
  import { invalidateAll } from '$app/navigation'
  import { resolve } from '$app/paths'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import SettingsHeader from '$lib/components/settings/settings-header.svelte'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'
  import type { VolumeJob, VolumeStep } from '$lib/server/ee/client'
  import { docTitle } from '$lib/shell/title'

  let { data, form }: PageProps = $props()
  const info = $derived(data.encryption)
  const error = $derived(shownErrorOf(form))

  let job = $state<VolumeJob | null>(
    untrack(() => (data.encryption.onBox ? data.encryption.job : null)),
  )
  let offline = $state(false)
  let busy = $state(false)
  // Kept here, not read from `form`: a refused start must not take the stored code off the page.
  let recoveryCode = $state<string | null>(
    untrack(() => (form && 'recoveryCode' in form ? (form.recoveryCode as string) : null)),
  )
  let kept = $state(false)
  let copied = $state(false)

  const STEPS: Array<{ label: string; steps: VolumeStep[] }> = [
    { label: m.settings_encryption_step_prepare(), steps: ['handover', 'checking', 'creating'] },
    { label: m.settings_encryption_step_copy(), steps: ['copying'] },
    { label: m.settings_encryption_step_final(), steps: ['stopping', 'final-copy'] },
    { label: m.settings_encryption_step_switch(), steps: ['switching', 'starting'] },
    { label: m.settings_encryption_step_wipe(), steps: ['wiping'] },
  ]
  const current = $derived(
    job === null
      ? -1
      : job.step === 'done'
        ? STEPS.length
        : STEPS.findIndex((s) => s.steps.includes(job!.step)),
  )
  const when = (iso: string) =>
    new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  const clock = (iso: string) =>
    new Date(Math.ceil(Date.parse(iso) / 60_000) * 60_000).toLocaleTimeString(undefined, {
      timeStyle: 'short',
    })
  const WAITING = {
    update: m.settings_encryption_waiting_update(),
    backup: m.settings_encryption_waiting_backup(),
    restore: m.settings_encryption_waiting_restore(),
  }
  const host = (url: string | null) => (url ? new URL(url).host : '')

  let stopped = false
  let polling = false
  async function poll() {
    if (polling) return
    polling = true
    try {
      while (!stopped) {
        await new Promise((r) => setTimeout(r, 2000))
        const res = await fetch(resolve('/(nucleus)/settings/encryption/job'), {
          headers: { accept: 'application/json' },
        }).catch(() => null)
        // The app is stopped for the last copy: no answer is expected then.
        offline = !res?.ok || !(res.headers.get('content-type') ?? '').includes('application/json')
        if (offline || !res) continue
        job = ((await res.json()) as { job: VolumeJob | null }).job
        if (job?.status !== 'running') break
      }
    } finally {
      polling = false
    }
    if (!stopped) await invalidateAll()
  }

  /** The steps appear by themselves once nothing is in the way, and go away when something starts. */
  const recheck = async () => {
    if (
      info.onBox &&
      !info.managed &&
      info.state !== 'encrypted' &&
      job?.status !== 'running' &&
      !busy
    )
      await invalidateAll()
  }

  onMount(() => {
    if (job?.status === 'running') void poll()
    const timer = setInterval(() => void recheck(), 15_000)
    return () => {
      stopped = true
      clearInterval(timer)
    }
  })

  const submitting = () => {
    busy = true
    return async ({
      result,
      update,
    }: {
      result: { type: string; data?: Record<string, unknown> }
      update: (o?: { reset?: boolean }) => Promise<void>
    }) => {
      await update()
      busy = false
      if (result.type === 'success' && result.data?.['recoveryCode']) {
        recoveryCode = result.data['recoveryCode'] as string
        kept = copied = false
      }
      if (result.type === 'success' && result.data?.['job']) {
        job = result.data['job'] as VolumeJob
        void poll()
      }
    }
  }

  const primary =
    'h-9 bg-primary px-3 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50'
  const secondary =
    'inline-flex h-9 items-center border border-border px-3 text-xs hover:border-primary disabled:cursor-not-allowed disabled:opacity-50'
</script>

<svelte:head>
  <title>{docTitle(m.settings_section_encryption(), m.settings_title())}</title>
</svelte:head>

<SettingsHeader title={m.settings_section_encryption()} />

{#if !info.onBox}
  <p
    class="mt-6 rounded-lg border border-border px-4 py-3 text-sm text-foreground/60"
    data-testid="encryption-unmanaged"
  >
    {m.settings_encryption_unmanaged()}
  </p>
{:else if info.managed}
  <p
    class="mt-6 rounded-lg border border-border px-4 py-3 text-sm text-foreground/70"
    data-testid="encryption-managed"
  >
    {m.settings_encryption_managed()}
  </p>
{:else if info.state === 'encrypted' && job?.status !== 'running'}
  <div class="mt-6 rounded-lg border border-success/60 px-4 py-3" data-testid="encryption-on">
    <p class="text-sm font-medium">{m.settings_encryption_on()}</p>
    <p class="mt-1 text-xs text-foreground/70">
      {m.settings_encryption_since({
        when: info.encryptedAt ? when(info.encryptedAt) : '',
        cloud: host(info.cloud),
      })}
    </p>
    <p class="mt-1 text-xs text-foreground/70">
      {info.wipedAt ? m.settings_encryption_wiped() : m.settings_encryption_wiping()}
    </p>
  </div>
{:else}
  <p class="mt-4 max-w-prose text-sm text-foreground/70">{m.settings_encryption_intro()}</p>

  {#if job?.status === 'running'}
    <section class="mt-6 space-y-4" data-testid="encryption-progress" data-step={job.step}>
      <p class="text-sm">{m.settings_encryption_running()}</p>
      {#if offline}<p class="text-xs text-amber-700" data-testid="encryption-offline">
          {m.settings_encryption_offline()}
        </p>{/if}
      <ol class="space-y-1.5 text-xs">
        {#each STEPS as s, i (s.label)}
          <li
            class="flex items-center gap-2"
            data-state={i < current ? 'done' : i === current ? 'now' : 'todo'}
          >
            <span
              class="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border text-xs {i <
              current
                ? 'border-success bg-success text-white'
                : i === current
                  ? 'border-primary text-primary'
                  : 'border-border text-muted-foreground'}"
              aria-hidden="true">{i < current ? '✓' : i + 1}</span
            >
            <span class={i > current ? 'text-muted-foreground' : ''}
              >{s.label}{i === current ? '…' : ''}</span
            >
          </li>
        {/each}
      </ol>
    </section>
  {:else}
    <p class="mt-4 text-sm font-medium" data-testid="encryption-off">
      {m.settings_encryption_off()}
    </p>
    {#if job?.status === 'failed'}
      <ErrorNotice
        class="mt-4 rounded-lg border border-red-700/60 px-4 py-3"
        testid="encryption-failed"
        title={m.settings_encryption_failed_title()}
        error={job.error ?? ''}
        attempted={m.settings_encryption_failed_attempted({ id: job.id })}
      />
    {/if}

    {#if info.waiting}
      <div
        class="mt-4 rounded-lg border border-border px-4 py-3"
        data-testid="encryption-waiting"
      >
        <p class="text-sm font-medium">
          {info.waiting.until
            ? m.settings_encryption_waiting_until({ time: clock(info.waiting.until) })
            : m.settings_encryption_waiting()}
        </p>
        <p class="mt-1 text-xs text-foreground/70">
          {WAITING[info.waiting.for]}
          {m.settings_encryption_waiting_auto()}
        </p>
      </div>
    {:else if !info.backup.fresh}
      <p class="mt-4 text-sm" data-testid="encryption-backup">
        {m.settings_encryption_backup_needed()}
        <a href={resolve('/(nucleus)/settings/backups')} class="underline"
          >{m.settings_encryption_backup_link()}</a
        >
      </p>
    {:else}
      <div class="mt-6 divide-y divide-border rounded-lg border border-border">
        <section class="space-y-3 p-4">
          <h3 class="text-sm font-semibold">{m.settings_encryption_connect_title()}</h3>
          {#if info.state === 'none'}
            <p class="text-xs text-foreground/70">{m.settings_encryption_connect_text()}</p>
            <form method="post" action="?/connect" use:enhance={submitting} class="space-y-3">
              <label class="block text-xs">
                {m.settings_encryption_connect_label()}
                <input
                  name="code"
                  type="password"
                  required
                  autocomplete="off"
                  placeholder="eec1.…"
                  class="mt-1 h-9 w-full border border-border bg-background px-2 font-mono text-xs"
                />
              </label>
              <button type="submit" class={primary} disabled={busy}
                >{m.settings_encryption_connect()}</button
              >
            </form>
          {:else}
            <p class="text-xs text-foreground/70" data-testid="encryption-connected">
              ✓ {m.settings_encryption_connected({ cloud: host(info.cloud) })}
            </p>
          {/if}
        </section>

        <section class="space-y-3 p-4" class:opacity-50={info.state === 'none'}>
          <h3 class="text-sm font-semibold">{m.settings_encryption_recovery_title()}</h3>
          <p class="text-xs text-foreground/70">{m.settings_encryption_recovery_text()}</p>
          {#if recoveryCode}
            <p
              class="select-all break-all rounded border border-border p-3 font-mono text-sm"
              data-testid="encryption-recovery-code"
            >
              {recoveryCode}
            </p>
            <button
              type="button"
              class={secondary}
              onclick={async () => {
                await navigator.clipboard.writeText(recoveryCode!)
                copied = true
              }}
              >{copied
                ? m.settings_encryption_recovery_copied()
                : m.settings_encryption_recovery_copy()}</button
            >
            <label class="flex items-start gap-2 text-xs">
              <input
                type="checkbox"
                bind:checked={kept}
                class="mt-0.5"
                data-testid="encryption-kept"
              />
              {m.settings_encryption_recovery_kept()}
            </label>
          {:else if info.state === 'connected'}
            <form method="post" action="?/recovery" use:enhance={submitting}>
              <button type="submit" class={secondary} disabled={busy}
                >{m.settings_encryption_recovery_show()}</button
              >
            </form>
          {/if}
        </section>

        <section class="space-y-3 p-4" class:opacity-50={!recoveryCode || !kept}>
          <h3 class="text-sm font-semibold">{m.settings_encryption_start_title()}</h3>
          <p class="text-xs text-foreground/70">{m.settings_encryption_start_text()}</p>
          <form method="post" action="?/encrypt" use:enhance={submitting}>
            <input type="hidden" name="recoveryCode" value={recoveryCode ?? ''} />
            <button
              type="submit"
              class={primary}
              disabled={busy || !recoveryCode || !kept}
              data-testid="encryption-start"
              >{busy ? m.settings_encryption_starting() : m.settings_encryption_start()}</button
            >
          </form>
        </section>
      </div>
    {/if}
    {#if error}
      <ErrorNotice
        class="mt-4 text-xs"
        testid="encryption-error"
        error={error.error}
        agent={error.agent}
        attempted={m.settings_encryption_action_attempted()}
      />
    {/if}
  {/if}
{/if}

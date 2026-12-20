<script lang="ts">
  import type { PageProps } from './$types'
  import { onMount, untrack } from 'svelte'
  import { enhance } from '$app/forms'
  import { invalidateAll } from '$app/navigation'
  import { resolve } from '$app/paths'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import SettingsHeader from '$lib/components/settings/settings-header.svelte'
  import type { AgentReport } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'
  import type { BackupRun } from '$lib/server/ee/client'
  import { docTitle } from '$lib/shell/title'
  import { nextSort, sortRows, type SortState } from '$lib/table/sort'
  import SortableHead from '$lib/table/sortable-head.svelte'

  let { data, form }: PageProps = $props()

  const backups = $derived(data.backups)
  const status = $derived(backups.managed ? backups.status : null)

  // Form fields (bound) — seeded once from the saved config.
  const initial = untrack(() => (data.backups.managed ? data.backups.status : null))
  const t = initial?.target ?? null
  let endpoint = $state(t?.endpoint ?? '')
  let region = $state(t?.region ?? '')
  let bucket = $state(t?.bucket ?? '')
  let prefix = $state(t?.prefix ?? '')
  let addressing = $state<'path' | 'virtual'>(t?.addressing ?? 'path')
  let accessKeyId = $state(t?.accessKeyId ?? '')
  let secretAccessKey = $state('')
  let hour = $state(initial?.schedule?.hour ?? 3)
  let retentionDays = $state(initial?.retentionDays ?? 30)

  const fieldsKey = $derived(
    JSON.stringify([endpoint, region, bucket, prefix, addressing, accessKeyId, secretAccessKey]),
  )
  /** The fields as they were when the connection test last passed. */
  let testedKey = $state<string | null>(null)
  const tested = $derived(testedKey === fieldsKey)
  let busy = $state<'test' | 'save' | 'run' | null>(null)

  // The recovery code: from the save response, or pending once in the load (the box got its backup key
  // from the fleet before the owner set backups up); once dismissed it is gone for good.
  let codeDismissed = $state(false)
  let codeStored = $state(false)
  // Held from the first load: the server hands it out once, so a later reload of the data has none.
  const pendingCode = untrack(() => data.pendingRecoveryCode ?? null)
  const recoveryCode = $derived(
    codeDismissed
      ? null
      : form?.action === 'save' && 'recoveryCode' in form && typeof form.recoveryCode === 'string'
        ? form.recoveryCode
        : pendingCode,
  )
  let copied = $state(false)

  const feedback = (action: string) =>
    form && form.action === action
      ? (form as { ok?: boolean; error?: string; agent?: AgentReport })
      : null

  const running = $derived(status?.health.state === 'running')
  let polling = false
  async function pollWhileRunning() {
    if (polling) return
    polling = true
    try {
      for (let i = 0; i < 600; i++) {
        await new Promise((r) => setTimeout(r, 1500))
        await invalidateAll()
        if (data.backups.managed && data.backups.status.health.state !== 'running') break
      }
    } finally {
      polling = false
    }
  }
  type RunCol = 'started' | 'result' | 'uploaded' | 'took' | 'how'
  let sort = $state<SortState<RunCol>>(null)
  const sortBy = (key: RunCol) => (sort = nextSort(sort, key))
  const runRows = $derived(
    sortRows(status?.runs ?? [], sort, {
      started: (r) => new Date(r.startedAt),
      result: (r) => r.status,
      uploaded: (r) => r.bytesUploaded,
      took: (r) => r.durationMs,
      how: (r) => r.trigger,
    }),
  )
  // The last check/restore of a backup (ee runs it; this page only asks and shows it).
  const job = $derived(backups.managed ? backups.job : null)
  const snapshots = $derived(backups.managed ? backups.snapshots : null)
  const checking = $derived(job?.kind === 'check' && job.status === 'running')
  const restoring = $derived(job?.kind === 'restore' && job.status === 'running')
  let checkBusy = $state<string | null>(null)
  let pollingJob = false
  async function pollWhileChecking() {
    if (pollingJob) return
    pollingJob = true
    try {
      for (let i = 0; i < 1200; i++) {
        await new Promise((r) => setTimeout(r, 1500))
        await invalidateAll()
        const j = data.backups.managed ? data.backups.job : null
        if (!j || j.kind !== 'check' || j.status !== 'running') break
      }
    } finally {
      pollingJob = false
    }
  }
  const snapshotWhen = (iso: string) =>
    new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

  onMount(() => {
    if (running) void pollWhileRunning()
    if (checking) void pollWhileChecking()
  })

  const pad = (n: number) => String(n).padStart(2, '0')
  function size(bytes: number | null): string {
    if (bytes === null) return '—'
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`
    if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
    return `${(bytes / 1024 ** 3).toFixed(2)} GB`
  }
  function duration(ms: number | null): string {
    if (ms === null) return '—'
    if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))} s`
    return `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`
  }
  const when = (iso: string) =>
    new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  const result = (r: BackupRun) =>
    r.status === 'succeeded'
      ? m.settings_backups_result_succeeded()
      : r.status === 'failed'
        ? m.settings_backups_result_failed()
        : m.settings_backups_result_running()

  async function copyCode(code: string) {
    await navigator.clipboard.writeText(code)
    copied = true
  }

  const input =
    'border-input bg-card h-9 w-full border px-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-ring'
  const primary =
    'h-9 bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50'
  const secondary =
    'h-9 border border-border px-3 text-xs hover:border-primary disabled:cursor-not-allowed disabled:opacity-50'
</script>

<svelte:head>
  <title>{docTitle(m.settings_section_backups(), m.settings_title())}</title>
</svelte:head>

<SettingsHeader title={m.settings_section_backups()}>
  {#snippet description()}
    {m.settings_backups_intro()}
  {/snippet}
</SettingsHeader>

{#if !backups.managed}
  <p
    class="mt-8 rounded-lg border border-border px-4 py-3 text-sm text-foreground/60"
    data-testid="backups-unmanaged"
  >
    {data.notIncluded ? m.settings_backups_not_included() : m.settings_backups_unmanaged()}
  </p>
{:else if status}
  {#if recoveryCode}
    <section
      class="mt-8 space-y-3 rounded-lg border-2 border-amber-500/70 dark:border-warning/35 p-4"
      data-testid="backups-recovery-code"
    >
      <h3 class="text-sm font-semibold">{m.settings_backups_code_title()}</h3>
      {#if data.hostingKeepsKey}
        <p class="text-xs text-foreground/70" data-testid="backups-recovery-code-hosted">
          {m.settings_backups_code_hosted_before()} <strong>{m.settings_backups_code_only_once()}</strong>
          {m.settings_backups_code_after()}
        </p>
      {:else}
        <p class="text-xs text-foreground/70">
          {m.settings_backups_code_before()} <strong>{m.settings_backups_code_only_once()}</strong>
          {m.settings_backups_code_after()}
        </p>
      {/if}
      <div class="flex gap-2">
        <input
          readonly
          value={recoveryCode}
          aria-label={m.settings_backups_code_label()}
          data-testid="backups-recovery-code-value"
          class="border-input bg-card h-9 min-w-0 flex-1 border px-2.5 font-mono text-xs tracking-wide"
          onfocus={(e) => e.currentTarget.select()}
        />
        <button type="button" class={secondary} onclick={() => copyCode(recoveryCode)}
          >{copied ? m.settings_backups_copied() : m.settings_backups_copy()}</button
        >
      </div>
      <label class="flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          bind:checked={codeStored}
          data-testid="backups-recovery-code-stored"
        />
        {m.settings_backups_code_stored()}
      </label>
      <button
        type="button"
        class={primary}
        disabled={!codeStored}
        onclick={() => (codeDismissed = true)}
        data-testid="backups-recovery-code-done">{m.settings_backups_done()}</button
      >
    </section>
  {:else}
    <!-- Status -->
    <section class="mt-8 space-y-3" data-testid="backups-status">
      <h3 class="text-sm font-semibold">{m.settings_backups_status()}</h3>
      <div
        class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border px-4 py-3"
      >
        <p class="text-sm" data-testid="backups-health" data-state={status.health.state}>
          {#if status.health.state === 'unconfigured'}
            {m.settings_backups_health_unconfigured()}
          {:else if status.health.state === 'ok'}
            {m.settings_backups_health_ok({ when: when(status.health.lastSuccessAt) })}
          {:else if status.health.state === 'running'}
            {m.settings_backups_health_running()}
          {:else if status.health.state === 'failed'}
            <span class="text-red-700 dark:text-destructive">{m.settings_backups_health_failed({ error: status.health.error })}</span>
          {:else}
            <span class="text-red-700 dark:text-destructive">{m.settings_backups_health_missed({ message: status.health.message })}</span>
          {/if}
        </p>
        {#if status.configured}
          <form
            method="post"
            action="?/run"
            use:enhance={() => {
              busy = 'run'
              return async ({ update, result }) => {
                await update()
                busy = null
                if (result.type === 'success') void pollWhileRunning()
              }
            }}
          >
            <button
              type="submit"
              class={primary}
              disabled={running || busy === 'run'}
              data-testid="backups-run-now">{running ? m.settings_backups_backing_up() : m.settings_backups_back_up_now()}</button
            >
          </form>
        {/if}
      </div>
      {#if feedback('run')?.error}
        <ErrorNotice
          class="text-xs"
          error={feedback('run')?.error ?? ''}
          agent={feedback('run')?.agent ?? null}
          attempted="Starting a backup now"
        />
      {/if}
      {#if status.schedule}
        <p class="text-xs text-foreground/60">
          {m.settings_backups_schedule({
            time: `${pad(status.schedule.hour)}:${pad(status.schedule.minute)}`,
            days: status.retentionDays ?? '',
          })}
        </p>
      {/if}
    </section>

    <!-- Last runs -->
    {#if status.runs.length > 0}
      <section class="mt-10 space-y-3" data-testid="backups-runs">
        <h3 class="text-sm font-semibold">{m.settings_backups_last_runs()}</h3>
        <div class="overflow-x-auto rounded-lg border border-border">
          <table class="w-full text-left text-xs">
            <thead class="text-muted-foreground">
              <tr class="border-b border-border">
                <SortableHead
                  label={m.settings_backups_col_started()}
                  sortKey="started"
                  {sort}
                  class="px-3 py-2"
                  onsort={sortBy}
                />
                <SortableHead
                  label={m.settings_backups_col_result()}
                  sortKey="result"
                  {sort}
                  class="px-3 py-2"
                  onsort={sortBy}
                />
                <SortableHead
                  label={m.settings_backups_col_uploaded()}
                  sortKey="uploaded"
                  {sort}
                  class="px-3 py-2"
                  onsort={sortBy}
                />
                <SortableHead
                  label={m.settings_backups_col_took()}
                  sortKey="took"
                  {sort}
                  class="px-3 py-2"
                  onsort={sortBy}
                />
                <SortableHead label={m.settings_backups_col_how()} sortKey="how" {sort} class="px-3 py-2" onsort={sortBy} />
              </tr>
            </thead>
            <tbody class="divide-y divide-border">
              {#each runRows as r (r.id)}
                <tr data-testid="backups-run" data-status={r.status}>
                  <td class="px-3 py-2 whitespace-nowrap">{when(r.startedAt)}</td>
                  <td class="px-3 py-2">
                    <span class={r.status === 'failed' ? 'text-red-700 dark:text-destructive' : ''}>{result(r)}</span>
                    {#if r.error}<span class="block text-xs text-foreground/60">{r.error}</span
                      >{/if}
                  </td>
                  <td class="px-3 py-2 tabular-nums">{size(r.bytesUploaded)}</td>
                  <td class="px-3 py-2 tabular-nums">{duration(r.durationMs)}</td>
                  <td class="px-3 py-2">{r.trigger === 'scheduled' ? m.settings_backups_nightly() : m.settings_backups_by_hand()}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      </section>
    {/if}

    <!-- Backups in the bucket: check one, or restore it -->
    {#if snapshots}
      <section class="mt-10 space-y-3" data-testid="backups-snapshots">
        <h3 class="text-sm font-semibold">{m.settings_backups_restorable()}</h3>
        {#if restoring && job}
          <p
            class="rounded-lg border border-amber-500/70 dark:border-warning/35 px-4 py-3 text-xs"
            data-testid="backups-restoring"
          >
            {m.settings_backups_restoring({ when: snapshotWhen(job.startedAt) })}
            <a
              href={resolve('/(nucleus)/settings/backups/restore/[snapshot]', {
                snapshot: job.snapshotId,
              })}
              class="underline">{m.settings_backups_see_progress()}</a
            >.
          </p>
        {/if}
        {#if !snapshots.ok}
          <ErrorNotice
            class="text-xs"
            testid="backups-snapshots-error"
            error={m.settings_backups_bucket_unreadable({ error: snapshots.error })}
            agent={snapshots.agent}
          />
        {:else if snapshots.snapshots.length === 0}
          <p class="text-xs text-foreground/60">{m.settings_backups_no_snapshots()}</p>
        {:else}
          <p class="text-xs text-foreground/60">
            <strong>{m.settings_backups_check_word()}</strong> {m.settings_backups_check_explained()}
            <strong>{m.settings_backups_restore_word()}</strong> {m.settings_backups_restore_explained()}
          </p>
          <div class="overflow-x-auto rounded-lg border border-border">
            <table class="w-full text-left text-xs">
              <thead class="text-muted-foreground">
                <tr class="border-b border-border">
                  <th class="px-3 py-2 font-medium">{m.settings_backups_col_taken()}</th>
                  <th class="px-3 py-2 font-medium">{m.settings_backups_col_last_check()}</th>
                  <th class="px-3 py-2 font-medium"><span class="sr-only">{m.settings_backups_col_actions()}</span></th>
                </tr>
              </thead>
              <tbody class="divide-y divide-border">
                {#each snapshots.snapshots as snap (snap.id)}
                  {@const mine = job?.kind === 'check' && job.snapshotId === snap.id ? job : null}
                  <tr data-testid="backups-snapshot" data-id={snap.id}>
                    <td class="px-3 py-2 whitespace-nowrap">{snapshotWhen(snap.takenAt)}</td>
                    <td
                      class="px-3 py-2"
                      data-testid="backups-check-result"
                      data-status={mine?.status ?? 'none'}
                    >
                      {#if !mine}
                        <span class="text-muted-foreground">—</span>
                      {:else if mine.status === 'running'}
                        {m.settings_backups_checking()}
                      {:else if mine.status === 'succeeded' && mine.checked}
                        <span class="text-eigen-green">{m.settings_backups_check_ok()}</span>:
                        {m.settings_backups_check_detail({
                          files: mine.checked.files.length,
                          blobs: mine.checked.blobs,
                          size: size(mine.checked.files.reduce((n, f) => n + f.size, 0) + mine.checked.blobBytes),
                        })}
                      {:else}
                        <span class="text-red-700 dark:text-destructive">{m.settings_backups_check_failed()}</span>
                        <span class="text-foreground/70">{mine.error}</span>
                      {/if}
                    </td>
                    <td class="px-3 py-2">
                      <div class="flex justify-end gap-2">
                        <form
                          method="post"
                          action="?/check"
                          use:enhance={() => {
                            checkBusy = snap.id
                            return async ({ update, result }) => {
                              await update()
                              checkBusy = null
                              if (result.type === 'success') void pollWhileChecking()
                            }
                          }}
                        >
                          <input type="hidden" name="snapshotId" value={snap.id} />
                          <button
                            type="submit"
                            class="h-8 border border-border px-2.5 text-xs hover:border-primary disabled:cursor-not-allowed disabled:opacity-50"
                            disabled={checking || restoring || running || checkBusy !== null}
                            data-testid="backups-check">{m.settings_backups_check_word()}</button
                          >
                        </form>
                        <a
                          href={resolve('/(nucleus)/settings/backups/restore/[snapshot]', {
                            snapshot: snap.id,
                          })}
                          class="inline-flex h-8 items-center border border-border px-2.5 text-xs hover:border-red-700 dark:hover:border-destructive"
                          data-testid="backups-restore">{m.settings_backups_restore_link()}</a
                        >
                      </div>
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
          {#if feedback('check')?.error}
            <ErrorNotice
              class="text-xs"
              testid="backups-check-error"
              error={feedback('check')?.error ?? ''}
              agent={feedback('check')?.agent ?? null}
              attempted="Checking one backup"
            />
          {/if}
        {/if}
      </section>
    {/if}

    <!-- Setup -->
    <section class="mt-10 space-y-3" data-testid="backups-setup">
      <h3 class="text-sm font-semibold">
        {status.configured ? m.settings_backups_storage_bucket() : m.settings_backups_set_up()}
      </h3>
      <p class="text-xs text-foreground/60">
        {m.settings_backups_setup_body()}
      </p>
      <form
        method="post"
        action="?/save"
        class="space-y-3"
        use:enhance={({ action }) => {
          const which = action.search.includes('test') ? 'test' : 'save'
          const key = fieldsKey
          busy = which
          return async ({ result, update }) => {
            if (which === 'test' && result.type === 'success') testedKey = key
            if (which === 'save' && result.type === 'success') {
              codeDismissed = false
              codeStored = false
              secretAccessKey = ''
              testedKey = null
            }
            await update({ reset: false })
            busy = null
          }
        }}
      >
        <div class="space-y-1">
          <label class="text-xs" for="b-endpoint">{m.settings_backups_endpoint()}</label>
          <input
            id="b-endpoint"
            name="endpoint"
            class={input}
            required
            placeholder="https://fsn1.your-objectstorage.com"
            bind:value={endpoint}
          />
        </div>
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div class="space-y-1">
            <label class="text-xs" for="b-region">{m.settings_backups_region()}</label>
            <input
              id="b-region"
              name="region"
              class={input}
              required
              placeholder="eu-central-1"
              bind:value={region}
            />
          </div>
          <div class="space-y-1">
            <label class="text-xs" for="b-bucket">{m.settings_backups_bucket()}</label>
            <input id="b-bucket" name="bucket" class={input} required bind:value={bucket} />
          </div>
          <div class="space-y-1">
            <label class="text-xs" for="b-prefix">{m.settings_backups_prefix()}</label>
            <input
              id="b-prefix"
              name="prefix"
              class={input}
              placeholder={m.settings_backups_prefix_placeholder()}
              bind:value={prefix}
            />
          </div>
          <div class="space-y-1">
            <label class="text-xs" for="b-addressing">{m.settings_backups_addressing()}</label>
            <select
              id="b-addressing"
              name="addressing"
              class="border-input bg-card h-9 w-full border px-2 text-xs"
              bind:value={addressing}
            >
              <option value="path">{m.settings_backups_addressing_path()}</option>
              <option value="virtual">{m.settings_backups_addressing_virtual()}</option>
            </select>
          </div>
          <div class="space-y-1">
            <label class="text-xs" for="b-access">{m.settings_backups_access_key()}</label>
            <input
              id="b-access"
              name="accessKeyId"
              class={input}
              required
              autocomplete="off"
              bind:value={accessKeyId}
            />
          </div>
          <div class="space-y-1">
            <label class="text-xs" for="b-secret">{m.settings_backups_secret_key()}</label>
            <input
              id="b-secret"
              name="secretAccessKey"
              type="password"
              class={input}
              required={!status.configured}
              autocomplete="off"
              placeholder={status.configured ? m.settings_backups_unchanged() : ''}
              bind:value={secretAccessKey}
            />
          </div>
        </div>
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div class="space-y-1">
            <label class="text-xs" for="b-hour">{m.settings_backups_hour()}</label>
            <select
              id="b-hour"
              name="hour"
              class="border-input bg-card h-9 w-full border px-2 text-xs"
              bind:value={hour}
            >
              {#each Array.from({ length: 24 }, (_, h) => h) as h (h)}
                <option value={h}>{pad(h)}:xx UTC</option>
              {/each}
            </select>
          </div>
          <div class="space-y-1">
            <label class="text-xs" for="b-retention">{m.settings_backups_retention()}</label>
            <input
              id="b-retention"
              name="retentionDays"
              type="number"
              min="1"
              max="3650"
              class={input}
              required
              bind:value={retentionDays}
            />
          </div>
        </div>
        <p class="text-xs text-muted-foreground">
          {m.settings_backups_minute_random()}
        </p>
        <div class="flex flex-wrap items-center gap-2">
          <button
            type="submit"
            formaction="?/test"
            class={secondary}
            disabled={busy !== null}
            data-testid="backups-test"
          >
            {busy === 'test' ? m.settings_backups_testing() : m.settings_backups_test_connection()}
          </button>
          <button
            type="submit"
            class={primary}
            disabled={!tested || busy !== null}
            data-testid="backups-save"
          >
            {busy === 'save'
              ? m.settings_backups_saving()
              : status.configured
                ? m.settings_backups_save_changes()
                : m.settings_backups_save_and_turn_on()}
          </button>
          {#if !tested}
            <span class="text-xs text-muted-foreground">{m.settings_backups_test_first()}</span>
          {/if}
        </div>
        {#if feedback('test')?.ok && tested}
          <p class="text-xs text-eigen-green" data-testid="backups-test-ok">
            {m.settings_backups_test_ok()}
          </p>
        {:else if feedback('test')?.error}
          <ErrorNotice
            class="text-xs"
            testid="backups-test-error"
            error={feedback('test')?.error ?? ''}
            agent={feedback('test')?.agent ?? null}
            attempted="Testing the backup bucket connection"
          />
        {/if}
        {#if feedback('save')?.error}
          <ErrorNotice
            class="text-xs"
            testid="backups-save-error"
            error={feedback('save')?.error ?? ''}
            agent={feedback('save')?.agent ?? null}
            attempted="Saving the backup settings"
          />
        {:else if feedback('save')?.ok && !recoveryCode}
          <p class="text-xs text-foreground/60" data-testid="backups-saved">{m.settings_backups_saved()}</p>
        {/if}
      </form>
    </section>

    <!-- How to restore -->
    <section class="mt-10 space-y-2 pb-10" data-testid="backups-restore-help">
      <h3 class="text-sm font-semibold">{m.settings_backups_how_to_restore()}</h3>
      <p class="text-xs text-foreground/70">
        {m.settings_backups_restore_here_before()} <strong>{m.settings_backups_restore_link()}</strong>
        {m.settings_backups_restore_here_after()}
      </p>
      {#if data.hostingKeepsKey}
        <p class="text-xs text-foreground/70" data-testid="backups-restore-help-hosted">
          {m.settings_backups_restore_hosted()}
        </p>
      {/if}
      <p class="text-xs text-foreground/70">{m.settings_backups_if_lost()}</p>
      <ol class="list-decimal space-y-1.5 pl-5 text-xs text-foreground/70">
        <li>
          {m.settings_backups_step_fresh()}
        </li>
        <li>
          {m.settings_backups_step_run_before()} <code class="font-mono">ee restore --snapshot latest</code>
          {m.settings_backups_step_run_middle()}<code class="font-mono"
            >--endpoint --region --bucket --prefix --access-key-id</code
          >{m.settings_backups_step_run_after()}<code class="font-mono">EE1-…</code
          >{m.settings_backups_step_run_end()}
        </li>
        <li>
          {m.settings_backups_step_download()}
        </li>
        <li>
          {m.settings_backups_step_verify_before()} <code class="font-mono">ee restore --verify</code
          >{m.settings_backups_step_verify_after()}
        </li>
      </ol>
    </section>
  {/if}
{/if}

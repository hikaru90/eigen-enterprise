<script lang="ts">
  import type { PageProps } from './$types'
  import { onMount } from 'svelte'
  import { enhance } from '$app/forms'
  import { invalidateAll } from '$app/navigation'
  import { resolve } from '$app/paths'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import SettingsHeader from '$lib/components/settings/settings-header.svelte'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import type { CompanyExportView } from '$lib/kernel/export-tools'
  import type { CompanyImportView } from '$lib/kernel/import-tools'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'

  let { data, form }: PageProps = $props()

  const error = $derived(shownErrorOf(form))
  const building = $derived(data.exports.some((e) => e.status === 'pending' || e.status === 'running'))
  const imp = $derived(data.companyImport)
  const importing = $derived(imp !== null && (imp.status === 'queued' || imp.status === 'running'))
  let busy = $state(false)
  let uploadPercent = $state<number | null>(null)
  let uploadError = $state<string | null>(null)
  let archive = $state<File | null>(null)

  const IMPORT_STATUS: Record<CompanyImportView['status'], () => string> = {
    uploaded: () => m.settings_import_status_uploaded(),
    queued: () => m.settings_import_status_queued(),
    running: () => m.settings_import_status_running(),
    done: () => m.settings_import_status_done(),
    failed: () => m.settings_import_status_failed(),
    deleted: () => m.settings_import_status_deleted(),
  }
  const unassigned = $derived(imp ? imp.people.filter((p) => !p.memberId).length : 0)

  /** Sends the archive in parts under the server's request size limit (POST /api/imports); the last part starts the import. */
  const PART = 32 * 1024 * 1024
  async function upload(event: SubmitEvent) {
    event.preventDefault()
    if (!archive) return
    uploadError = null
    uploadPercent = 0
    const id = crypto.randomUUID()
    try {
      for (let offset = 0; offset < archive.size || offset === 0; offset += PART) {
        const last = offset + PART >= archive.size
        const res = await fetch('/api/imports', {
          method: 'POST',
          headers: { 'x-upload-id': id, 'x-offset': String(offset), ...(last ? { 'x-final': '1' } : {}) },
          body: archive.slice(offset, offset + PART),
        })
        if (!res.ok) throw new Error((await res.json().catch(() => null))?.message ?? `${res.status} ${res.statusText}`)
        uploadPercent = Math.round((Math.min(offset + PART, archive.size) / Math.max(archive.size, 1)) * 100)
        if (last) break
      }
      archive = null
      await invalidateAll()
    } catch (err) {
      uploadError = err instanceof Error ? err.message : String(err)
    } finally {
      uploadPercent = null
    }
  }

  const primary =
    'h-9 bg-primary px-3 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50'
  const secondary =
    'inline-flex h-9 items-center border border-border px-3 text-xs hover:border-primary disabled:cursor-not-allowed disabled:opacity-50'

  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '')
  const size = (bytes: number | null) => {
    if (bytes === null) return ''
    const units = ['B', 'KB', 'MB', 'GB']
    let n = bytes
    let i = 0
    while (n >= 1024 && i < units.length - 1) {
      n /= 1024
      i++
    }
    return `${n.toFixed(i === 0 ? 0 : 1)} ${units[i]}`
  }
  const STATUS: Record<CompanyExportView['status'], () => string> = {
    pending: () => m.settings_export_status_pending(),
    running: () => m.settings_export_status_running(),
    done: () => m.settings_export_status_done(),
    failed: () => m.settings_export_status_failed(),
    deleted: () => m.settings_export_status_deleted(),
  }

  // While one is being built, look again every few seconds (stops on its own when it is done).
  onMount(() => {
    const timer = setInterval(() => {
      if (building || importing) void invalidateAll()
    }, 3000)
    return () => clearInterval(timer)
  })
  const reembedSum = (by: Record<string, { queued: number; done: number }>, k: 'queued' | 'done') => Object.values(by).reduce((n, x) => n + x[k], 0)
</script>

<svelte:head>
  <title>{docTitle(m.settings_section_export(), m.settings_title())}</title>
</svelte:head>

<SettingsHeader title={m.settings_section_export()}>
  {#snippet description()}
    <p>{m.settings_export_intro()}</p>
    <p class="mt-1 text-xs">{m.settings_export_private()}</p>
  {/snippet}
</SettingsHeader>

{#if error}
  <div class="mt-4"><ErrorNotice error={error.error} agent={error.agent} /></div>
{/if}

<form
  method="POST"
  action="?/start"
  class="mt-6"
  use:enhance={() => {
    busy = true
    return async ({ update }) => {
      await update()
      busy = false
    }
  }}
>
  <button class={primary} type="submit" disabled={busy || building} data-testid="export-start">
    {building ? m.settings_export_building() : m.settings_export_start()}
  </button>
</form>

<section class="mt-8" aria-labelledby="export-history">
  <h3 id="export-history" class="text-sm font-semibold">{m.settings_export_history()}</h3>
  {#if data.exports.length === 0}
    <p class="mt-2 text-xs text-foreground/60">{m.settings_export_none()}</p>
  {:else}
    <ul class="mt-3 space-y-3" data-testid="export-list">
      {#each data.exports as e (e.id)}
        <li class="rounded-lg border border-border px-4 py-3 text-sm" data-status={e.status}>
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p class="font-medium">{STATUS[e.status]()}</p>
              <p class="text-xs text-foreground/60">
                {m.settings_export_started({ when: when(e.createdAt) })}{#if e.finishedAt}{m.settings_export_finished({ when: when(e.finishedAt) })}{/if}
                {#if e.bytes !== null}· {size(e.bytes)}{/if}
              </p>
              {#if e.summary}
                <p class="text-xs text-foreground/60">
                  {m.settings_export_summary({ tables: e.summary.tables, rows: e.summary.rows, privateRows: e.summary.privateRows, files: e.summary.files, excluded: e.summary.excluded })}
                </p>
              {/if}
              {#if e.status === 'done' && e.expiresAt}
                <p class="text-xs text-foreground/60">{m.settings_export_kept_until({ when: when(e.expiresAt) })}</p>
              {/if}
              {#if e.error}
                <p class="mt-1 text-xs text-red-700 dark:text-destructive" role="alert">{e.error}</p>
              {/if}
            </div>
            <div class="flex gap-2">
              {#if e.downloadPath}
                <a
                  class={secondary}
                  href={resolve('/api/exports/[id]/download', { id: e.id })}
                  download
                  data-sveltekit-reload
                  data-testid="export-download">{m.settings_export_download()}</a
                >
              {/if}
              {#if e.status === 'done' || e.status === 'failed'}
                <form method="POST" action="?/delete" use:enhance>
                  <input type="hidden" name="id" value={e.id} />
                  <button class={secondary} type="submit">{m.settings_export_delete()}</button>
                </form>
              {/if}
            </div>
          </div>
        </li>
      {/each}
    </ul>
  {/if}
</section>

<section class="mt-10 border-t border-border pt-8" aria-labelledby="company-import">
  <h3 id="company-import" class="text-sm font-semibold">{m.settings_import_title()}</h3>
  <p class="mt-2 max-w-prose text-xs text-foreground/60">{m.settings_import_intro()}</p>

  {#if !imp || imp.status === 'done' || imp.status === 'failed' || imp.status === 'deleted'}
    <form class="mt-4 flex flex-wrap items-center gap-3" onsubmit={upload}>
      <label class="text-xs">
        <span class="sr-only">{m.settings_import_file()}</span>
        <input
          type="file"
          accept=".zip,application/zip"
          data-testid="import-file"
          onchange={(e) => (archive = (e.currentTarget as HTMLInputElement).files?.[0] ?? null)}
        />
      </label>
      <button class={primary} type="submit" disabled={!archive || uploadPercent !== null} data-testid="import-upload">
        {uploadPercent !== null ? m.settings_import_uploading({ percent: uploadPercent }) : m.settings_import_upload()}
      </button>
    </form>
    {#if uploadError}
      <p class="mt-2 text-xs text-red-700 dark:text-destructive" role="alert">{m.settings_import_upload_failed({ error: uploadError })}</p>
    {/if}
  {/if}

  {#if imp}
    <div class="mt-4 rounded-lg border border-border px-4 py-3 text-sm" data-status={imp.status} data-testid="import-card">
      <p class="font-medium">{IMPORT_STATUS[imp.status]()}</p>
      <p class="text-xs text-foreground/60">
        {m.settings_import_from({ company: imp.source.company ?? '—', when: when(imp.source.exportedAt), version: imp.source.appVersion })}
      </p>
      {#if imp.progress && imp.status === 'running'}
        <p class="text-xs text-foreground/60">
          {m.settings_import_progress({ done: imp.progress.tablesDone, total: imp.progress.tablesTotal, rows: imp.progress.rows })}
        </p>
      {/if}
      {#if imp.error}
        <p class="mt-1 text-xs text-red-700 dark:text-destructive" role="alert">{imp.error}</p>
      {/if}

      {#if imp.status === 'uploaded'}
        <form method="POST" action="?/importAssign" class="mt-4" use:enhance>
          <input type="hidden" name="id" value={imp.id} />
          <p class="text-xs font-semibold">{m.settings_import_people()}</p>
          <p class="mt-1 max-w-prose text-xs text-foreground/60">{m.settings_import_people_intro()}</p>
          <ul class="mt-3 space-y-2" data-testid="import-people">
            {#each imp.people as p (p.id)}
              <li class="flex flex-wrap items-center justify-between gap-3">
                <span class="text-xs">{p.name} <span class="text-foreground/60">&lt;{p.email}&gt;</span></span>
                <select name={`person:${p.id}`} class="h-8 border border-border bg-background px-2 text-xs" value={p.memberId ?? p.suggestedMemberId ?? ''}>
                  <option value="">{m.settings_import_choose_member()}</option>
                  {#each imp.members as mem (mem.id)}
                    <option value={mem.id}>
                      {mem.name} &lt;{mem.email}&gt;{#if mem.id === p.suggestedMemberId && !p.memberId}&nbsp;{m.settings_import_suggested()}{/if}
                    </option>
                  {/each}
                </select>
              </li>
            {/each}
          </ul>
          <button class={`${secondary} mt-3`} type="submit" data-testid="import-save">{m.settings_import_save()}</button>
        </form>
        {#if unassigned}
          <p class="mt-3 text-xs text-foreground/60">{m.settings_import_unassigned({ count: unassigned })}</p>
        {/if}
        <form method="POST" action="?/importRun" class="mt-3" use:enhance>
          <input type="hidden" name="id" value={imp.id} />
          <button class={primary} type="submit" disabled={!imp.ready} data-testid="import-run">{m.settings_import_run()}</button>
        </form>
      {/if}

      {#if imp.report}
        {@const r = imp.report}
        <div class="mt-4 space-y-3 text-xs text-foreground/70" data-testid="import-report">
          <p>
            {m.settings_import_report_rows({ rows: r.tables.reduce((n, t) => n + t.rows, 0), tables: r.tables.length, files: r.files })}
            {m.settings_import_report_vectors({ reused: r.vectors.reused, reembed: r.vectors.reembed })}
          </p>
          {#if Object.keys(r.reembedding).length}
            <p data-testid="import-reembedding">
              {m.settings_import_report_reembedding({ done: reembedSum(r.reembedding, 'done'), queued: reembedSum(r.reembedding, 'queued') })}
            </p>
          {/if}
          <p data-testid="import-graph">{m.settings_import_report_graph({ contents: r.graph.contents, entities: r.graph.entities })}</p>
          {#if r.reconnect.length}
            <div>
              <p class="font-semibold text-foreground">{m.settings_import_report_reconnect()}</p>
              <ul class="mt-1 list-disc pl-4">
                {#each r.reconnect as x (`${x.table}${x.reason}`)}<li>{m.settings_import_report_line({ table: x.table, rows: x.rows, reason: x.reason })}</li>{/each}
              </ul>
            </div>
          {/if}
          {#if r.skipped.length}
            <div>
              <p class="font-semibold text-foreground">{m.settings_import_report_skipped()}</p>
              <ul class="mt-1 list-disc pl-4">
                {#each r.skipped as x (`${x.table}${x.reason}`)}<li>{m.settings_import_report_line({ table: x.table, rows: x.rows, reason: x.reason })}</li>{/each}
              </ul>
            </div>
          {/if}
          {#if r.keptOwn.length}
            <div>
              <p class="font-semibold text-foreground">{m.settings_import_report_kept()}</p>
              <ul class="mt-1 list-disc pl-4">
                {#each r.keptOwn as x (x.table)}<li>{m.settings_import_report_count({ table: x.table, rows: x.rows })}</li>{/each}
              </ul>
            </div>
          {/if}
        </div>
      {/if}
    </div>
  {/if}
</section>

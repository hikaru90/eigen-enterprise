<script lang="ts">
  import SparklesIcon from '@lucide/svelte/icons/sparkles'
  import { invalidateAll } from '$app/navigation'
  import { resolve } from '$app/paths'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import { driveApi, formatSize, type ArchiveSuggestions } from '$lib/drive/api'
  import { shortWhen } from '$lib/drive/display'
  import { driveShownError } from '$lib/drive/shown-error'
  import type { ShownError } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * "Suggest what to archive": the person picks how long a file must have
   * gone unchanged, the AI (server side, through the gateway) judges which of
   * those files look done with and says why, and the person unticks what
   * they want to keep in view. Nothing is archived until they confirm.
   */
  let {
    days,
    onclose,
    ondone,
  }: {
    /** The cut-off offered first (the server's default). */
    days: number
    onclose: () => void
    /** After archiving: the sentence to show. */
    ondone: (message: string) => void
  } = $props()

  const AGES: Array<{ days: number; label: string }> = [
    { days: 90, label: m.drive_archive_suggest_age_3_months() },
    { days: 180, label: m.drive_archive_suggest_age_6_months() },
    { days: 365, label: m.drive_archive_suggest_age_1_year() },
    { days: 730, label: m.drive_archive_suggest_age_2_years() },
  ]
  const labelOf = (d: number) =>
    AGES.find((a) => a.days === d)?.label ?? m.drive_archive_suggest_age_days({ days: d })

  // The picker starts at the server's default; a later change of the prop is not a reset.
  // svelte-ignore state_referenced_locally
  let age = $state(String(days))
  let asking = $state(false)
  let archiving = $state(false)
  let error = $state<ShownError | null>(null)
  let result = $state<ArchiveSuggestions | null>(null)
  let ticked = $state<Record<string, boolean>>({})

  const chosen = $derived(result ? result.suggestions.filter((s) => ticked[s.file.id]) : [])
  const where = (s: ArchiveSuggestions['suggestions'][number]) =>
    [s.root.label, ...s.path.map((c) => c.name)].join(' / ')
  const summary = $derived.by(() => {
    if (!result) return ''
    const span = labelOf(result.olderThanDays)
    const count = result.considered
    if (count === 0) return m.drive_archive_suggest_summary_none()
    if (result.suggestions.length === 0)
      return count === 1
        ? m.drive_archive_suggest_summary_keep_all_one({ count, span })
        : m.drive_archive_suggest_summary_keep_all_many({ count, span })
    const suggested = result.suggestions.length
    if (result.more)
      return count === 1
        ? m.drive_archive_suggest_summary_more_one({ suggested, count, span })
        : m.drive_archive_suggest_summary_more_many({ suggested, count, span })
    return count === 1
      ? m.drive_archive_suggest_summary_one({ suggested, count, span })
      : m.drive_archive_suggest_summary_many({ suggested, count, span })
  })

  async function ask() {
    error = null
    result = null
    asking = true
    try {
      const out = await driveApi.suggestArchive(Number(age))
      ticked = Object.fromEntries(out.suggestions.map((s) => [s.file.id, true]))
      result = out
    } catch (err) {
      error = driveShownError(err)
    } finally {
      asking = false
    }
  }

  async function confirm() {
    if (chosen.length === 0) return
    error = null
    archiving = true
    try {
      const out = await driveApi.archiveMany(chosen.map((s) => ({ type: 'file', id: s.file.id })))
      await invalidateAll()
      const failed = out.errors.map((e) => e.error).join(' ')
      const count = out.archived.length
      const done =
        count === 1
          ? m.drive_archive_suggest_archived_one({ count })
          : m.drive_archive_suggest_archived_many({ count })
      ondone(`${done}${failed ? ` ${failed}` : ''}`)
    } catch (err) {
      error = driveShownError(err)
    } finally {
      archiving = false
    }
  }
</script>

<section
  class="flex flex-col gap-3 rounded-lg border border-border bg-card p-4"
  aria-label={m.drive_archive_suggest_panel_label()}
  data-testid="drive-suggest-panel"
>
  <div class="flex flex-wrap items-center gap-2 text-sm">
    <SparklesIcon class="size-4 text-primary" aria-hidden="true" />
    <label for="drive-suggest-age" class="font-medium"
      >{m.drive_archive_suggest_age_label()}</label
    >
    <select
      id="drive-suggest-age"
      class="h-8 rounded-md border border-input bg-background px-2 text-sm"
      bind:value={age}
      disabled={asking || archiving}
      data-testid="drive-suggest-age"
    >
      {#each AGES as a (a.days)}
        <option value={String(a.days)}>{a.label}</option>
      {/each}
    </select>
    <Button size="sm" onclick={ask} disabled={asking || archiving} data-testid="drive-suggest-run">
      {asking
        ? m.drive_archive_suggest_looking()
        : result
          ? m.drive_archive_suggest_ask_again()
          : m.drive_archive_suggest_run()}
    </Button>
    <Button size="sm" variant="ghost" onclick={onclose} data-testid="drive-suggest-close"
      >{m.drive_archive_suggest_close()}</Button
    >
  </div>
  <p class="text-xs text-muted-foreground">
    {m.drive_archive_suggest_privacy_note()}
  </p>

  {#if error}
    <ErrorNotice
      class="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2"
      testid="drive-suggest-error"
      error={error.error}
      agent={error.agent}
      attempted={result
        ? m.drive_archive_suggest_attempted_archive()
        : m.drive_archive_suggest_attempted_ask()}
    />
  {/if}

  {#if result}
    <p class="text-sm" data-testid="drive-suggest-summary">{summary}</p>
    {#if result.suggestions.length > 0}
      <ul class="flex flex-col divide-y divide-border/60 rounded-md border border-border">
        {#each result.suggestions as s (s.file.id)}
          <li class="flex items-start gap-3 px-3 py-2.5 text-sm" data-testid="drive-suggestion">
            <input
              type="checkbox"
              class="mt-1 size-4 shrink-0"
              bind:checked={ticked[s.file.id]}
              aria-label={m.drive_archive_suggest_archive_item({ name: s.file.name })}
            />
            <div class="flex min-w-0 flex-col gap-0.5">
              <span class="flex min-w-0 flex-wrap items-baseline gap-x-2">
                <a
                  class="truncate font-medium hover:underline"
                  href={resolve(`/drive/file/${s.file.id}`)}
                  target="_blank"
                  rel="noopener noreferrer">{s.file.name}</a
                >
                <span class="text-xs text-muted-foreground"
                  >{m.drive_archive_suggest_meta({
                    where: where(s),
                    changed: shortWhen(s.file.updatedAt),
                    size: formatSize(s.file.size),
                  })}</span
                >
              </span>
              <span class="text-muted-foreground">{s.reason}</span>
            </div>
          </li>
        {/each}
      </ul>
      <div class="flex items-center gap-2">
        <Button
          size="sm"
          onclick={confirm}
          disabled={archiving || chosen.length === 0}
          data-testid="drive-suggest-confirm"
          >{chosen.length === 1
            ? m.drive_archive_suggest_confirm_one({ count: chosen.length })
            : m.drive_archive_suggest_confirm_many({ count: chosen.length })}</Button
        >
        <Button size="sm" variant="outline" onclick={onclose} disabled={archiving}>{m.drive_archive_suggest_keep_all()}</Button>
      </div>
    {/if}
  {/if}
</section>

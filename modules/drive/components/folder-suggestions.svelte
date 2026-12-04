<script lang="ts">
  import FolderInputIcon from '@lucide/svelte/icons/folder-input'
  import FolderPlusIcon from '@lucide/svelte/icons/folder-plus'
  import { onMount } from 'svelte'
  import { invalidateAll } from '$app/navigation'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import { driveApi, type FolderSuggestion, type NewFolderSuggestion } from '$lib/drive/api'
  import { driveShownError } from '$lib/drive/shown-error'
  import type { ShownError } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * "Suggested folders" (wish b6549cf1): loose files at the top of My drive, each with the
   * folder of the person's own the decision model thinks it belongs in. Accept moves it,
   * Dismiss drops the suggestion, Accept all moves every one shown. Nothing moves otherwise.
   * Same tools as the agent (drive.folder_suggestions_*, drive.folder_suggestion_*).
   * New folders: loose files no folder fits, grouped — "New folder: Travel costs — 6 files";
   * Accept makes the folder and moves them in.
   */

  let suggestions = $state<FolderSuggestion[]>([])
  let newFolders = $state<NewFolderSuggestion[]>([])
  const count = $derived(suggestions.length + newFolders.length)
  const allIds = $derived([...newFolders.map((s) => s.id), ...suggestions.map((s) => s.id)])
  let loaded = $state(false)
  let open = $state(false)
  let busy = $state(false)
  let error = $state<ShownError | null>(null)
  let notice = $state<string | null>(null)
  let attempted = $state<string>(m.drive_suggest_attempted_load())

  async function run(what: string, work: () => Promise<void>) {
    error = null
    notice = null
    attempted = what
    busy = true
    try {
      await work()
    } catch (err) {
      error = driveShownError(err)
    } finally {
      busy = false
    }
  }

  onMount(() => {
    void run(m.drive_suggest_attempted_load(), async () => {
      const out = await driveApi.folderSuggestions()
      suggestions = out.suggestions
      newFolders = out.newFolders
      loaded = true
    })
  })

  function refresh() {
    open = true
    void run(m.drive_suggest_attempted_refresh(), async () => {
      const out = await driveApi.refreshFolderSuggestions()
      suggestions = out.suggestions
      newFolders = out.newFolders
      const found =
        out.newFolders.length === 0
          ? ''
          : out.newFolders.length === 1
            ? m.drive_suggest_new_folders_found_one()
            : m.drive_suggest_new_folders_found_many({ count: out.newFolders.length })
      if (out.suggestions.length === 0 && found && out.considered === 0) notice = found
      else if (out.folders === 0) notice = m.drive_suggest_no_folders()
      else if (out.considered === 0) notice = m.drive_suggest_no_loose_files()
      else if (out.suggestions.length === 0 && !found)
        notice =
          out.considered === 1
            ? m.drive_suggest_none_fit_one()
            : m.drive_suggest_none_fit_many({ count: out.considered })
      else if (out.more)
        notice =
          out.considered === 1
            ? m.drive_suggest_looked_at_newest_one()
            : m.drive_suggest_looked_at_newest_many({ count: out.considered })
      else
        notice =
          out.considered === 1
            ? m.drive_suggest_looked_at_one()
            : m.drive_suggest_looked_at_many({ count: out.considered })
      if (found && notice !== found) notice = `${notice} ${found}`
    })
  }

  function accept(ids: string[]) {
    void run(m.drive_suggest_attempted_accept(), async () => {
      const out = await driveApi.acceptFolderSuggestions(ids)
      const done = new Set([...out.moved.map((x) => x.id), ...out.createdFolders.map((x) => x.id)])
      suggestions = suggestions.filter((s) => !done.has(s.id))
      newFolders = newFolders.filter((s) => !done.has(s.id))
      await invalidateAll()
      const failed = out.errors.map((e) => e.error).join(' ')
      const made = out.createdFolders.filter((c) => !c.reused).length
      const created = made === 0 ? '' : made === 1 ? `${m.drive_suggest_created_one()} ` : `${m.drive_suggest_created_many({ count: made })} `
      const moved =
        out.moved.length === 1 ? m.drive_suggest_moved_one() : m.drive_suggest_moved_many({ count: out.moved.length })
      notice = `${created}${moved}${failed ? ` ${failed}` : ''}`
    })
  }

  function dismiss(id: string) {
    void run(m.drive_suggest_attempted_dismiss(), async () => {
      const out = await driveApi.dismissFolderSuggestions([id])
      const gone = new Set(out.dismissed)
      suggestions = suggestions.filter((s) => !gone.has(s.id))
      newFolders = newFolders.filter((s) => !gone.has(s.id))
    })
  }
</script>

<section class="mx-4 mt-3 flex flex-col gap-2 rounded-lg border border-border bg-card px-4 py-3 sm:mx-6" aria-label={m.drive_suggest_title()} data-testid="drive-folder-suggestions">
  <div class="flex flex-wrap items-center gap-2 text-sm">
    <FolderInputIcon class="size-4 text-primary" aria-hidden="true" />
    <button type="button" class="font-medium" onclick={() => (open = !open)} aria-expanded={open} data-testid="drive-folder-suggestions-toggle">
      {loaded ? m.drive_suggest_title_count({ count }) : m.drive_suggest_title()}
    </button>
    <span class="flex-1"></span>
    {#if open && count > 1}
      <Button size="sm" onclick={() => accept(allIds)} disabled={busy} data-testid="drive-folder-suggestions-accept-all">{m.drive_suggest_accept_all()}</Button>
    {/if}
    <!-- Royal blue (the website's blue accent, --tone-blue): the feature is easy to miss otherwise (wish a8561995). -->
    <Button size="sm" class="bg-(--tone-blue) text-white hover:bg-(--tone-blue)/90" onclick={refresh} disabled={busy} data-testid="drive-folder-suggestions-refresh">
      {busy ? m.drive_suggest_working() : m.drive_suggest_sort()}
    </Button>
  </div>

  {#if error}
    <ErrorNotice class="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2" testid="drive-folder-suggestions-error" error={error.error} agent={error.agent} {attempted} />
  {/if}
  {#if notice}
    <p class="text-sm text-muted-foreground" role="status" data-testid="drive-folder-suggestions-notice">{notice}</p>
  {/if}

  {#if open}
    <p class="text-xs text-muted-foreground">
      {m.drive_suggest_explainer()}
    </p>
    {#if count > 0}
      <ul class="flex flex-col divide-y divide-border/60 rounded-md border border-border">
        {#each newFolders as s (s.id)}
          <li class="flex flex-wrap items-center gap-2 px-3 py-2 text-sm" data-testid="drive-new-folder-suggestion">
            <FolderPlusIcon class="size-4 shrink-0 text-primary" aria-hidden="true" />
            <span class="min-w-0 flex-1">
              <span class="font-medium" data-testid="drive-new-folder-suggestion-title">{m.drive_suggest_new_folder({ name: s.name })}</span>
              <span class="text-muted-foreground"> — {s.files.length === 1 ? m.drive_suggest_new_folder_files_one() : m.drive_suggest_new_folder_files_many({ count: s.files.length })} · {m.drive_suggest_new_folder_where({ path: m.drive_browser_my_drive() })}</span>
              <span class="block truncate text-xs text-muted-foreground">{s.files.map((f) => f.name).join(', ')}</span>
            </span>
            <Button size="sm" onclick={() => accept([s.id])} disabled={busy} data-testid="drive-new-folder-suggestion-accept">{m.drive_suggest_accept()}</Button>
            <Button size="sm" variant="ghost" onclick={() => dismiss(s.id)} disabled={busy} data-testid="drive-new-folder-suggestion-dismiss">{m.drive_suggest_dismiss()}</Button>
          </li>
        {/each}
        {#each suggestions as s (s.id)}
          <li class="flex flex-wrap items-center gap-2 px-3 py-2 text-sm" data-testid="drive-folder-suggestion">
            <span class="min-w-0 flex-1 truncate"><span class="font-medium">{s.file.name}</span> → {s.folderPath}</span>
            <Button size="sm" onclick={() => accept([s.id])} disabled={busy} data-testid="drive-folder-suggestion-accept">{m.drive_suggest_accept()}</Button>
            <Button size="sm" variant="ghost" onclick={() => dismiss(s.id)} disabled={busy} data-testid="drive-folder-suggestion-dismiss">{m.drive_suggest_dismiss()}</Button>
          </li>
        {/each}
      </ul>
    {/if}
  {/if}
</section>

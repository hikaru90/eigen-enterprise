<script lang="ts">
  import FolderInputIcon from '@lucide/svelte/icons/folder-input'
  import { onMount } from 'svelte'
  import { invalidateAll } from '$app/navigation'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import { driveApi, type FolderSuggestion } from '$lib/drive/api'
  import { driveShownError } from '$lib/drive/shown-error'
  import type { ShownError } from '$lib/errors/agent-report'

  /**
   * "Suggested folders" (wish b6549cf1): loose files at the top of My drive, each with the
   * folder of the person's own the decision model thinks it belongs in. Accept moves it,
   * Dismiss drops the suggestion, Accept all moves every one shown. Nothing moves otherwise.
   * Same tools as the agent (drive.folder_suggestions_*, drive.folder_suggestion_*).
   */

  let suggestions = $state<FolderSuggestion[]>([])
  let loaded = $state(false)
  let open = $state(false)
  let busy = $state(false)
  let error = $state<ShownError | null>(null)
  let notice = $state<string | null>(null)
  let attempted = $state('Loading folder suggestions')

  const files = (n: number) => `${n} file${n === 1 ? '' : 's'}`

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
    void run('Loading folder suggestions', async () => {
      suggestions = (await driveApi.folderSuggestions()).suggestions
      loaded = true
    })
  })

  function refresh() {
    open = true
    void run('Looking for folders for loose files', async () => {
      const out = await driveApi.refreshFolderSuggestions()
      suggestions = out.suggestions
      if (out.folders === 0) notice = 'You have no folders yet to sort into.'
      else if (out.considered === 0) notice = 'No loose files to sort.'
      else if (out.suggestions.length === 0) notice = `Looked at ${files(out.considered)}: none clearly belongs in one of your folders.`
      else notice = `Looked at ${files(out.considered)}${out.more ? ' (the newest; look again for the rest)' : ''}.`
    })
  }

  function accept(ids: string[]) {
    void run('Moving files into their suggested folders', async () => {
      const out = await driveApi.acceptFolderSuggestions(ids)
      const done = new Set(out.moved.map((m) => m.id))
      suggestions = suggestions.filter((s) => !done.has(s.id))
      await invalidateAll()
      const failed = out.errors.map((e) => e.error).join(' ')
      notice = `Moved ${files(out.moved.length)}.${failed ? ` ${failed}` : ''}`
    })
  }

  function dismiss(id: string) {
    void run('Dismissing a folder suggestion', async () => {
      const out = await driveApi.dismissFolderSuggestions([id])
      const gone = new Set(out.dismissed)
      suggestions = suggestions.filter((s) => !gone.has(s.id))
    })
  }
</script>

<section class="mx-4 mt-3 flex flex-col gap-2 rounded-lg border border-border bg-card px-4 py-3 sm:mx-6" aria-label="Suggested folders" data-testid="drive-folder-suggestions">
  <div class="flex flex-wrap items-center gap-2 text-sm">
    <FolderInputIcon class="size-4 text-primary" aria-hidden="true" />
    <button type="button" class="font-medium" onclick={() => (open = !open)} aria-expanded={open} data-testid="drive-folder-suggestions-toggle">
      Suggested folders{loaded ? ` (${suggestions.length})` : ''}
    </button>
    <span class="flex-1"></span>
    {#if open && suggestions.length > 1}
      <Button size="sm" onclick={() => accept(suggestions.map((s) => s.id))} disabled={busy} data-testid="drive-folder-suggestions-accept-all">Accept all</Button>
    {/if}
    <!-- Royal blue (the website's blue accent, --tone-blue): the feature is easy to miss otherwise (wish a8561995). -->
    <Button size="sm" class="bg-(--tone-blue) text-white hover:bg-(--tone-blue)/90" onclick={refresh} disabled={busy} data-testid="drive-folder-suggestions-refresh">
      {busy ? 'Working…' : 'Sort loose files'}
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
      The decision model compares each loose file’s name, type and date with your folders — not its content. Nothing moves until you accept.
    </p>
    {#if suggestions.length > 0}
      <ul class="flex flex-col divide-y divide-border/60 rounded-md border border-border">
        {#each suggestions as s (s.id)}
          <li class="flex flex-wrap items-center gap-2 px-3 py-2 text-sm" data-testid="drive-folder-suggestion">
            <span class="min-w-0 flex-1 truncate"><span class="font-medium">{s.file.name}</span> → {s.folderPath}</span>
            <Button size="sm" onclick={() => accept([s.id])} disabled={busy} data-testid="drive-folder-suggestion-accept">Accept</Button>
            <Button size="sm" variant="ghost" onclick={() => dismiss(s.id)} disabled={busy} data-testid="drive-folder-suggestion-dismiss">Dismiss</Button>
          </li>
        {/each}
      </ul>
    {/if}
  {/if}
</section>

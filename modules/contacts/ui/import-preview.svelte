<script lang="ts">
  import type { ContactVisibility, ImportPreview } from '../types'
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import type { AgentReport } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'
  import { CHANNEL_LABEL } from './labels'
  import VisibilityChoice from './visibility-choice.svelte'

  /**
   * Import, step 2: who would be added. New people are ticked (untick anyone
   * you don't want); people you already have — the same email — are listed
   * and never imported again or changed; rows that can't be imported say
   * why. Nothing is saved until “Import”.
   */
  let {
    preview,
    visibility,
    action = '?/import',
    error = null,
    agent = null,
  }: {
    preview: ImportPreview
    /** The importer's default for new contacts: what the import uses unless they change it here. */
    visibility: ContactVisibility
    action?: string
    error?: string | null
    /** The server's agent report for `error` ("Copy agent instructions"). */
    agent?: AgentReport | null
  } = $props()

  /** New rows you unticked. */
  let left = $state<number[]>([])

  const newRows = $derived(preview.rows.filter((r) => r.status === 'new'))
  const chosen = $derived(newRows.filter((r) => !left.includes(r.index)))
  const others = $derived(preview.rows.filter((r) => r.status !== 'new'))

  function toggle(index: number, on: boolean): void {
    left = on ? left.filter((i) => i !== index) : [...left, index]
  }
</script>

<div class="grid max-w-3xl gap-4" data-testid="import-preview">
  <p class="text-sm" role="status" data-testid="import-counts">
    {m.contacts_import_counts({
      fresh: preview.counts.new,
      duplicate: preview.counts.duplicate,
      invalid: preview.counts.invalid,
    })}
  </p>

  {#if newRows.length > 0}
    <ul class="divide-y divide-border rounded-lg border border-border" aria-label={m.contacts_import_new_people()}>
      {#each newRows as r (r.index)}
        {#if r.status === 'new'}
          <li class="flex items-start gap-3 px-4 py-2.5 text-sm" data-testid="import-new">
            <input
              type="checkbox"
              class="mt-1"
              id={`import-row-${r.index}`}
              checked={!left.includes(r.index)}
              onchange={(e) => toggle(r.index, (e.currentTarget as HTMLInputElement).checked)}
            />
            <label for={`import-row-${r.index}`} class="grid min-w-0 gap-0.5">
              <span class="font-medium">{r.contact.name}</span>
              {#if r.contact.organisation || r.contact.title}
                <span class="text-xs text-muted-foreground"
                  >{[r.contact.title, r.contact.organisation].filter(Boolean).join(' · ')}</span
                >
              {/if}
              {#if r.contact.channels.length > 0}
                <span class="truncate text-xs text-muted-foreground"
                  >{r.contact.channels
                    .map((c) => `${CHANNEL_LABEL[c.type]()}: ${c.value}`)
                    .join(' · ')}</span
                >
              {/if}
              {#if r.contact.tags.length > 0}<span class="text-xs text-muted-foreground"
                  >{m.contacts_import_tags({ tags: r.contact.tags.join(', ') })}</span
                >{/if}
              {#if r.contact.whyRelevant}<span class="line-clamp-2 text-xs text-muted-foreground"
                  >{m.contacts_import_why({ why: r.contact.whyRelevant })}</span
                >{/if}
            </label>
          </li>
        {/if}
      {/each}
    </ul>
  {/if}

  {#if others.length > 0}
    <ul class="grid gap-1.5 text-sm" aria-label={m.contacts_import_not_imported()} data-testid="import-not-imported">
      {#each others as r (r.index)}
        <li data-testid={`import-${r.status}`}>
          {#if r.status === 'duplicate'}
            <span class="font-medium">{r.contact.name}</span>
            <span class="text-muted-foreground">
              {#if r.existing}
                {m.contacts_import_dup_as({ email: r.email })}
                <a class="underline" href={resolve(`/m/email/people/${r.existing.id}`)}
                  >{r.existing.name}</a
                >{m.contacts_import_dup_as_after()}
              {:else}
                {m.contacts_import_dup_earlier({ email: r.email })}
              {/if}
            </span>
          {:else if r.status === 'invalid'}
            <span class="font-medium"
              >{r.name
                ? m.contacts_import_row_named({ n: r.index + 1, name: r.name })
                : m.drive_sheet_row_label({ n: r.index + 1 })}</span
            >
            <span class="text-destructive">— {r.error}</span>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}

  <form method="POST" {action} use:enhance class="grid gap-3" data-testid="import-confirm-form">
    <input
      type="hidden"
      name="candidates"
      value={JSON.stringify(chosen.map((r) => r.contact))}
      data-testid="import-chosen"
    />
    <VisibilityChoice initial={visibility} plural testid="import-visibility" />
    {#if error}<ErrorNotice {error} {agent} attempted={m.contacts_attempted_import()} />{/if}
    <div class="flex flex-wrap gap-2">
      <Button type="submit" disabled={chosen.length === 0} data-testid="import-confirm"
        >{chosen.length === 1
          ? m.contacts_import_confirm_one({ count: chosen.length })
          : m.contacts_import_confirm_other({ count: chosen.length })}</Button
      >
      <Button variant="ghost" href={resolve('/m/email/people/import')}>{m.contacts_import_start_over()}</Button>
    </div>
  </form>
</div>

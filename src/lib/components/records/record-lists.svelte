<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- hrefs arrive in the view model, already resolved by the module (or mailto:/tel:/external) */
  import { m } from '$lib/paraglide/messages.js'
  import OptionLabel from './option-label.svelte'
  import type { RecordListEntry } from './types'

  /** The lists (pipelines) a record sits in, each with the record's stage there (the record page's Lists tab). */
  let { entries, empty }: { entries: RecordListEntry[]; empty?: string } = $props()
</script>

{#if entries.length}
  <ul class="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card" data-testid="record-lists">
    {#each entries as entry (entry.id)}
      <li class="flex items-center gap-3 px-3.5 py-2.5 text-sm" data-testid="record-list-entry">
        {#if entry.href}
          <a class="min-w-0 flex-1 truncate font-medium hover:underline" href={entry.href}>{entry.title}</a>
        {:else}
          <span class="min-w-0 flex-1 truncate font-medium">{entry.title}</span>
        {/if}
        {#if entry.stage}
          <span class="flex max-w-1/2 min-w-0 items-center"><OptionLabel {...entry.stage} /></span>
        {/if}
      </li>
    {/each}
  </ul>
{:else}
  <p class="text-sm text-muted-foreground" data-testid="record-lists-empty">{empty ?? m.records_lists_empty()}</p>
{/if}

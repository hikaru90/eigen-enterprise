<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- hrefs come from the page, built on resolve('/m/email/inbox') */
  import type { DraftListItem } from '../view'
  import type { SubmitFunction } from '@sveltejs/kit'
  import Paperclip from '@lucide/svelte/icons/paperclip'
  import Trash2 from '@lucide/svelte/icons/trash-2'
  import { enhance } from '$app/forms'
  import { Button } from '$lib/components/ui/button'
  import { m } from '$lib/paraglide/messages.js'
  import { shortWhen } from './display'

  /** A mailbox's drafts, last changed first: open one to go on writing, or delete it. */
  let {
    drafts,
    selectedId,
    href,
    submit,
    now = new Date(),
  }: {
    drafts: DraftListItem[]
    selectedId: string | null
    href: (draft: DraftListItem) => string
    submit: SubmitFunction
    now?: Date
  } = $props()
</script>

{#if drafts.length === 0}
  <p class="px-4 py-6 text-sm text-muted-foreground" data-testid="drafts-empty">{m.email_drafts_empty()}</p>
{:else}
  <ul class="divide-y divide-border" aria-label={m.email_drafts()} data-testid="drafts-list">
    {#each drafts as d (d.id)}
      <li class="flex items-start {selectedId === d.id ? 'bg-muted' : ''}">
        <a
          href={href(d)}
          aria-current={selectedId === d.id ? 'true' : undefined}
          data-testid={`draft-${d.id}`}
          class="grid min-w-0 flex-1 grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 py-2.5 pr-2 pl-4 outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset"
        >
          <span class="truncate text-sm">{d.to.trim() || m.email_draft_no_recipient()}</span>
          <span class="flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
            {#if d.hasAttachments}<Paperclip class="size-3.5" aria-hidden="true" /><span class="sr-only"
                >{m.email_inbox_item_has_attachments()}&nbsp;</span
              >{/if}
            <time datetime={d.updatedAt}>{shortWhen(d.updatedAt, now)}</time>
          </span>
          <span class="col-span-2 truncate text-sm text-foreground/90">{d.subject || m.email_inbox_no_subject()}</span>
          <span class="col-span-2 truncate text-xs text-muted-foreground">{d.snippet}</span>
          {#if d.origin === 'ai'}
            <span class="col-span-2 mt-1"
              ><span class="rounded-full border border-border px-1.5 py-px text-xs" data-testid="draft-ai-badge"
                >{m.email_draft_by_ai()}</span
              ></span
            >
          {/if}
        </a>
        <form
          method="POST"
          action="?/deleteDraft"
          class="pt-2 pr-2"
          use:enhance={(input) => {
            if (!confirm(m.email_draft_delete_confirm())) return input.cancel()
            return submit(input)
          }}
        >
          <input type="hidden" name="draftId" value={d.id} />
          <input type="hidden" name="draftVersion" value={d.version} />
          <Button
            variant="ghost"
            size="icon"
            type="submit"
            class="text-muted-foreground"
            aria-label={m.email_draft_delete({ subject: d.subject || m.email_inbox_no_subject() })}
            ><Trash2 class="size-4" aria-hidden="true" /></Button
          >
        </form>
      </li>
    {/each}
  </ul>
{/if}

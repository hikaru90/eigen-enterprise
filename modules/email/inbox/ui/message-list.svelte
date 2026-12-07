<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- hrefs come from the page, built on resolve('/m/email/inbox') */
  import type { LabelView, MessageListItem } from '../view'
  import Paperclip from '@lucide/svelte/icons/paperclip'
  import Star from '@lucide/svelte/icons/star'
  import { m } from '$lib/paraglide/messages.js'
  import { labelDot, personLabel, shortWhen } from './display'

  /**
   * One folder's mail, newest first. Opening goes through `onopen` (the page
   * marks the mail read with an explicit POST, then navigates); a modified
   * click (new tab) is left to the browser.
   */
  let {
    messages,
    labels = [],
    selectedId,
    label,
    empty,
    href,
    onopen,
    now = new Date(),
  }: {
    messages: MessageListItem[]
    /** The mailbox's labels, to name the ones on each mail (an id no longer among them is not shown). */
    labels?: LabelView[]
    selectedId: string | null
    label: string
    empty: string
    href: (id: string) => string
    onopen: (item: MessageListItem, event: MouseEvent) => void
    now?: Date
  } = $props()

  const labelById = $derived(new Map(labels.map((l) => [l.id, l])))

  function click(item: MessageListItem, event: MouseEvent) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    onopen(item, event)
  }
</script>

{#if messages.length === 0}
  <p class="px-4 py-6 text-sm text-muted-foreground" data-testid="inbox-list-empty">{empty}</p>
{:else}
  <ul class="divide-y divide-border" aria-label={label} data-testid="inbox-list">
    {#each messages as msg (msg.id)}
      <li>
        <a
          href={href(msg.id)}
          onclick={(e) => click(msg, e)}
          aria-current={selectedId === msg.id ? 'true' : undefined}
          data-testid={`inbox-item-${msg.id}`}
          data-unread={msg.unread}
          class="grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 px-4 py-2.5 outline-none hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset {selectedId ===
          msg.id
            ? 'bg-muted'
            : ''}"
        >
          <span class="flex min-w-0 items-center gap-1.5 text-sm {msg.unread ? 'font-semibold' : ''}">
            {#if msg.unread}<span class="size-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true"></span><span class="sr-only">{m.email_inbox_item_unread()}&nbsp;</span>{/if}
            <span class="truncate">{personLabel(msg.from)}</span>
            {#if msg.needsAction}<span
                class="shrink-0 rounded-full border border-border px-1.5 text-[11px] font-medium text-foreground/80"
                data-testid="inbox-item-action">{m.email_inbox_item_action()}</span
              >{/if}
          </span>
          <span class="flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
            {#if msg.hasAttachments}<Paperclip class="size-3.5" aria-hidden="true" /><span class="sr-only">{m.email_inbox_item_has_attachments()}&nbsp;</span>{/if}
            {#if msg.starred}<Star class="size-3.5 fill-current text-amber-500 dark:text-(--tone-yellow)" aria-hidden="true" /><span class="sr-only">{m.email_inbox_item_starred()}&nbsp;</span>{/if}
            <time datetime={msg.receivedAt}>{shortWhen(msg.receivedAt, now)}</time>
          </span>
          <span class="col-span-2 truncate text-sm {msg.unread ? 'font-medium text-foreground' : 'text-foreground/90'}">{msg.subject || m.email_inbox_no_subject()}</span>
          <span class="col-span-2 truncate text-xs text-muted-foreground">{msg.snippet}</span>
          {#if msg.labelIds.some((id) => labelById.has(id))}
            <span class="col-span-2 mt-1 flex flex-wrap gap-1">
              {#each msg.labelIds as id (id)}
                {@const l = labelById.get(id)}
                {#if l}
                  <span class="inline-flex items-center gap-1 rounded-full border border-border px-1.5 py-px text-xs text-foreground/80" data-testid="inbox-item-label"
                    ><span class="size-1.5 rounded-full" style:background={labelDot(l.color)} aria-hidden="true"></span>{l.name}</span
                  >
                {/if}
              {/each}
            </span>
          {/if}
        </a>
      </li>
    {/each}
  </ul>
{/if}

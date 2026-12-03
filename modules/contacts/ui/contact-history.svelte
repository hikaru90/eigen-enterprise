<script lang="ts">
  import type { FollowUpStep, HistoryItem } from '../types'
  import { m } from '$lib/paraglide/messages.js'
  import { HISTORY_MAIL_LIMIT } from '../types'
  import { relativeDays } from './labels'

  /**
   * "Kontaktverlauf": everything with this person, newest first — logged
   * contacts (how it went, the follow-up it answered, the one it set), mail
   * with their addresses from the mailboxes you read (and, for the owner and
   * admins, what the company sent them), and when they were added.
   */
  let { items, today, hasEmail }: { items: readonly HistoryItem[]; today: string; hasEmail: boolean } = $props()

  const days = (day: string) => Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)
  const stepText = (s: FollowUpStep) => [s.on, s.step].filter(Boolean).join(': ')

  function mailLabel(i: Extract<HistoryItem, { kind: 'mail' }>): string {
    if (i.via.kind === 'company') return m.contacts_history_company_mail({ status: i.via.status.replaceAll('_', ' ') })
    return i.direction === 'sent'
      ? m.contacts_history_mail_to({ address: i.via.address })
      : m.contacts_history_mail_from({ address: i.via.address })
  }
</script>

<div class="grid gap-2" data-testid="contact-history">
  <p class="text-xs text-muted-foreground">
    {#if hasEmail}
      {m.contacts_history_mail_hint({ limit: HISTORY_MAIL_LIMIT })}
    {:else}
      {m.contacts_history_no_email()}
    {/if}
  </p>
  <ol class="divide-y divide-border rounded-lg border border-border" aria-label={m.contacts_history_title()}>
    {#each items as item (`${item.kind}:${item.id}`)}
      <li class="grid gap-1 px-4 py-3 text-sm sm:grid-cols-[8.5rem_1fr] sm:gap-4" data-testid="history-item" data-kind={item.kind}>
        <time class="text-xs text-muted-foreground" datetime={item.day}>
          {item.day}<span class="block">{relativeDays(days(item.day))}</span>
        </time>
        <div class="grid min-w-0 gap-1">
          {#if item.kind === 'logged'}
            <p class="font-medium">
              {m.contacts_history_in_touch()}
              <span class="font-normal text-muted-foreground">{m.contacts_history_logged_by({ name: item.by })}</span>
            </p>
            {#if item.note}<p class="whitespace-pre-line">{item.note}</p>{/if}
            {#if item.answered}<p class="text-xs text-muted-foreground">{m.contacts_history_answered({ step: stepText(item.answered) })}</p>{/if}
            <p class="text-xs text-muted-foreground">{item.next ? m.contacts_history_next({ step: stepText(item.next) }) : m.contacts_history_nothing_next()}</p>
          {:else if item.kind === 'mail'}
            <p class="text-xs text-muted-foreground">{mailLabel(item)}</p>
            <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- Email’s own links (Inbox reader, Logs), built on the server -->
            <a class="truncate font-medium hover:underline" href={item.href}>{item.subject || m.contacts_history_no_subject()}</a>
            {#if item.snippet}<p class="line-clamp-2 text-muted-foreground">{item.snippet}</p>{/if}
          {:else}
            <p class="text-muted-foreground">{m.contacts_history_added_by({ name: item.by })}</p>
          {/if}
        </div>
      </li>
    {/each}
  </ol>
</div>

<script lang="ts">
  import { resolve } from '$app/paths'
  import MessageStatus from '$lib/components/email/message-status.svelte'
  import SectionHeader from '$lib/components/page/section-header.svelte'
  import { Button } from '$lib/components/ui/button'
  import { m } from '$lib/paraglide/messages.js'
  import { SOURCE_LABEL } from '../../../../modules/email/platform/status'

  type Row = {
    id: string
    to: string
    subject: string
    status: string
    source: string
    scheduledAt: string | null
    createdAt: string
  }

  /**
   * One kind of company mail (transactional or marketing): what waits to go out, and what went out. Was the
   * Company mail page's body until 2026-11-16; both Transactional mail and Marketing mail › Sent show it now.
   */
  let {
    connected,
    pending,
    sent,
    pendingEmpty,
    sentEmpty,
  }: { connected: boolean; pending: Row[]; sent: Row[]; pendingEmpty: string; sentEmpty: string } = $props()

  const when = (iso: string) =>
    new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
</script>

{#snippet list(rows: Row[], empty: string, testid: string, isPending: boolean)}
  {#if rows.length === 0}
    <p class="mt-3 text-sm text-muted-foreground" data-testid={`${testid}-empty`}>{empty}</p>
  {:else}
    <ul class="mt-3 divide-y divide-border rounded-lg border border-border" data-testid={testid}>
      {#each rows as row (row.id)}
        <li>
          <a
            class="flex items-center gap-3 px-4 py-2.5 hover:bg-muted/50"
            href={resolve(`/m/email/logs/${row.id}`)}
          >
            <span class="min-w-0 flex-1">
              <span class="block truncate text-sm">{row.subject}</span>
              <span class="block truncate text-xs text-muted-foreground"
                >{m.email_inbox_outbox_to({ to: row.to })} · {SOURCE_LABEL[row.source] ?? row.source} · {isPending && row.scheduledAt
                  ? m.email_inbox_outbox_for({ when: when(row.scheduledAt) })
                  : when(row.createdAt)}</span
              >
            </span>
            <MessageStatus status={row.status} />
          </a>
        </li>
      {/each}
    </ul>
  {/if}
{/snippet}

{#if !connected}
  <div class="rounded-lg border border-border px-4 py-4 text-sm" data-testid="email-not-connected">
    <p>{m.email_inbox_outbox_not_connected()}</p>
    <Button class="mt-3" size="sm" href="/m/email/setup" data-testid="email-go-setup">{m.email_inbox_outbox_set_up()}</Button>
  </div>
{:else}
  <div class="flex flex-col gap-8">
    <section>
      <SectionHeader
        title={m.email_inbox_outbox_pending()}
        description={m.email_inbox_outbox_pending_line()}
        testid="email-pending-header"
      />
      {@render list(pending, pendingEmpty, 'email-pending', true)}
    </section>
    <section>
      <SectionHeader title={m.email_inbox_folder_sent()} testid="email-sent-header">
        {#snippet actions()}
          <a
            class="text-[13px] text-muted-foreground underline-offset-4 hover:underline"
            href={resolve('/m/email/logs')}>{m.email_inbox_outbox_all_mail()}</a
          >
        {/snippet}
      </SectionHeader>
      {@render list(sent, sentEmpty, 'email-sent', false)}
    </section>
  </div>
{/if}

<script lang="ts">
  import { SearchField } from '$lib/components/ui/search-field'
  import type { PageProps } from './$types'
  /* eslint-disable svelte/no-navigation-without-resolve -- the filter/paging links carry a query string on resolve('/m/email/logs') */
  import { resolve } from '$app/paths'
  import MessageStatus from '$lib/components/email/message-status.svelte'
  import QueueStatus from '$lib/components/email/queue-status.svelte'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import SectionHeader from '$lib/components/page/section-header.svelte'
  import { Button } from '$lib/components/ui/button'
  import { docTitle } from '$lib/shell/title'
  import { nextSort, sortRows, type SortState } from '$lib/table/sort'
  import SortableHead from '$lib/table/sortable-head.svelte'
  import { MESSAGE_STATUSES } from '../../../../../lib/core-modules/email/platform/status'
  import { sourceLabel, statusLabel } from '$lib/components/email/status-labels'
  import { m } from '$lib/paraglide/messages.js'

  let { data, form }: PageProps = $props()
  const queueError = $derived(shownErrorOf(form && form.action === 'queue' ? form : null))
  const base = resolve('/m/email/logs')
  const olderHref = $derived(
    `${base}?` +
      [
        ['status', data.filter.status],
        ['q', data.filter.q],
        ['before', data.older ?? ''],
      ]
        .filter(([, v]) => v)
        .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
        .join('&'),
  )
  type ColKey = 'to' | 'subject' | 'from' | 'source' | 'status' | 'when'
  let sort = $state<SortState<ColKey>>(null)
  const sortBy = (key: ColKey) => (sort = nextSort(sort, key))
  const rows = $derived(
    sortRows(data.messages, sort, {
      to: (row) => row.to,
      subject: (row) => row.subject,
      from: (row) => row.from,
      source: (row) => sourceLabel(row.source),
      status: (row) => statusLabel(row.status),
      when: (row) =>
        new Date(row.scheduledAt && row.status === 'scheduled' ? row.scheduledAt : row.createdAt),
    }),
  )
  const when = (iso: string) =>
    new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
</script>

<svelte:head><title>{docTitle(m.email_logs_title(), m.wish_area_email())}</title></svelte:head>

<SectionHeader
  title={m.email_logs_title()}
  description={m.email_logs_description()}
/>

<QueueStatus queue={data.queue} isAdmin={data.email.isAdmin} error={queueError} />

<form
  method="GET"
  action={base}
  class="mt-5 flex flex-wrap items-center gap-2"
  data-testid="logs-filter"
>
  <SearchField
    name="q"
    value={data.filter.q}
    placeholder={m.email_logs_search_placeholder()}
    aria-label={m.email_logs_search_placeholder()}
    containerClass="w-64"
  />
  <label class="sr-only" for="logs-status">{m.contribute_status_label()}</label>
  <select
    id="logs-status"
    name="status"
    class="h-9 rounded-md border border-input bg-transparent px-2 text-sm"
  >
    <option value="" selected={data.filter.status === ''}>{m.email_logs_all_statuses()}</option>
    {#each MESSAGE_STATUSES as s (s)}<option value={s} selected={data.filter.status === s}
        >{statusLabel(s)}</option
      >{/each}
  </select>
  <Button type="submit" variant="outline">{m.email_logs_filter()}</Button>
  {#if data.filter.q || data.filter.status}<a
      class="type-body text-muted-foreground hover:text-foreground"
      href={base}>{m.email_logs_clear()}</a
    >{/if}
</form>

{#if data.messages.length === 0}
  <p class="mt-6 text-sm text-muted-foreground" data-testid="logs-empty">
    {data.filter.q || data.filter.status ? m.email_logs_no_match() : m.email_setup_nothing_sent()}
  </p>
{:else}
  <div class="mt-5 overflow-x-auto rounded-lg border border-border">
    <table class="w-full min-w-[48rem] text-left text-sm" data-testid="logs-table">
      <thead class="border-b border-border text-xs text-muted-foreground">
        <tr>
          <SortableHead label={m.email_logs_recipient()} sortKey="to" {sort} class="px-4 py-2.5" onsort={sortBy} />
          <SortableHead
            label={m.email_subject()}
            sortKey="subject"
            {sort}
            class="px-4 py-2.5"
            onsort={sortBy}
          />
          <SortableHead label={m.email_from()} sortKey="from" {sort} class="px-4 py-2.5" onsort={sortBy} />
          <SortableHead
            label={m.email_sent_by()}
            sortKey="source"
            {sort}
            class="px-4 py-2.5"
            onsort={sortBy}
          />
          <SortableHead
            label={m.contribute_status_label()}
            sortKey="status"
            {sort}
            class="px-4 py-2.5"
            onsort={sortBy}
          />
          <SortableHead label={m.email_logs_when()} sortKey="when" {sort} class="px-4 py-2.5" onsort={sortBy} />
        </tr>
      </thead>
      <tbody class="divide-y divide-border">
        {#each rows as row (row.id)}
          <tr class="hover:bg-muted/50" data-testid="log-row">
            <td class="max-w-56 truncate px-4 py-2.5">
              <a class="hover:underline" href={resolve(`/m/email/logs/${row.id}`)}>{row.to}</a>
            </td>
            <td class="max-w-72 truncate px-4 py-2.5">{row.subject}</td>
            <td class="max-w-48 truncate px-4 py-2.5 text-muted-foreground">{row.from}</td>
            <td class="px-4 py-2.5 text-muted-foreground"
              >{sourceLabel(row.source)}{row.apiKeyName ? ` · ${row.apiKeyName}` : ''}</td
            >
            <td class="px-4 py-2.5"><MessageStatus status={row.status} /></td>
            <td class="px-4 py-2.5 whitespace-nowrap text-muted-foreground"
              >{when(row.scheduledAt && row.status === 'scheduled' ? row.scheduledAt : row.createdAt)}</td
            >
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
  {#if data.older}
    <a
      class="mt-3 flex w-fit items-center type-body text-muted-foreground hover:text-foreground"
      href={olderHref}>{m.email_logs_older()}</a
    >
  {/if}
{/if}

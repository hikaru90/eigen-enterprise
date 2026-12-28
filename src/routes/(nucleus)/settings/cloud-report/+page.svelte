<script lang="ts">
  import type { PageProps } from './$types'
  import Cloud from '@lucide/svelte/icons/cloud'
  import { reportRows } from '$lib/cloud-report/fields'
  import SettingsHeader from '$lib/components/settings/settings-header.svelte'
  import { Button } from '$lib/components/ui/button'
  import * as Empty from '$lib/components/ui/empty'
  import * as Item from '$lib/components/ui/item'
  import { Text } from '$lib/components/ui/typography'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'

  /**
   * Settings → What eigenEnterprise Cloud sees: every field of the last report that left this server, in plain
   * words with its actual values, when it was sent, and the report itself exactly as sent. A client of
   * kernel.cloud_report.
   */
  let { data }: PageProps = $props()
  const view = $derived(data.cloudReport)

  const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  const number = (n: number) => n.toLocaleString()
  const host = (origin: string | null) => (origin ? new URL(origin).host : '')
  const rows = $derived(view.report ? reportRows(view.report, { when, number }) : [])

  let showRaw = $state(false)
</script>

<svelte:head>
  <title>{docTitle(m.cloud_report_title(), m.settings_title())}</title>
</svelte:head>

<div class="flex min-w-0 flex-col gap-6" data-testid="cloud-report" data-state={view.state}>
  <SettingsHeader title={m.cloud_report_title()} description={m.cloud_report_lead()} testid="cloud-report-header" />

  {#if view.state === 'not_hosted'}
    <Empty.Root data-testid="cloud-report-not-hosted">
      <Empty.Header>
        <Empty.Media variant="icon"><Cloud /></Empty.Media>
        <Empty.Title>{m.cloud_report_not_hosted_title()}</Empty.Title>
        <Empty.Description>{m.cloud_report_not_hosted_body()}</Empty.Description>
      </Empty.Header>
    </Empty.Root>
  {:else if view.state === 'not_sent_yet'}
    <Empty.Root data-testid="cloud-report-not-sent">
      <Empty.Header>
        <Empty.Media variant="icon"><Cloud /></Empty.Media>
        <Empty.Title>{m.cloud_report_not_sent_title()}</Empty.Title>
        <Empty.Description>{m.cloud_report_not_sent_body({ host: host(view.controlPlane) })}</Empty.Description>
      </Empty.Header>
    </Empty.Root>
  {:else}
    <Text as="p" tone="muted" data-testid="cloud-report-sent-at">
      {m.cloud_report_sent_at({ when: when(view.sentAt ?? ''), host: host(view.controlPlane) })}
    </Text>
    <Item.Group data-testid="cloud-report-fields">
      {#each rows as row (row.key)}
        <Item.Root variant="outline" data-testid="cloud-report-field" data-field={row.key}>
          <Item.Content>
            <Item.Title>{row.label}</Item.Title>
            {#each row.lines as line, i (i)}
              <Item.Description class="line-clamp-none break-words">{line}</Item.Description>
            {/each}
          </Item.Content>
        </Item.Root>
      {/each}
    </Item.Group>
    <Text as="p" data-testid="cloud-report-nothing-else">{m.cloud_report_nothing_else()}</Text>
    <div class="flex flex-col items-start gap-3">
      <Button variant="outline" aria-expanded={showRaw} data-testid="cloud-report-raw-toggle" onclick={() => (showRaw = !showRaw)}>
        {showRaw ? m.cloud_report_hide_raw() : m.cloud_report_show_raw()}
      </Button>
      {#if showRaw}
        <Text as="div" size="mono" class="w-full overflow-x-auto rounded-lg bg-muted p-4 break-all whitespace-pre-wrap" data-testid="cloud-report-raw"
          >{JSON.stringify(view.report, null, 2)}</Text
        >
      {/if}
    </div>
  {/if}
</div>

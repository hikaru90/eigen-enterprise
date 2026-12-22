<script lang="ts">
  import type { PageProps } from './$types'
  import ArrowLeft from '@lucide/svelte/icons/arrow-left'
  import { resolve } from '$app/paths'
  import OutEditor from '$lib/components/invoices/out-editor.svelte'
  import type { Outcome } from '$lib/components/invoices/outcome'
  import { Button } from '$lib/components/ui/button'
  import { Heading, Text } from '$lib/components/ui/typography'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'

  let { data, form }: PageProps = $props()
</script>

<svelte:head><title>{docTitle(m.invoices_new(), m.invoices_title())}</title></svelte:head>

<div class="@container flex min-w-0 flex-col gap-6" data-testid="invoice-new">
  <div class="flex items-center"><Button variant="ghost" href={resolve('/ledger/invoices') + '?tab=out'}><ArrowLeft />{m.invoices_back()}</Button></div>
  <Heading level={2}>{m.invoices_new()}</Heading>
  {#if !data.settings.seller}
    <div class="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4" data-testid="invoice-setup">
      <Text as="p">{m.invoices_setup_needed()}</Text>
      <Button variant="outline" href={resolve('/ledger/invoices/settings')}>{m.invoices_setup_open()}</Button>
    </div>
  {/if}
  <OutEditor initial={data.draft} settings={data.settings} today={data.today} outcome={(form ?? null) as Outcome | null} />
</div>

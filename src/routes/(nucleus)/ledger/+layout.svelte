<script lang="ts">
  import { page } from '$app/state'
  import CompanyHeader from '$lib/components/page/company-header.svelte'
  import PageFrame from '$lib/components/page/page-frame.svelte'
  import PillTabs from '$lib/components/page/pill-tabs.svelte'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * The business ledger (Geschäftsbuch) is a Company section: its pages wear the Company header with
   * the ledger tab current. Its parts: the invoices (owner and admins) and the archive (every member).
   */
  let { data, children } = $props()
  const tabs = $derived([
    ...(data.shell?.capabilities?.['ledger.manage'] ? [{ id: 'invoices', label: m.ledger_tab_invoices(), href: '/ledger/invoices' }] : []),
    { id: 'archive', label: m.ledger_tab_archive(), href: '/ledger/archive' },
  ])
</script>

<PageFrame testid="ledger-frame">
  <CompanyHeader capabilities={data.shell?.capabilities ?? null} current="ledger" />
  <div class="mt-8 flex min-w-0 flex-col gap-6">
    {#if tabs.length > 1}
      <div class="flex items-center">
        <PillTabs {tabs} current={page.url.pathname.startsWith('/ledger/invoices') ? 'invoices' : 'archive'} label={m.nav_company_ledger()} testId="ledger-tabs" />
      </div>
    {/if}
    {@render children()}
  </div>
</PageFrame>

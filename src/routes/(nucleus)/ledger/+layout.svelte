<script lang="ts">
  import CompanyHeader from '$lib/components/page/company-header.svelte'
  import PageFrame from '$lib/components/page/page-frame.svelte'

  /**
   * The business ledger (Geschäftsbuch) is a Company section: its pages wear the Company header with
   * the ledger tab current. The archive is its first part; the journal comes later.
   */
  let { data, children } = $props()
</script>

<PageFrame testid="ledger-frame">
  <CompanyHeader capabilities={data.shell?.capabilities ?? null} current="ledger" />
  <div class="mt-8 min-w-0">
    {@render children()}
  </div>
</PageFrame>

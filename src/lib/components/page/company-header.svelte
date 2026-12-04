<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { Capabilities } from '$lib/access/capabilities'
  import { m } from '$lib/paraglide/messages.js'
  import { companySections } from '$lib/shell/company-nav'
  import PageHeader from './page-header.svelte'

  /**
   * The Company area's one header (Contribute 0e10c045, d432ec2c, 8a2ddc1d): the title
   * "Company" with its sections as tabs — Company, Members & invites, Org chart,
   * AI Co-workers, Brand — only the ones this person may open. Settings' layout wears it on
   * /settings/company, /settings/members and /settings/org; the AI Co-workers and Brand pages
   * (their own addresses, /coworkers and /brand) wear it too, so all five read as one area.
   */
  let {
    capabilities,
    current,
    description,
    actions,
  }: {
    /** null outside the signed-in shell: no tabs (a page never offers one that answers 403). */
    capabilities: Capabilities | null
    current: string | null
    description?: string | null
    actions?: Snippet
  } = $props()

  const tabs = $derived((capabilities ? companySections(capabilities) : []).map((s) => ({ id: s.id, label: s.name, href: s.href })))
</script>

<PageHeader
  title={m.nav_company()}
  part="company"
  {tabs}
  {current}
  {description}
  {actions}
  navLabel={m.nav_company_sections()}
  navTestId="company-nav"
  tabTestId={(id) => `company-nav-${id}`}
>
  {#snippet info()}
    <p>{m.nav_company_info()}</p>
  {/snippet}
</PageHeader>

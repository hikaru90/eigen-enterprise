<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { Capabilities } from '$lib/access/capabilities'
  import { m } from '$lib/paraglide/messages.js'
  import { companySections } from '$lib/shell/company-nav'
  import PageHeader from './page-header.svelte'

  /**
   * The Company area's one header (Contribute 0e10c045, d432ec2c): the title
   * "Company" with its sections as tabs — Company, Members & invites, Org chart,
   * AI Co-workers, Company brain — only the ones this person may open. Settings' layout wears it on
   * /settings/company, /settings/members and /settings/org; the AI Co-workers pages
   * (their own address, /coworkers) wear it too, so they read as one area.
   *
   * Brand left Company (wish 2f3e5c60), but the released Brand module's pages ask for this header with
   * `current="brand"`: they get Brand's own title, without Company's sections; Brand draws its tabs itself.
   */
  let {
    capabilities,
    current,
    description,
    actions,
    status,
  }: {
    /** null outside the signed-in shell: no tabs (a page never offers one that answers 403). */
    capabilities: Capabilities | null
    current: string | null
    description?: string | null
    actions?: Snippet
    /** A section's own status pill (the company brain: Memory active or not). */
    status?: { label: string; on: boolean } | null
    /** @deprecated Not shown since 2026-12-22 (no "?" next to titles); accepted so existing modules keep building. */
    info?: Snippet
  } = $props()

  const tabs = $derived(
    (capabilities ? companySections(capabilities) : []).map((s) => ({
      id: s.id,
      label: s.name,
      href: s.href,
    })),
  )
</script>

{#if current === 'brand'}
  <PageHeader title={m.nav_company_brand()} part="brand" {description} {actions} {status} />
{:else}
  <PageHeader
    title={m.nav_company()}
    part="company"
    {tabs}
    {current}
    {description}
    {actions}
    {status}
    navLabel={m.nav_company_sections()}
    navTestId="company-nav"
    tabTestId={(id) => `company-nav-${id}`}
  />
{/if}

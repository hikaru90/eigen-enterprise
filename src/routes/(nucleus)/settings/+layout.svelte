<script lang="ts">
  import { page } from '$app/state'
  import CompanyHeader from '$lib/components/page/company-header.svelte'
  import PageFrame from '$lib/components/page/page-frame.svelte'
  import PageHeader from '$lib/components/page/page-header.svelte'
  import { m } from '$lib/paraglide/messages.js'
  import { currentCompanySection } from '$lib/shell/company-nav'
  import { currentSettingsSection, settingsSections } from '$lib/shell/settings-nav'

  /**
   * Settings inside the shell: the one page header with the company-wide
   * sections as tabs below it (rule 3) — only the ones this person may open
   * (the shell's capability set). The Company area (Contribute 0e10c045) keeps
   * its pages here but has its own header and tabs — the sidebar's Company entry
   * (CompanyHeader, also worn by the AI Co-workers and Brand pages).
   * Pages outside those sections render bare.
   */
  let { data, children } = $props()

  const settingsTabs = $derived(
    data.shell
      ? settingsSections(data.shell.capabilities, { hosted: data.shell.hosted }).map((s) => ({ id: s.id, label: s.name, href: s.href }))
      : [],
  )
  const current = $derived(currentSettingsSection(page.url.pathname))
  const companyCurrent = $derived(currentCompanySection(page.url.pathname))
</script>

{#if companyCurrent}
  <PageFrame testid="company-frame">
    <CompanyHeader capabilities={data.shell?.capabilities ?? null} current={companyCurrent} />
    <div class="mt-8 min-w-0">
      {@render children()}
    </div>
  </PageFrame>
{:else if current}
  <PageFrame testid="settings-frame">
    <PageHeader
      title={m.settings_title()}
      part="settings"
      tabs={settingsTabs}
      {current}
      navLabel={m.settings_sections()}
      navTestId="settings-nav"
      tabTestId={(id) => `settings-nav-${id}`}
    >
      {#snippet info()}
        <p>{m.settings_info()}</p>
      {/snippet}
    </PageHeader>
    <div class="mt-8 min-w-0">
      {@render children()}
    </div>
  </PageFrame>
{:else}
  {@render children()}
{/if}

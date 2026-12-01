<script lang="ts">
  import { page } from '$app/state'
  import PageFrame from '$lib/components/page/page-frame.svelte'
  import PageHeader from '$lib/components/page/page-header.svelte'
  import { companySections, currentCompanySection } from '$lib/shell/company-nav'
  import { currentSettingsSection, settingsSections } from '$lib/shell/settings-nav'

  /**
   * Settings inside the shell: the one page header with the company-wide
   * sections as tabs below it (rule 3) — only the ones this person may open
   * (the shell's capability set). The Company area (Contribute 0e10c045) keeps
   * its pages here but has its own header and tabs — the sidebar's Company entry.
   * Pages outside those sections render bare.
   */
  let { data, children } = $props()

  const settingsTabs = $derived(
    data.shell
      ? settingsSections(data.shell.capabilities).map((s) => ({ id: s.id, label: s.name, href: s.href }))
      : [],
  )
  const companyTabs = $derived(
    data.shell
      ? companySections(data.shell.capabilities).map((s) => ({ id: s.id, label: s.name, href: s.href }))
      : [],
  )
  const current = $derived(currentSettingsSection(page.url.pathname))
  const companyCurrent = $derived(currentCompanySection(page.url.pathname))
</script>

{#if companyCurrent}
  <PageFrame testid="company-frame">
    <PageHeader
      title="Company"
      part="company"
      tabs={companyTabs}
      current={companyCurrent}
      navLabel="Company sections"
      navTestId="company-nav"
      tabTestId={(id) => `company-nav-${id}`}
    >
      {#snippet info()}
        <p>Who the company is and who works in it: its name and logo, members, the org chart and the AI co-workers.</p>
      {/snippet}
    </PageHeader>
    <div class="mt-8 min-w-0">
      {@render children()}
    </div>
  </PageFrame>
{:else if current}
  <PageFrame testid="settings-frame">
    <PageHeader
      title="Settings"
      part="settings"
      tabs={settingsTabs}
      {current}
      navLabel="Settings sections"
      navTestId="settings-nav"
      tabTestId={(id) => `settings-nav-${id}`}
    >
      {#snippet info()}
        <p>What applies to the whole company. Each module keeps its own settings on its page.</p>
      {/snippet}
    </PageHeader>
    <div class="mt-8 min-w-0">
      {@render children()}
    </div>
  </PageFrame>
{:else}
  {@render children()}
{/if}

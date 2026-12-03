<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- tab hrefs go through appHref(), which calls resolve() */
  import type { Snippet } from 'svelte'
  import { page } from '$app/state'
  import CompanyHeader from '$lib/components/page/company-header.svelte'
  import PageFrame from '$lib/components/page/page-frame.svelte'
  import { m } from '$lib/paraglide/messages.js'
  import { BRAND_TABS, currentAreaTab, openableTabs } from '$lib/shell/area-nav'
  import { appHref } from '$lib/shell/href'

  /**
   * The Brand area, a Company section (Contribute 8a2ddc1d: company identity, out of
   * Settings): the Company header with "Brand" the current tab, and Brand's own
   * Style · Material · Social · Extract below it. The set editor is a full-pane
   * tool and renders without the frame.
   */
  let { children }: { children: Snippet } = $props()
  const current = $derived(currentAreaTab(BRAND_TABS, page.url.pathname))
  // Extract and the editor are for owners/admins (brand.extract): a member
  // is not offered a tab that answers 403.
  const tabs = $derived(page.data.shell ? openableTabs(BRAND_TABS, page.data.shell.capabilities) : [])
</script>

{#if current}
  <PageFrame>
    <CompanyHeader capabilities={page.data.shell?.capabilities ?? null} current="brand" />
    {#if tabs.length > 0}
      <nav
        class="mt-5 flex w-fit max-w-full gap-0.5 overflow-x-auto rounded-full bg-muted p-1"
        aria-label={m.brand_sections()}
        data-testid="brand-nav"
      >
        {#each tabs as tab (tab.id)}
          <a
            href={appHref(tab.href)}
            aria-current={current === tab.id ? 'page' : undefined}
            data-testid="brand-tab-{tab.id}"
            class="shrink-0 rounded-full px-3.5 py-1.5 text-sm whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring {current ===
            tab.id
              ? 'bg-card font-medium text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.08)]'
              : 'text-muted-foreground hover:text-foreground'}">{tab.label}</a
          >
        {/each}
      </nav>
    {/if}
    {@render children()}
  </PageFrame>
{:else}
  {@render children()}
{/if}

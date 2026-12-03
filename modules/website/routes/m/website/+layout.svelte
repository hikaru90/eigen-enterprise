<script lang="ts">
  import type { load } from './+layout.server'
  import type { Snippet } from 'svelte'
  import Plus from '@lucide/svelte/icons/plus'
  import { page } from '$app/state'
  import AddAppDialog from '$lib/components/add-app-dialog.svelte'
  import PageFrame from '$lib/components/page/page-frame.svelte'
  import PageHeader from '$lib/components/page/page-header.svelte'
  import { Button } from '$lib/components/ui/button'
  import { m } from '$lib/paraglide/messages.js'
  import { currentAreaTab, WEBSITE_TABS } from '$lib/shell/area-nav'
  import { ownerModuleBlurb } from '$lib/shell/module-copy'

  /** The Website module page: one header with status, Apps · Site · Settings below it. */
  let { data, children }: { data: Exclude<Awaited<ReturnType<typeof load>>, void>; children: Snippet } = $props()
  const current = $derived(currentAreaTab(WEBSITE_TABS, page.url.pathname))
  let addOpen = $state(false)
</script>

<PageFrame>
  <PageHeader
    title={m.wish_area_website()}
    part="website"
    status={{
      label: data.website.active ? m.graph_timeline_project_status_active() : m.website_status_not_active(),
      on: data.website.active,
    }}
    tabs={WEBSITE_TABS}
    {current}
    navLabel={m.website_nav_label()}
    navTestId="website-nav"
    tabTestId={(id) => `website-tab-${id}`}
  >
    {#snippet info()}
      <p>{ownerModuleBlurb('website', '')}</p>
    {/snippet}
    {#snippet actions()}
      {#if page.url.pathname === '/m/website'}
        <Button data-testid="add-app" onclick={() => (addOpen = true)}>
          <Plus class="size-4" strokeWidth={1.75} /> {m.website_add()}
        </Button>
      {/if}
    {/snippet}
  </PageHeader>
  {@render children()}
</PageFrame>

<AddAppDialog open={addOpen} onOpenChange={(open) => (addOpen = open)} />

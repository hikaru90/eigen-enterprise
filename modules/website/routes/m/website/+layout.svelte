<script lang="ts">
  import { PageFrame, PageHeader, page, Button } from 'eigen-sdk/official/ui'
  import type { load } from './+layout.server'
  import type { Snippet } from 'svelte'
  import Plus from '@lucide/svelte/icons/plus'
  import AddAppDialog from '../../../components/add-app-dialog.svelte'
  import { m } from '../../../ui/m'
  import { shell } from '../../../published/shell'
  import { currentWebsiteTab, WEBSITE_TABS } from './tabs'

  /** The Website module page: one header with status, Apps · Site · Settings below it. */
  let { data, children }: { data: Exclude<Awaited<ReturnType<typeof load>>, void>; children: Snippet } = $props()
  const current = $derived(currentWebsiteTab(page.url.pathname))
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
      <p>{shell.blurb}</p>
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

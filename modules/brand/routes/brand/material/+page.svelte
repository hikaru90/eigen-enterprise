<script lang="ts">
  import type { load } from './+page.server'
  import { page } from 'eigen-sdk/official/ui'
  import { Button } from 'eigen-sdk/official/ui'
  import type { PageProps } from 'eigen-sdk/official/ui/types'
  import { m } from '../../../ui/m'
  import { docTitle } from 'eigen-sdk/official/ui'
  import MaterialWorkbench from './material-workbench.svelte'

  /**
   * Brand material (Contribute idea): reusable pieces drawn from the active
   * style — digital flyer, banners, trade-show posters and merch.
   */
  let { data }: { data: PageProps<typeof load>['data'] } = $props()
</script>

<svelte:head>
  <title>{docTitle(m.brand_tab_material(), m.nav_company_brand())}</title>
</svelte:head>

<div class="mt-8 flex w-full flex-col gap-6">
  <header class="flex flex-col gap-1">
    <h2 class="text-base font-semibold tracking-tight">{m.brand_material_heading()}</h2>
    <p class="text-sm text-muted-foreground">{m.brand_material_intro()}</p>
  </header>

  {#if !data.style}
    <div
      class="flex flex-col items-center gap-4 rounded-lg border border-dashed border-border px-6 py-16 text-center"
      data-testid="material-empty"
    >
      <h2 class="text-lg font-semibold">{m.brand_material_empty_title()}</h2>
      <p class="max-w-sm text-sm text-muted-foreground">
        {m.brand_material_empty_body()}
      </p>
      <Button href="/brand/style">{m.brand_material_choose_style()}</Button>
    </div>
  {:else}
    <MaterialWorkbench style={data.style} logoUrl={page.data.shell?.companyLogo ?? null} />
  {/if}
</div>

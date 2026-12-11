<script lang="ts">
  import type { load } from './+page.server'
  import type { PageProps } from 'eigen-sdk/official/ui/types'
  import { m } from '../../ui/m'
  import { uiLocale as getLocale } from 'eigen-sdk/official/ui'
  import { docTitle } from 'eigen-sdk/official/ui'
  import BrandGuide from '../../ui/guide/brand-guide.svelte'

  let { data }: { data: PageProps<typeof load>['data'] } = $props()
</script>

<svelte:head>
  <title>{docTitle(m.brand_tab_guideline(), m.nav_company_brand())}</title>
</svelte:head>

<BrandGuide initial={data.guide} initialStep={data.step} people={data.people} me={data.me} canEdit={data.canEdit} locale={getLocale()} />

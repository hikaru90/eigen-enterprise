<script lang="ts">
  import type { load } from './+page.server'
  import type { PageProps } from '$lib/module-kit/types'
  import { m } from '$lib/paraglide/messages.js'
  import { getLocale } from '$lib/paraglide/runtime.js'
  import { docTitle } from '$lib/shell/title'
  import BrandGuide from '../../ui/guide/brand-guide.svelte'

  let { data }: { data: PageProps<typeof load>['data'] } = $props()
</script>

<svelte:head>
  <title>{docTitle(m.brand_tab_guideline(), m.nav_company_brand())}</title>
</svelte:head>

<BrandGuide initial={data.guide} initialStep={data.step} people={data.people} me={data.me} canEdit={data.canEdit} locale={getLocale()} />

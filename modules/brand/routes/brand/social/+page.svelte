<script lang="ts">
  import type { load } from './+page.server'
  import { page } from 'eigen-sdk/official/ui'
  import type { PageProps } from 'eigen-sdk/official/ui/types'
  import { m } from '../../../ui/m'
  import { docTitle } from 'eigen-sdk/official/ui'
  import SocialLibrary from './social-library.svelte'

  /** Brand › Social (Contribute 6ff283ef): social posts collected in the company's style. */
  let { data }: { data: PageProps<typeof load>['data'] } = $props()
</script>

<svelte:head>
  <title>{docTitle(m.brand_tab_social(), m.nav_company_brand())}</title>
</svelte:head>

<div class="mt-8 flex w-full flex-col gap-6">
  <header class="flex flex-col gap-1">
    <h2 class="text-base font-semibold tracking-tight">{m.brand_social_heading()}</h2>
    <p class="text-sm text-muted-foreground">{m.brand_social_intro()}</p>
  </header>
  <SocialLibrary
    posts={data.posts}
    style={data.style}
    activeLocales={data.activeLocales}
    assistantOn={page.data.shell?.assistant ?? false}
    selected={data.selected}
  />
</div>

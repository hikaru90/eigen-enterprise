<script lang="ts">
  import { docTitle } from 'eigen-sdk/official/ui'
  import type { PageProps } from 'eigen-sdk/official/ui'
  import type { load } from './+page.server'
  import { m } from '../../../../ui/m'
  import WebsiteSettings from '../../../../components/website-settings.svelte'
  let { data }: PageProps<typeof load> = $props()
</script>

<svelte:head
  ><title>{docTitle(m.wish_area_settings(), m.wish_area_website())}</title></svelte:head
>

<WebsiteSettings {data} />

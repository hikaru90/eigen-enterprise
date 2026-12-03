<script lang="ts">
  import type { load } from './+page.server'
  import type { PageProps } from '$lib/module-kit/types'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'
  import WebsiteSettings from '../../../../components/website-settings.svelte'
  let { data }: PageProps<typeof load> = $props()
</script>

<svelte:head
  ><title>{docTitle(m.wish_area_settings(), m.wish_area_website())}</title></svelte:head
>

<WebsiteSettings {data} />

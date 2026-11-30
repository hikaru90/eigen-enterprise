<script lang="ts">
  import type { load } from './+page.server'
  import type { PageProps } from '$lib/module-kit/types'
  import { docTitle } from '$lib/shell/title'
  import WebsiteSettings from '../../../../components/website-settings.svelte'
  let { data }: PageProps<typeof load> = $props()
</script>

<svelte:head><title>{docTitle('Settings', 'Website')}</title></svelte:head>

<WebsiteSettings {data} />

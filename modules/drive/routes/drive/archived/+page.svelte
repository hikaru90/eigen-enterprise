<script lang="ts">
  import type { PageProps } from '$lib/module-kit/types'
  import type { load } from './+page.server'
  import ArchivedView from '../../../components/archived-view.svelte'
  import { docTitle } from '$lib/shell/title'

  let { data }: PageProps<typeof load> = $props()
</script>

<svelte:head><title>{docTitle('Archived', 'Drive')}</title></svelte:head>

<ArchivedView groups={data.groups} suggestDays={data.suggestDays} />

<script lang="ts">
  import type { PageProps } from 'eigen-sdk/official/ui/types'
  import type { load } from './+page.server'
  import ArchivedView from '../../../components/archived-view.svelte'
  import { docTitle } from 'eigen-sdk/official/ui'
  import { m } from '../../../m'

  let { data }: PageProps<typeof load> = $props()
</script>

<svelte:head><title>{docTitle(m.drive_page_archived_title(), m.module_name_drive())}</title></svelte:head>

<ArchivedView groups={data.groups} suggestDays={data.suggestDays} />

<script lang="ts">
  import type { PageProps } from '$lib/module-kit/types'
  import type { load } from './+page.server'
  import DriveBrowser from '../../components/drive-browser.svelte'
  import FolderSuggestions from '../../components/folder-suggestions.svelte'
  import { getCompanyPresence } from '$lib/presence/company-presence.svelte'
  import { docTitle } from '$lib/shell/title'

  let { data }: PageProps<typeof load> = $props()
  /** Who has which row open (plan/phase-multiplayer-presence.md); null while the presence feed is off. */
  const company = getCompanyPresence()
</script>

<svelte:head><title>{docTitle(data.origin === 'mine' ? 'My drive' : 'Overview', 'Drive')}</title></svelte:head>

{#if !data.results}
  <FolderSuggestions />
{/if}

<DriveBrowser
  {company}
  folderId={null}
  path={[]}
  root={data.root}
  items={data.items}
  canEdit={data.canEdit}
  origin={data.origin}
  query={data.query}
  results={data.results}
  describe={data.describe}
  emptyText="Your drive is empty."
  emptyHint="Folders and files you create or upload here land in My drive; shared items, Messages attachments, and connected sources appear here too."
/>

<script lang="ts">
  import type { PageProps } from '$lib/module-kit/types'
  import type { load } from './+page.server'
  import DriveBrowser from '../../../components/drive-browser.svelte'
  import { getCompanyPresence } from '$lib/presence/company-presence.svelte'
  import { docTitle } from '$lib/shell/title'

  let { data }: PageProps<typeof load> = $props()
  /** Who has which row open (plan/phase-multiplayer-presence.md); null while the presence feed is off. */
  const company = getCompanyPresence()
</script>

<svelte:head><title>{docTitle('Messages', 'Drive')}</title></svelte:head>

<DriveBrowser
  {company}
  folderId={null}
  root={{ label: 'Messages', href: '/drive/messages' }}
  items={data.items}
  describe={data.describe}
  canEdit={false}
  showToolbar={false}
  emptyText="No attachments yet."
  emptyHint="Files shared in a conversation in Messages land here, one folder per conversation."
/>

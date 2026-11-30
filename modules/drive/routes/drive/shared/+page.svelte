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

<svelte:head><title>{docTitle('Shared with me', 'Drive')}</title></svelte:head>

<DriveBrowser
  {company}
  folderId={null}
  root={{ label: 'Shared with me', href: '/drive/shared' }}
  items={data.items}
  describe={data.describe}
  canEdit={false}
  showToolbar={false}
  emptyText="Nobody has shared anything with you yet."
  emptyHint="When someone shares a folder or file with you, a group you're in, or everyone, it shows up here."
/>

<script lang="ts">
  import type { PageProps } from 'eigen-sdk/official/ui/types'
  import type { load } from './+page.server'
  import DriveBrowser from '../../../components/drive-browser.svelte'
  import { getCompanyPresence, docTitle } from 'eigen-sdk/official/ui'
  import { m } from '../../../m'

  let { data }: PageProps<typeof load> = $props()
  /** Who has which row open (plan/phase-multiplayer-presence.md); null while the presence feed is off. */
  const company = getCompanyPresence()
</script>

<svelte:head><title>{docTitle(m.drive_page_messages_title(), m.module_name_drive())}</title></svelte:head>

<DriveBrowser
  {company}
  folderId={null}
  root={{ label: m.drive_page_messages_title(), href: '/drive/messages' }}
  items={data.items}
  describe={data.describe}
  canEdit={false}
  showToolbar={false}
  emptyText={m.drive_page_messages_empty()}
  emptyHint={m.drive_page_messages_empty_hint()}
/>

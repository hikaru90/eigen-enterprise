<script lang="ts">
  import type { PageProps } from 'eigen-sdk/official/ui/types'
  import type { load } from './+page.server'
  import DriveBrowser from '../../../components/drive-browser.svelte'
  import { docTitle } from 'eigen-sdk/official/ui'
  import { m } from '../../../m'

  let { data }: PageProps<typeof load> = $props()
</script>

<svelte:head><title>{docTitle(m.drive_page_trash_title(), m.module_name_drive())}</title></svelte:head>

<!-- Nobody works on a trashed item: no one-has-this-open avatars here. -->
<DriveBrowser
  folderId={null}
  company={null}
  items={data.items}
  describe={data.describe}
  canEdit={false}
  showToolbar={false}
  trashView
  note={m.drive_page_trash_note()}
  emptyText={m.drive_page_trash_empty()}
/>

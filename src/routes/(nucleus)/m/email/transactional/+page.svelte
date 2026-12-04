<script lang="ts">
  import type { PageProps } from './$types'
  import MailOutbox from '$lib/components/email/mail-outbox.svelte'
  import { docTitle } from '$lib/shell/title'
  import { m } from '$lib/paraglide/messages.js'

  /** Email › Transactional mail (owner and admins): the automatic mail waiting to go out and what went out. */
  let { data }: PageProps = $props()
</script>

<svelte:head><title>{docTitle(m.email_kind_transactional_label(), m.wish_area_email())}</title></svelte:head>

<MailOutbox
  connected={data.connected}
  pending={data.pending}
  sent={data.sent}
  pendingEmpty={m.email_transactional_pending_empty()}
  sentEmpty={m.email_transactional_sent_empty()}
/>

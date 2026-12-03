<script lang="ts">
  import type { PageProps } from './$types'
  import MailOutbox from '$lib/components/email/mail-outbox.svelte'
  import { docTitle } from '$lib/shell/title'
  import { m } from '$lib/paraglide/messages.js'

  /** Email › Marketing mail › Sent (owner and admins): what the flows have waiting for, and sent to, the lists. */
  let { data }: PageProps = $props()
</script>

<svelte:head><title>{docTitle(m.email_sent_marketing_title(), m.wish_area_email())}</title></svelte:head>

<MailOutbox
  connected={data.connected}
  pending={data.pending}
  sent={data.sent}
  pendingEmpty={m.email_sent_marketing_pending_empty()}
  sentEmpty={m.email_sent_marketing_sent_empty()}
/>

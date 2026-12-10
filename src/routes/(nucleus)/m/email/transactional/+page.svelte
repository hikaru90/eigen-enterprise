<script lang="ts">
  import type { PageProps } from './$types'
  import MailAnalytics from '$lib/components/email/mail-analytics.svelte'
  import MailOutbox from '$lib/components/email/mail-outbox.svelte'
  import { docTitle } from '$lib/shell/title'
  import { m } from '$lib/paraglide/messages.js'

  /** Email › Transactional mail (owner and admins): its numbers, then the mail waiting to go out and what went out. */
  let { data }: PageProps = $props()
</script>

<svelte:head><title>{docTitle(m.email_kind_transactional_label(), m.wish_area_email())}</title></svelte:head>

<MailAnalytics
  series={data.analytics.series}
  reputation={data.analytics.reputation}
  senders={data.analytics.senders}
  days={data.analytics.days}
  sender={data.analytics.sender}
  testid="transactional-analytics"
/>

<MailOutbox
  connected={data.connected}
  pending={data.pending}
  sent={data.sent}
  pendingEmpty={m.email_transactional_pending_empty()}
  sentEmpty={m.email_transactional_sent_empty()}
/>

<script lang="ts">
  import type { PageProps } from './$types'
  import MailAnalytics from '$lib/components/email/mail-analytics.svelte'
  import SectionHeader from '$lib/components/page/section-header.svelte'
  import { docTitle } from '$lib/shell/title'
  import { m } from '$lib/paraglide/messages.js'

  /** Email › Marketing mail › Overview (owner and admins): the numbers of the mail the flows sent. */
  let { data }: PageProps = $props()
</script>

<svelte:head><title>{docTitle(m.email_analytics_marketing_title(), m.wish_area_email())}</title></svelte:head>

<SectionHeader title={m.email_analytics_marketing_title()} description={m.email_analytics_marketing_description()} />

<MailAnalytics
  series={data.analytics.series}
  reputation={data.analytics.reputation}
  senders={data.analytics.senders}
  days={data.analytics.days}
  sender={data.analytics.sender}
  testid="marketing-analytics"
/>

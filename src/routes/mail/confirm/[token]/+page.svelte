<script lang="ts">
  import type { PageProps } from './$types'
  import MailPublicFrame from '$lib/components/email/mail-public-frame.svelte'
  import { Button } from '$lib/components/ui/button'
  import { m } from '$lib/paraglide/messages.js'

  let { data, form }: PageProps = $props()
  const status = $derived(form?.status ?? data.status)
  const expired = $derived(form?.expired ?? data.expired)
</script>

<svelte:head><title>{m.email_public_confirm_title()}</title><meta name="robots" content="noindex" /></svelte:head>

<MailPublicFrame title={status === 'subscribed' ? m.email_public_subscribed_title() : status === 'unsubscribed' ? m.email_public_unsubscribed_short() : m.email_public_confirm_title()}>
  {#if status === 'subscribed'}
    <p data-testid="confirmed">{m.email_public_confirmed({ email: data.email, list: data.list })}</p>
  {:else if status === 'unsubscribed'}
    <p>{m.email_public_confirm_unsubscribed({ email: data.email, list: data.list })}</p>
  {:else if expired}
    <p data-testid="confirm-expired">{m.email_public_confirm_expired({ email: data.email, list: data.list })}</p>
  {:else}
    <p>{m.email_public_confirm_question({ email: data.email, list: data.list })}</p>
    <form method="POST" class="mt-6">
      <Button type="submit" data-testid="confirm-subscription">{m.email_public_yes_subscribe()}</Button>
    </form>
  {/if}
</MailPublicFrame>

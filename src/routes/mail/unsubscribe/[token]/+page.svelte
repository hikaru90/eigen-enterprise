<script lang="ts">
  import type { PageProps } from './$types'
  import MailPublicFrame from '$lib/components/email/mail-public-frame.svelte'
  import { Button } from '$lib/components/ui/button'
  import { m } from '$lib/paraglide/messages.js'

  let { data, form }: PageProps = $props()
  const done = $derived(data.unsubscribed || Boolean(form?.done))
</script>

<svelte:head><title>{m.email_public_unsubscribe()}</title><meta name="robots" content="noindex" /></svelte:head>

<MailPublicFrame title={done ? m.email_public_unsubscribed_title() : m.email_public_unsubscribe()}>
  {#if done}
    <p data-testid="unsubscribed">{m.email_public_unsubscribed({ email: data.email, list: data.list })}</p>
  {:else}
    <p>{m.email_public_unsubscribe_question({ email: data.email, list: data.list })}</p>
    <form method="POST" class="mt-6">
      <Button type="submit" data-testid="unsubscribe-confirm">{m.email_public_unsubscribe()}</Button>
    </form>
  {/if}
</MailPublicFrame>

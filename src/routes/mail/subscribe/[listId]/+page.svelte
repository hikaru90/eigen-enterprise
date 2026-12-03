<script lang="ts">
  import type { PageProps } from './$types'
  import MailPublicFrame from '$lib/components/email/mail-public-frame.svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { Label } from '$lib/components/ui/label'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'

  let { data, form }: PageProps = $props()
  const signupError = $derived(shownErrorOf(form))
</script>

<svelte:head><title>{data.list.name}</title></svelte:head>

<MailPublicFrame title={data.list.name}>
  {#if form && 'done' in form && form.done}
    <p data-testid="subscribe-done">
      {form.pending
        ? m.email_public_signup_pending()
        : m.email_public_signup_done()}
    </p>
  {:else}
    {#if data.list.description}<p class="text-muted-foreground">{data.list.description}</p>{/if}
    <form method="POST" class="mt-6 grid gap-4">
      <div class="grid gap-1.5">
        <Label for="sub-email">{m.wish_area_email()}</Label>
        <Input id="sub-email" name="email" type="email" required autocomplete="email" />
      </div>
      <div class="grid gap-1.5">
        <Label for="sub-name">{m.email_public_first_name()}</Label>
        <Input id="sub-name" name="firstName" autocomplete="given-name" />
      </div>
      {#if signupError}<ErrorNotice {...signupError} />{/if}
      <Button type="submit">{m.email_public_subscribe()}</Button>
      <p class="text-xs text-muted-foreground">
        {m.email_public_unsubscribe_hint()}
      </p>
    </form>
  {/if}
</MailPublicFrame>

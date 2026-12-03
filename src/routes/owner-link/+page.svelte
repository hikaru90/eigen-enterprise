<script lang="ts">
  import type { ActionData, PageData } from './$types'
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import PublicFrame from '$lib/components/page/public-frame.svelte'
  import PasskeyStep from '$lib/components/passkey-step.svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { m } from '$lib/paraglide/messages.js'
  import { Button } from '$lib/components/ui/button'
  import * as Card from '$lib/components/ui/card'
  import { docTitle } from '$lib/shell/title'

  /** Back in as the owner: the link `ee owner-link` printed → signed in → a passkey. */
  let { data, form }: { data: PageData; form: ActionData } = $props()
</script>

<svelte:head>
  <title
    >{docTitle(data.step === 'passkey' ? m.auth_create_passkey() : m.auth_owner_title())}</title
  >
</svelte:head>

<PublicFrame
  title={data.step === 'passkey' ? m.auth_create_passkey() : m.auth_owner_title()}
  subtitle={data.step === 'passkey'
    ? data.companyName
      ? m.auth_owner_passkey_subtitle({ company: data.companyName })
      : m.auth_owner_passkey_subtitle_no_name()
    : null}
>
  <Card.Root class="border border-border shadow-none">
    <Card.Content class="space-y-4">
      {#if data.step === 'passkey'}
        <PasskeyStep
          email={data.email ?? ''}
          passkeyName={m.auth_owner_passkey_name()}
          doneHref="/"
          testId="owner-link"
          skipWarning={m.auth_owner_skip_warning()}
        />
      {:else if data.ok}
        <form method="post" use:enhance class="space-y-4" data-testid="owner-link-form">
          <input type="hidden" name="token" value={data.token} />
          <p class="text-xs">
            {m.auth_owner_link_before()} <strong>{data.email}</strong>.
            {m.auth_owner_link_once()}
          </p>
          <Button type="submit" class="w-full rounded-[4px]">{m.auth_owner_sign_in_as({ email: data.email ?? '' })}</Button>
          {#if form?.message}
            <ErrorNotice
              class="text-xs"
              testid="owner-link-error"
              error={form.message}
              agent={form.agent}
              attempted="Signing in as the owner with the owner link"
            />
          {/if}
        </form>
      {:else}
        <p class="text-xs" data-testid="owner-link-unavailable">{data.message}</p>
        <a
          href={resolve('/login')}
          class="inline-block text-xs font-medium underline underline-offset-4">{m.auth_sign_in()}</a
        >
      {/if}
    </Card.Content>
  </Card.Root>
</PublicFrame>

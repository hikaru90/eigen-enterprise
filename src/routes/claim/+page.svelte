<script lang="ts">
  import type { ActionData, PageData } from './$types'
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import { Button } from '$lib/components/ui/button'
  import * as Card from '$lib/components/ui/card'
  import { Label } from '$lib/components/ui/label'
  import { docTitle } from '$lib/shell/title'
  import PublicFrame from '$lib/components/page/public-frame.svelte'
  import PasskeyStep from '$lib/components/passkey-step.svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { m } from '$lib/paraglide/messages.js'

  /** Claim this server: the installer's private link → your email → you own the company → a passkey. */
  let { data, form }: { data: PageData; form: ActionData } = $props()
</script>

<svelte:head>
  <title
    >{docTitle(data.step === 'passkey' ? m.auth_create_passkey() : m.auth_claim_title())}</title
  >
</svelte:head>

<PublicFrame
  title={data.step === 'passkey' ? m.auth_create_passkey() : m.auth_claim_title()}
  subtitle={data.step === 'passkey'
    ? data.companyName
      ? m.auth_claim_passkey_subtitle({ company: data.companyName })
      : m.auth_claim_passkey_subtitle_no_name()
    : data.ok
      ? m.auth_claim_subtitle()
      : null}
>
  <Card.Root class="border border-border shadow-none">
    <Card.Content class="space-y-4">
      {#if data.step === 'passkey'}
        <PasskeyStep
          email={data.email ?? ''}
          passkeyName={m.auth_claim_passkey_name()}
          doneHref="/"
          testId="claim"
          skipWarning={m.auth_claim_skip_warning()}
        />
      {:else if data.ok}
        <form method="post" use:enhance class="space-y-4" data-testid="claim-form">
          <input type="hidden" name="token" value={data.token} />
          <div class="space-y-1">
            <Label for="email">{m.auth_your_email()}</Label>
            <input
              id="email"
              type="email"
              name="email"
              required
              autocomplete="email"
              value={form?.email ?? ''}
              class="border-input bg-card text-foreground h-9 w-full border px-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
            />
            <p class="text-muted-foreground text-xs">
              {m.auth_claim_owner_hint()}
            </p>
          </div>
          <Button type="submit" class="w-full rounded-[4px]">{m.auth_claim_submit()}</Button>
          {#if form?.message}
            <ErrorNotice
              class="text-xs"
              testid="claim-error"
              error={form.message}
              agent={form.agent}
              attempted="Claiming the company"
            />
          {/if}
        </form>
      {:else}
        <p class="text-xs" data-testid="claim-unavailable">{data.message}</p>
        <a
          href={resolve('/login')}
          class="inline-block text-xs font-medium underline underline-offset-4"
          data-testid="claim-sign-in">{m.auth_sign_in()}</a
        >
      {/if}
    </Card.Content>
  </Card.Root>
</PublicFrame>

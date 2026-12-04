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

  /**
   * Accept an invite (owner decision W-4): the link is the proof. Step 1 —
   * your name, Join (the account is created with the invited role, signed in).
   * Step 2 — create a passkey for this device: the way back in, no email.
   */
  let { data, form }: { data: PageData; form: ActionData } = $props()

  const title = $derived(
    data.step === 'passkey'
      ? m.auth_create_passkey()
      : data.ok && data.companyName
        ? m.auth_invite_join_company({ company: data.companyName })
        : m.auth_invite_join_your_company(),
  )
</script>

<svelte:head>
  <title>{docTitle(title)}</title>
</svelte:head>

<PublicFrame
  {title}
  subtitle={data.step === 'passkey'
    ? data.companyName
      ? m.auth_invite_passkey_subtitle({ company: data.companyName })
      : m.auth_invite_passkey_subtitle_no_name()
    : data.ok
      ? data.role === 'admin'
        ? m.auth_invite_as_admin()
        : m.auth_invite_as_member()
      : null}
>
  <Card.Root class="border border-border shadow-none">
    <Card.Content class="space-y-4">
      {#if data.step === 'passkey'}
        <PasskeyStep
          email={data.email ?? ''}
          passkeyName={m.auth_invite_passkey_name()}
          doneHref="/"
          testId="invite"
          skipWarning={m.auth_invite_skip_warning()}
        />
      {:else if !data.ok}
        <p class="text-xs" data-testid="invite-unavailable">{data.message}</p>
        <a
          href={resolve('/login')}
          class="inline-block text-xs font-medium underline underline-offset-4"
          data-testid="invite-sign-in">{m.auth_sign_in()}</a
        >
      {:else}
        <form
          method="post"
          action="?/join"
          use:enhance
          class="space-y-4"
          data-testid="invite-start"
        >
          <input type="hidden" name="token" value={data.token} />
          <p class="text-xs">{m.auth_invite_your_account()} <strong>{data.email}</strong></p>
          <div class="space-y-1">
            <Label for="invite-name">{m.auth_your_name()}</Label>
            <input
              id="invite-name"
              name="name"
              autocomplete="name"
              required
              maxlength="80"
              value={form?.name ?? ''}
              class="border-input bg-card text-foreground h-9 w-full border px-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
            />
          </div>
          <Button type="submit" class="w-full rounded-[4px]" data-testid="invite-join">{m.auth_join()}</Button>
          {#if form?.message}
            <ErrorNotice
              class="text-xs"
              testid="invite-error"
              error={form.message}
              agent={form.agent}
              attempted="Joining the company with an invite link"
            />
          {/if}
        </form>
      {/if}
    </Card.Content>
  </Card.Root>
</PublicFrame>

<script lang="ts">
  import type { ActionData } from './$types'
  import type { PageData } from './$types'
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import { authClient } from '$lib/auth-client'
  import AuthCodeStep from '$lib/components/auth-code-step.svelte'
  import AuthSocialButtons from '$lib/components/auth-social-buttons.svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import PublicFrame from '$lib/components/page/public-frame.svelte'
  import { Button } from '$lib/components/ui/button'
  import * as Card from '$lib/components/ui/card'
  import { Label } from '$lib/components/ui/label'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'
  import { emailCodeRequestSchema } from '$lib/validation/auth'

  /** Passwordless sign-in: passkey first; email → 6-digit code (Better Auth emailOTP) as the backup. */

  let { data, form }: { data: PageData; form: ActionData } = $props()

  let email = $state('')
  let emailError = $state<string | undefined>(undefined)

  const codeStep = $derived(form?.step === 'code' && typeof form.email === 'string')
  const demo = $derived(data.demoGuest ?? null)
  const teamFormHasError = $derived(Boolean(form && 'message' in form && form.message))
  const teamSignInOpen = $derived(Boolean(data.teamSignIn || teamFormHasError || data.oauthError))
  const pageTitle = $derived(
    demo && !data.unclaimed ? m.auth_demo_explore({ company: demo.companyName }) : m.auth_sign_in(),
  )
  const pageSubtitle = $derived(
    demo && !data.unclaimed ? m.auth_demo_subtitle() : null,
  )

  /** Passkey: the machine's credential, registered from Settings → Passkeys. */
  let passkeyBusy = $state(false)
  let passkeyError = $state<string | null>(null)

  /**
   * Passkey first, the emailed code as the backup way in (a new machine, a first sign-in, a lost
   * passkey). The code form opens on request, when the passkey fails, or when a code attempt
   * came back with an error.
   */
  let emailChosen = $state(false)
  const showEmailCode = $derived(emailChosen || teamFormHasError || Boolean(passkeyError))

  async function signInWithPasskey() {
    passkeyBusy = true
    passkeyError = null
    try {
      const res = await authClient.signIn.passkey()
      if (res?.error) {
        passkeyError = m.auth_passkey_none()
        return
      }
      window.location.href = resolve('/')
    } catch {
      passkeyError = m.auth_passkey_cancelled()
    } finally {
      passkeyBusy = false
    }
  }

  function validate() {
    const result = emailCodeRequestSchema.safeParse({ email })
    emailError = result.success ? undefined : result.error.flatten().fieldErrors.email?.[0]
    return result.success
  }
</script>

<svelte:head><title>{docTitle(pageTitle)}</title></svelte:head>

<PublicFrame title={pageTitle} subtitle={pageSubtitle} back>
  <Card.Root class="border border-border shadow-none">
    <Card.Content class="space-y-4">
      {#if data.unclaimed}
        <p class="text-xs" data-testid="auth-unclaimed">{data.unclaimed}</p>
      {:else if codeStep && form?.email}
        <AuthCodeStep
          email={form.email}
          message={'notice' in form ? form.notice : undefined}
          error={'message' in form ? form.message : undefined}
          agent={'agent' in form ? form.agent : null}
          backup={'backup' in form && form.backup === true}
        />
      {:else}
        {#if demo}
          <div class="space-y-3" data-testid="demo-welcome-card">
            <p class="text-foreground text-xs leading-relaxed">
              {m.auth_demo_step_inside_before()}
              <span class="font-medium">{demo.companyName}</span>
              {m.auth_demo_step_inside_as()}
              <span class="font-medium">{demo.guestName}</span>
              {m.auth_demo_step_inside_after()}
            </p>
            <p class="text-muted-foreground text-xs leading-relaxed">
              {#if demo.aiCallsPerIp > 0}
                {demo.aiCallsPerIp === 1
                  ? m.auth_demo_ai_calls_one({ count: demo.aiCallsPerIp })
                  : m.auth_demo_ai_calls_other({ count: demo.aiCallsPerIp })}
              {:else}
                {m.auth_demo_ai_off()}
              {/if}
            </p>
            <form method="post" action="?/enterDemo" use:enhance class="space-y-2">
              <Button type="submit" class="w-full rounded-[4px]" data-testid="demo-enter">
                {m.auth_demo_explore({ company: demo.companyName })}
              </Button>
              {#if form && 'demoError' in form && form.demoError}
                <ErrorNotice
                  class="text-xs"
                  error={form.demoError}
                  agent={'agent' in form ? form.agent : null}
                  attempted="Opening the login-free demo company"
                />
              {/if}
            </form>
          </div>
        {/if}

        {#snippet teamSignInContent()}
          {#if data.socialProviders.length > 0}
            <AuthSocialButtons providers={data.socialProviders} />
            {#if data.oauthError}
              <ErrorNotice
                class="text-xs"
                error={data.oauthError}
                attempted="Signing in with Google or GitHub (the provider sent the visitor back with an error)"
              />
            {/if}
            <div class="relative py-1">
              <div class="border-t border-black/10" aria-hidden="true"></div>
              <p
                class="text-muted-foreground absolute inset-x-0 top-1/2 -translate-y-1/2 bg-card px-2 text-center text-xs mx-auto w-fit"
              >
                {m.auth_or()}
              </p>
            </div>
          {/if}
          <Button
            type="button"
            class="w-full rounded-[4px]"
            onclick={signInWithPasskey}
            disabled={passkeyBusy}
            data-testid="passkey-sign-in"
          >
            {passkeyBusy ? m.auth_passkey_waiting() : m.auth_passkey_sign_in()}
          </Button>
          {#if passkeyError}
            <ErrorNotice
              class="text-xs"
              error={passkeyError}
              attempted="Signing in with a passkey (browser WebAuthn prompt)"
            />
          {/if}

          {#if !showEmailCode}
            <Button
              variant="link"
              type="button"
              class="text-muted-foreground h-auto w-full p-0 font-normal underline-offset-2"
              data-testid="email-code-fallback"
              onclick={() => (emailChosen = true)}>{m.login_email_code_fallback()}</Button
            >
          {:else}
          <form
            method="post"
            action="?/sendCode"
            use:enhance
            class="space-y-4 border-t border-border pt-4"
            data-testid="email-code-form"
            onsubmit={(e) => {
              if (!validate()) e.preventDefault()
            }}
          >
            <div class="space-y-1">
              <Label for="email">{m.auth_email_label()}</Label>
              <input
                id="email"
                type="email"
                name="email"
                autocomplete="email"
                bind:value={email}
                class="border-input bg-card text-foreground h-9 w-full border px-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
                aria-describedby={emailError ? 'email-error' : undefined}
              />
              {#if emailError}
                <p id="email-error" class="text-destructive text-xs">{emailError}</p>
              {/if}
            </div>
            <Button type="submit" variant="outline" class="w-full rounded-[4px]">{m.auth_send_code()}</Button>
            <!-- Contribute 979cad5c: the main mailbox is out of reach — the same code, to the confirmed backup address. -->
            <Button
              variant="link"
              type="submit"
              name="to"
              value="backup"
              class="text-muted-foreground h-auto w-full p-0 font-normal underline-offset-2"
              data-testid="send-code-backup">{m.login_send_code_backup()}</Button
            >
            {#if form && 'message' in form && form.message}
              <ErrorNotice
                class="text-xs"
                error={form.message}
                agent={'agent' in form ? form.agent : null}
                attempted="Sending a sign-in code by email"
              />
            {/if}
          </form>
          {/if}

          {#if data.openJoin}
            <p class="text-muted-foreground text-center text-xs" data-testid="auth-join-link">
              {m.auth_not_member_yet()}
              <a href={resolve('/signup')} class="text-foreground underline-offset-2 hover:underline"
                >{m.auth_join()}</a
              >
            </p>
          {:else if data.signupOpen && !demo}
            <p class="text-muted-foreground text-center text-xs" data-testid="auth-signup-link">
              {m.auth_no_account()}
              <a href={resolve('/signup')} class="text-foreground underline-offset-2 hover:underline"
                >{m.auth_sign_up()}</a
              >
            </p>
          {/if}
        {/snippet}

        {#if demo}
          <details open={teamSignInOpen} class="border-t border-border pt-3">
            <summary
              class="text-muted-foreground hover:text-foreground cursor-pointer text-center text-xs select-none"
              data-testid="team-sign-in-toggle"
            >
              {m.auth_team_sign_in()}
            </summary>
            <div class="mt-4 space-y-4">
              {@render teamSignInContent()}
            </div>
          </details>
        {:else}
          {@render teamSignInContent()}
        {/if}
      {/if}
    </Card.Content>
  </Card.Root>
</PublicFrame>

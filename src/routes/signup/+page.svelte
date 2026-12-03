<script lang="ts">
  import { docTitle } from '$lib/shell/title'
  import PublicFrame from '$lib/components/page/public-frame.svelte'
  import type { ActionData } from './$types'
  import type { PageData } from './$types'
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import { signupPlanSubtitle } from '$lib/auth/signup-plan'
  import AuthSocialButtons from '$lib/components/auth-social-buttons.svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import * as Card from '$lib/components/ui/card'
  import { Label } from '$lib/components/ui/label'
  import { websiteLegalUrl } from '$lib/legal/website-legal-urls'
  import AuthCodeStep from '$lib/components/auth-code-step.svelte'
  import { m } from '$lib/paraglide/messages.js'
  import { signUpCodeRequestSchema } from '$lib/validation/auth'

  const websiteOrigin = (import.meta.env.PUBLIC_WEBSITE_ORIGIN ?? '').replace(/\/$/, '')
  const termsHref = websiteLegalUrl('terms', websiteOrigin)
  const privacyHref = websiteLegalUrl('privacy', websiteOrigin)
  const imprintHref = websiteLegalUrl('imprint', websiteOrigin)

  let { data, form }: { data: PageData; form: ActionData } = $props()

  let email = $state('')
  let acceptTerms = $state(false)
  let fieldErrors = $state<{ email?: string; acceptTerms?: string }>({})

  const codeStep = $derived(form?.step === 'code' && typeof form.email === 'string')

  function validate() {
    const result = signUpCodeRequestSchema.safeParse({
      email,
      acceptTerms: acceptTerms ? 'on' : undefined,
    })
    if (result.success) {
      fieldErrors = {}
      return true
    }
    const flat = result.error.flatten().fieldErrors
    fieldErrors = { email: flat.email?.[0], acceptTerms: flat.acceptTerms?.[0] }
    return false
  }
</script>

<svelte:head><title>{docTitle(data.openJoin ? m.auth_join() : m.auth_sign_up())}</title></svelte:head>

<PublicFrame
  title={data.openJoin
    ? data.companyName
      ? m.auth_signup_join_company({ company: data.companyName })
      : m.auth_signup_join_the_company()
    : m.auth_signup_create_title()}
  subtitle={data.openJoin
    ? m.auth_signup_join_subtitle()
    : data.plan
      ? signupPlanSubtitle(data.plan)
      : null}
  back
>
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
          askName={data.openJoin}
        />
      {:else}
        <form
          method="post"
          action="?/sendCode"
          use:enhance
          class="space-y-4"
          onsubmit={(e) => {
            if (!validate()) e.preventDefault()
          }}
        >
          <div class="space-y-1">
            <label class="flex items-start gap-2 text-xs leading-snug" for="accept-terms">
              <input
                id="accept-terms"
                type="checkbox"
                name="acceptTerms"
                value="on"
                bind:checked={acceptTerms}
                class="mt-0.5 size-3.5 shrink-0"
                aria-describedby={fieldErrors.acceptTerms ? 'accept-terms-error' : undefined}
              />
              <span>
                {m.auth_signup_accept_before()}
                <a
                  href={termsHref}
                  class="text-foreground underline underline-offset-2"
                  target="_blank"
                  rel="noopener noreferrer external"
                >
                  {m.auth_signup_terms()}
                </a>
                {m.auth_signup_accept_and()}
                <a
                  href={privacyHref}
                  class="text-foreground underline underline-offset-2"
                  target="_blank"
                  rel="noopener noreferrer external"
                >
                  {m.auth_signup_privacy()}
                </a>
                {m.auth_signup_accept_after()}
                <span class="text-muted-foreground">
                  (
                  <a
                    href={imprintHref}
                    class="underline underline-offset-2"
                    target="_blank"
                    rel="noopener noreferrer external"
                  >
                    {m.auth_signup_imprint()}
                  </a>
                  )
                </span>
              </span>
            </label>
            {#if fieldErrors.acceptTerms}
              <p id="accept-terms-error" class="text-destructive text-xs">
                {fieldErrors.acceptTerms}
              </p>
            {/if}
          </div>

          {#if data.socialProviders.length > 0}
            <AuthSocialButtons providers={data.socialProviders} disabled={!acceptTerms} />
            {#if !acceptTerms}
              <p class="text-muted-foreground text-xs">
                {m.auth_signup_accept_first()}
              </p>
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

          <div class="space-y-1">
            <Label for="email">{m.auth_email_label()}</Label>
            <input
              id="email"
              type="email"
              name="email"
              autocomplete="email"
              bind:value={email}
              class="border-input bg-card text-foreground h-9 w-full border px-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
              aria-describedby={fieldErrors.email ? 'email-error' : undefined}
            />
            {#if fieldErrors.email}
              <p id="email-error" class="text-destructive text-xs">{fieldErrors.email}</p>
            {/if}
          </div>
          <p class="text-muted-foreground text-xs">{m.auth_signup_no_password()}</p>
          <Button type="submit" class="w-full rounded-[4px]" data-testid="signup-submit"
            >{data.openJoin ? m.auth_join() : m.auth_signup_create_account()}</Button
          >
          {#if form && 'message' in form && form.message}
            <ErrorNotice
              class="text-xs"
              error={form.message}
              agent={'agent' in form ? form.agent : null}
              attempted="Sending a sign-up code by email"
            />
          {/if}
        </form>

        <p class="text-muted-foreground text-center text-xs">
          {m.auth_signup_have_account()}
          <a href={resolve('/login')} class="text-foreground underline-offset-2 hover:underline"
            >{m.auth_sign_in()}</a
          >
        </p>
      {/if}
    </Card.Content>
  </Card.Root>
</PublicFrame>

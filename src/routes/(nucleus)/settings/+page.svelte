<script lang="ts">
  import type { PageProps } from './$types'
  import LoaderCircle from '@lucide/svelte/icons/loader-circle'
  import LogOut from '@lucide/svelte/icons/log-out'
  import { enhance } from '$app/forms'
  import { goto, invalidateAll } from '$app/navigation'
  import { resolve } from '$app/paths'
  import { resetPostHog } from '$lib/analytics/posthog-client'
  import { requestSignOut } from '$lib/auth/sign-out'
  import BackupEmailSettings from '$lib/components/backup-email-settings.svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import InteractionsSettings from '$lib/components/interactions/interactions-settings.svelte'
  import ProfileEditor from '$lib/components/profile-editor.svelte'
  import RecapSettings from '$lib/components/recap/recap-settings.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { UI_LOCALE_OPTIONS } from '$lib/i18n/ui-locale'
  import { m } from '$lib/paraglide/messages.js'
  import { getLocale, setLocale } from '$lib/paraglide/runtime'
  import PushDevices from '$lib/pwa/push-devices.svelte'
  import { docTitle } from '$lib/shell/title'
  import ThemeSwitch from '$lib/theme/theme-switch.svelte'

  /**
   * Settings → Account: this person's profile (names + picture — the same
   * editor as the profile step), email and sign-out. Sign-in is
   * passwordless, so there is no password form. The company-wide sections
   * are in the settings sub-navigation above.
   */
  let { data, form }: PageProps = $props()

  let signingOut = $state(false)
  let signOutError = $state<string | null>(null)
  /** Why signing out was held back (it would end the only way back in); null when it wasn't. */
  let lockout = $state<string | null>(null)

  async function signOut(confirmLockout = false) {
    if (signingOut) return
    signingOut = true
    signOutError = null
    try {
      const r = await requestSignOut(confirmLockout)
      if (!r.ok) {
        lockout = r.lockout
        return
      }
      lockout = null
      resetPostHog()
      await goto(resolve('/login'), { invalidateAll: true })
    } catch (err) {
      signOutError = err instanceof Error ? err.message : String(err)
    } finally {
      signingOut = false
    }
  }
</script>

<svelte:head>
  <title>{docTitle(m.settings_section_account(), m.settings_title())}</title>
</svelte:head>

<h2 class="text-base font-semibold tracking-tight">{m.settings_section_account()}</h2>
<p class="mt-1 text-sm text-foreground/60">
  {m.settings_account_signed_in_as()} <span class="font-medium text-foreground">{data.user.email}</span>{m.settings_account_sign_in_how()}
</p>

<div class="mt-8 max-w-2xl space-y-6" data-testid="settings-account">
  <section class="space-y-4 rounded-lg border border-border p-4" data-testid="settings-profile">
    <div>
      <h3 class="text-sm font-medium">{m.settings_account_profile()}</h3>
      <p class="text-xs text-foreground/60">
        {m.settings_account_profile_help()}
      </p>
    </div>
    <ProfileEditor
      profile={data.profile}
      submitLabel={m.settings_account_save_profile()}
      onsaved={() => invalidateAll()}
      onpicture={() => invalidateAll()}
    />
  </section>

  <section
    class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-4"
    data-testid="settings-appearance"
  >
    <div>
      <h3 class="text-sm font-medium">{m.settings_account_appearance()}</h3>
      <p class="text-xs text-muted-foreground">
        {m.settings_account_appearance_help()}
      </p>
    </div>
    <ThemeSwitch testid="settings-theme-switch" />
  </section>

  <section
    class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-4"
    data-testid="settings-language"
  >
    <div>
      <h3 class="text-sm font-medium">{m.my_language_title()}</h3>
      <p class="text-xs text-muted-foreground">{m.my_language_help()}</p>
    </div>
    <form
      method="post"
      action="?/setLanguage"
      use:enhance={() =>
        async ({ result, update }) => {
          await update({ reset: false })
          if (result.type !== 'success') return
          const next = (result.data as { language?: { effective: 'en' | 'de' } } | undefined)
            ?.language?.effective
          if (next && next !== getLocale()) setLocale(next)
        }}
    >
      <select
        name="locale"
        aria-label={m.my_language_title()}
        class="border border-border bg-background px-2 py-1 text-sm"
        data-testid="settings-language-select"
        value={data.language.locale ?? 'company'}
        onchange={(e) => e.currentTarget.form?.requestSubmit()}
      >
        <option value="company"
          >{m.my_language_company({
            language:
              UI_LOCALE_OPTIONS.find((o) => o.value === (data.language.companyDefault ?? 'en'))
                ?.label ?? '',
          })}</option
        >
        {#each UI_LOCALE_OPTIONS as option (option.value)}
          <option value={option.value}>{option.label}</option>
        {/each}
      </select>
    </form>
    {#if form && 'languageError' in form && form.languageError}
      <ErrorNotice
        class="text-xs"
        error={form.languageError}
        agent={null}
        attempted={m.settings_account_language_attempted()}
      />
    {/if}
  </section>

  <InteractionsSettings
    interactions={data.interactions}
    form={form && 'interactionsAction' in form ? form : null}
  />

  <BackupEmailSettings
    backup={data.backup}
    error={form && 'backupError' in form ? (form.backupError ?? null) : null}
  />

  <PushDevices devices={data.pushDevices} onchanged={() => invalidateAll()} />

  <RecapSettings />

  <form
    method="post"
    action="?/changeEmail"
    use:enhance
    class="space-y-3 rounded-lg border border-border p-4"
  >
    <label class="block space-y-1.5">
      <span class="text-sm font-medium">{m.settings_account_change_email()}</span>
      <Input type="email" name="newEmail" placeholder={m.settings_account_email_placeholder()} autocomplete="email" />
    </label>
    <Button type="submit" variant="outline" size="sm">{m.settings_account_update_email()}</Button>
    {#if form?.emailMessage}
      <p class="text-xs text-foreground/60" role="status">{form.emailMessage}</p>
    {/if}
  </form>

  <div
    class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-4"
  >
    <div>
      <p class="text-sm font-medium">{m.nav_menu_sign_out()}</p>
      <p class="text-xs text-foreground/60">{m.settings_account_sign_out_help()}</p>
    </div>
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={signingOut}
      onclick={() => void signOut()}
      data-testid="settings-sign-out"
    >
      {#if signingOut}
        <LoaderCircle class="size-4 shrink-0 animate-spin" strokeWidth={1.75} />
      {:else}
        <LogOut class="size-4 shrink-0" strokeWidth={1.75} />
      {/if}
      {m.nav_menu_sign_out()}
    </Button>
    {#if lockout}
      <div class="w-full space-y-1.5 text-xs" role="alert" data-testid="sign-out-lockout">
        <p class="text-destructive">{lockout}</p>
        <p class="flex gap-3">
          <a href={resolve('/settings/passkeys')} class="underline underline-offset-4"
            >{m.nav_menu_add_passkey()}</a
          >
          <button
            type="button"
            class="underline underline-offset-4"
            onclick={() => void signOut(true)}
            data-testid="sign-out-anyway">{m.nav_menu_sign_out_anyway()}</button
          >
        </p>
      </div>
    {/if}
    {#if signOutError}
      <ErrorNotice
        class="w-full text-xs"
        error={signOutError}
        attempted={m.settings_account_sign_out_attempted()}
      />
    {/if}
  </div>
</div>

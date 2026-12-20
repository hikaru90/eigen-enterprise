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
  import SettingsField from '$lib/components/settings/settings-field.svelte'
  import SettingsHeader from '$lib/components/settings/settings-header.svelte'
  import SettingsRow from '$lib/components/settings/settings-row.svelte'
  import SettingsRows from '$lib/components/settings/settings-rows.svelte'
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

<SettingsHeader title={m.settings_section_account()}>
  {#snippet description()}
    {m.settings_account_signed_in_as()} <span class="font-medium text-foreground">{data.user.email}</span>{m.settings_account_sign_in_how()}
  {/snippet}
</SettingsHeader>

<div class="mt-8 space-y-8" data-testid="settings-account">
  <SettingsField label={m.settings_account_profile()} help={m.settings_account_profile_help()} testid="settings-profile">
    <ProfileEditor
      profile={data.profile}
      submitLabel={m.settings_account_save_profile()}
      onsaved={() => invalidateAll()}
      onpicture={() => invalidateAll()}
    />
  </SettingsField>

  <SettingsField label={m.settings_account_change_email()} help={m.settings_account_email_help()} for="settings-new-email">
    <form method="post" action="?/changeEmail" use:enhance class="flex flex-wrap items-center gap-2">
      <Input
        id="settings-new-email"
        type="email"
        name="newEmail"
        placeholder={m.settings_account_email_placeholder()}
        autocomplete="email"
        class="h-10 min-w-56 flex-1"
      />
      <Button type="submit" variant="outline" class="h-10">{m.settings_account_update_email()}</Button>
    </form>
    {#if form?.emailMessage}
      <p class="mt-2 text-xs text-muted-foreground" role="status">{form.emailMessage}</p>
    {/if}
  </SettingsField>

  <BackupEmailSettings
    backup={data.backup}
    error={form && 'backupError' in form ? (form.backupError ?? null) : null}
  />

  <SettingsRows title={m.settings_account_preferences()} class="pt-4">
    <SettingsRow
      title={m.settings_account_appearance()}
      help={m.settings_account_appearance_help()}
      testid="settings-appearance"
    >
      {#snippet control()}<ThemeSwitch testid="settings-theme-switch" />{/snippet}
    </SettingsRow>
    <SettingsRow title={m.my_language_title()} help={m.my_language_help()} testid="settings-language">
      {#snippet control()}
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
            class="h-9 rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
      {/snippet}
      {#if form && 'languageError' in form && form.languageError}
        <ErrorNotice
          class="text-xs"
          error={form.languageError}
          agent={null}
          attempted={m.settings_account_language_attempted()}
        />
      {/if}
    </SettingsRow>
    <RecapSettings />
  </SettingsRows>

  <InteractionsSettings
    interactions={data.interactions}
    form={form && 'interactionsAction' in form ? form : null}
  />

  <PushDevices devices={data.pushDevices} onchanged={() => invalidateAll()} />

  <SettingsRows title={m.settings_account_session()}>
    <SettingsRow title={m.nav_menu_sign_out()} help={m.settings_account_sign_out_help()}>
      {#snippet control()}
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
      {/snippet}
      {#if lockout}
        <div class="space-y-1.5 text-xs" role="alert" data-testid="sign-out-lockout">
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
        <ErrorNotice class="text-xs" error={signOutError} attempted={m.settings_account_sign_out_attempted()} />
      {/if}
    </SettingsRow>
  </SettingsRows>
</div>

<script lang="ts">
  import type { PageProps } from './$types'
  import { enhance } from '$app/forms'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import SettingsHeader from '$lib/components/settings/settings-header.svelte'
  import type { AgentReport } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'

  /**
   * Settings → Sign-in apps: the company's Google and Microsoft OAuth apps for the modules'
   * "Connect with Google / Microsoft". A client of the settings.oauth_app* tools.
   */
  let { data, form }: PageProps = $props()

  const providers = $derived(data.apps.providers)
  type Entry = (typeof data.apps.providers)[number]

  type Feedback = { action?: string; provider?: string; ok?: boolean; error?: string; agent?: AgentReport }
  const feedback = (action: string, provider: string): Feedback | null => {
    const f = form as Feedback | null
    return f && f.action === action && f.provider === provider ? f : null
  }

  let busy = $state<string | null>(null)
  let copied = $state<string | null>(null)

  async function copy(text: string) {
    await navigator.clipboard.writeText(text)
    copied = text
    setTimeout(() => {
      if (copied === text) copied = null
    }, 1500)
  }

  const statusLabel = (p: Entry) =>
    p.conflict
      ? m.settings_sign_in_apps_status_conflict()
      : !p.configured
        ? p.via === 'relay'
          ? m.settings_sign_in_apps_status_relay()
          : m.settings_sign_in_apps_status_not_set_up()
        : p.source === 'server'
          ? m.settings_sign_in_apps_status_server()
          : m.settings_sign_in_apps_status_settings()

  const lists = (p: Entry) => [
    { heading: m.settings_sign_in_apps_redirect_uris(), rows: p.redirectUris.map((u) => ({ value: u, note: '' })) },
    { heading: m.settings_sign_in_apps_scopes(), rows: p.scopes.map((s) => ({ value: s.scope, note: s.usedBy })) },
  ]

  const input =
    'border-input bg-card h-9 w-full border px-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-ring'
  const primary =
    'h-9 bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50'
  const secondary =
    'h-9 border border-border px-3 text-xs hover:border-primary disabled:cursor-not-allowed disabled:opacity-50'
  const link = 'underline underline-offset-2 hover:text-foreground'
</script>

<svelte:head>
  <title>{docTitle(m.settings_sign_in_apps_title(), m.settings_title())}</title>
</svelte:head>

<SettingsHeader title={m.settings_sign_in_apps_title()}>
  {#snippet description()}
    {m.settings_sign_in_apps_intro()}
  {/snippet}
</SettingsHeader>

{#each providers as p (p.provider)}
  <section class="mt-8 space-y-4 border border-border p-4" data-testid={`sign-in-apps-${p.provider}`}>
    <div class="flex flex-wrap items-baseline justify-between gap-2">
      <h3 class="text-sm font-semibold">{p.label}</h3>
      <span
        class="text-xs {p.conflict ? 'text-destructive' : p.configured ? 'text-foreground/70' : 'text-muted-foreground'}"
        data-testid={`sign-in-apps-${p.provider}-status`}>{statusLabel(p)}</span
      >
    </div>
    <p
      class="text-xs {p.via === null ? 'text-foreground/60' : 'text-foreground/80'}"
      data-testid={`sign-in-apps-${p.provider}-via`}
    >
      {#if p.via === 'relay'}
        {m.settings_sign_in_apps_via_relay()}
      {:else if p.via === 'own'}
        {m.settings_sign_in_apps_via_own()}
      {:else}
        {m.settings_sign_in_apps_via_none({ reason: p.relayReason ?? '' })}
      {/if}
    </p>
    {#if p.via === 'relay'}
      <p class="text-xs text-muted-foreground">{m.settings_sign_in_apps_switch_note()}</p>
    {/if}

    <!-- The own-app guide and form: collapsed while eigenEnterprise's sign-in is in use. -->
    <details class="space-y-4" open={p.via !== 'relay'} data-testid={`sign-in-apps-${p.provider}-own`}>
      <summary class="cursor-pointer text-xs font-medium">{m.settings_sign_in_apps_own_app_summary()}</summary>
    {#if p.conflict}
      <p class="text-xs text-destructive">{p.conflict}</p>
    {/if}
    {#if p.source === 'server'}
      <p class="text-xs text-foreground/60">{m.settings_sign_in_apps_server_note()}</p>
    {/if}

    {#if !p.configured}
      <div class="space-y-1">
        <h4 class="text-xs font-medium">{m.settings_sign_in_apps_guide_heading()}</h4>
        <ol class="list-decimal space-y-1 pl-5 text-xs text-foreground/70">
          {#if p.provider === 'google'}
            <li>
              {m.settings_sign_in_apps_google_step_project_before()}
              <a class={link} href="https://console.cloud.google.com" target="_blank" rel="noopener noreferrer"
                >console.cloud.google.com</a
              >{m.settings_sign_in_apps_google_step_project_after()}
            </li>
            <li>{m.settings_sign_in_apps_google_step_apis()}</li>
            <li>{m.settings_sign_in_apps_google_step_consent()}</li>
            <li>{m.settings_sign_in_apps_google_step_client()}</li>
            <li>{m.settings_sign_in_apps_google_step_paste()}</li>
          {:else}
            <li>
              {m.settings_sign_in_apps_microsoft_step_register_before()}
              <a class={link} href="https://entra.microsoft.com" target="_blank" rel="noopener noreferrer"
                >entra.microsoft.com</a
              >{m.settings_sign_in_apps_microsoft_step_register_after()}
            </li>
            <li>{m.settings_sign_in_apps_microsoft_step_redirect()}</li>
            <li>{m.settings_sign_in_apps_microsoft_step_permissions()}</li>
            <li>{m.settings_sign_in_apps_microsoft_step_secret()}</li>
            <li>{m.settings_sign_in_apps_microsoft_step_paste()}</li>
          {/if}
        </ol>
      </div>
    {/if}

    {#each lists(p) as list (list.heading)}
      <div class="space-y-1">
        <h4 class="text-xs font-medium">{list.heading}</h4>
        <ul class="space-y-1">
          {#each list.rows as row (row.value)}
            <li class="flex items-center gap-2">
              <code class="min-w-0 flex-1 break-all bg-muted px-2 py-1 font-mono text-xs">{row.value}</code>
              {#if row.note}<span class="hidden text-xs text-muted-foreground sm:inline">{row.note}</span>{/if}
              <button
                type="button"
                class="h-7 shrink-0 border border-border px-2 text-xs hover:border-primary"
                onclick={() => copy(row.value)}
              >
                {copied === row.value ? m.settings_sign_in_apps_copied() : m.settings_sign_in_apps_copy()}
              </button>
            </li>
          {/each}
        </ul>
      </div>
    {/each}

    <form
      method="post"
      action="?/save"
      class="space-y-3"
      use:enhance={() => {
        busy = p.provider
        return async ({ result, update }) => {
          await update({ reset: result.type === 'success' })
          busy = null
        }
      }}
    >
      <input type="hidden" name="provider" value={p.provider} />
      <div class="space-y-1">
        <label class="text-xs" for={`sia-${p.provider}-id`}>{m.settings_sign_in_apps_client_id()}</label>
        <input id={`sia-${p.provider}-id`} name="clientId" class={input} required autocomplete="off" value={p.clientId ?? ''} />
      </div>
      <div class="space-y-1">
        <label class="text-xs" for={`sia-${p.provider}-secret`}>{m.settings_sign_in_apps_client_secret()}</label>
        <input id={`sia-${p.provider}-secret`} name="clientSecret" type="password" class={input} required autocomplete="off" />
        <p class="text-xs text-muted-foreground">{m.settings_sign_in_apps_secret_help()}</p>
      </div>
      {#if p.provider === 'microsoft'}
        <div class="space-y-1">
          <label class="text-xs" for={`sia-${p.provider}-tenant`}>{m.settings_sign_in_apps_tenant()}</label>
          <input
            id={`sia-${p.provider}-tenant`}
            name="tenant"
            class={input}
            required
            autocomplete="off"
            placeholder="common"
            value={p.tenant ?? ''}
          />
          <p class="text-xs text-muted-foreground">{m.settings_sign_in_apps_tenant_help()}</p>
        </div>
      {/if}
      <div class="flex flex-wrap gap-2">
        <button type="submit" class={primary} disabled={busy !== null} data-testid={`sign-in-apps-${p.provider}-save`}>
          {m.settings_sign_in_apps_save()}
        </button>
        {#if p.source === 'settings'}
          <button
            type="submit"
            formaction="?/clear"
            formnovalidate
            class={secondary}
            disabled={busy !== null}
            data-testid={`sign-in-apps-${p.provider}-clear`}
          >
            {m.settings_sign_in_apps_remove()}
          </button>
        {/if}
      </div>
      {#if feedback('save', p.provider)?.ok}
        <p class="text-xs text-foreground/70">{m.settings_sign_in_apps_saved()}</p>
      {/if}
      {#if feedback('clear', p.provider)?.ok}
        <p class="text-xs text-foreground/70">{m.settings_sign_in_apps_removed()}</p>
      {/if}
      {#each ['save', 'clear'] as which (which)}
        {#if feedback(which, p.provider)?.error}
          <ErrorNotice
            class="text-xs"
            error={feedback(which, p.provider)?.error ?? ''}
            agent={feedback(which, p.provider)?.agent ?? null}
            attempted={which === 'save' ? `Saving the ${p.label} sign-in app` : `Removing the ${p.label} sign-in app`}
          />
        {/if}
      {/each}
    </form>
    </details>
  </section>
{/each}

<script lang="ts">
  import { resolve } from '$app/paths'
  import CopyAgentInstructions from '$lib/components/copy-agent-instructions.svelte'
  import Wordmark from '$lib/components/page/wordmark.svelte'
  import { Button } from '$lib/components/ui/button'
  import type { AgentReport } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'
  import { pluginOffMessage, type PluginOff } from '$lib/plugins/routes'
  import { docTitle } from '$lib/shell/title'

  /**
   * The one error page body. Signed in: the way back is the dashboard. Signed
   * out: the way in is Sign in. Never an old-app link. A 403 is not an error
   * the person caused or can fix: it says plainly that the page is not
   * theirs and who can help (Contribute `2bda4814`) — no status code, no
   * "Forbidden". A switched-off plugin (the plugin gate) says just that, and
   * who can switch it on: the owner/admins get the way to Settings → Plugins.
   */
  let {
    status,
    message,
    signedIn,
    pluginOff = null,
    agent = null,
  }: {
    status: number
    message: string | null | undefined
    signedIn: boolean
    pluginOff?: PluginOff | null
    /** The server's agent report (App.Error.agent), for "Copy agent instructions". */
    agent?: AgentReport | null
  } = $props()

  const isNotFound = $derived(status === 404 && !pluginOff)
  const isForbidden = $derived(status === 403)
  const heading = $derived(
    pluginOff
      ? pluginOffMessage(pluginOff.name)
      : isNotFound
        ? m.ui_error_not_found()
        : isForbidden
          ? m.ui_error_no_access()
          : m.ui_error_something_wrong(),
  )
</script>

<svelte:head>
  <title>{docTitle(heading)}</title>
</svelte:head>

<div
  class="mx-auto flex w-full max-w-md flex-col items-center px-5 pt-16 pb-16 text-center"
  data-testid="error-page"
>
  {#if !signedIn}
    <div class="mb-8"><Wordmark /></div>
  {/if}
  {#if !isForbidden && !pluginOff}
    <p class="text-xs text-muted-foreground tabular-nums">{m.ui_error_status({ status })}</p>
  {/if}
  <h1 class="mt-2 text-xl font-semibold tracking-tight">{heading}</h1>
  {#if pluginOff}
    <p class="mt-2 text-sm text-foreground/60" data-testid="plugin-off">
      {#if pluginOff.canManage}
        {m.ui_error_plugin_off_manage()}
      {:else}
        {m.ui_error_plugin_off_ask()}
      {/if}
    </p>
    {#if pluginOff.canManage}
      <Button
        href={resolve('/settings/modules')}
        class="mt-8"
        size="lg"
        data-testid="plugin-off-switch">{m.ui_error_open_plugins()}</Button
      >
    {/if}
  {:else if isNotFound}
    <p class="mt-2 text-sm text-foreground/60">{m.ui_error_address_gone()}</p>
  {:else if isForbidden}
    <p class="mt-2 text-sm text-foreground/60" data-testid="error-no-access">
      {m.ui_error_ask_owner()}
    </p>
  {:else if message}
    <p class="mt-2 text-xs text-foreground/60">{message}</p>
  {/if}
  {#if !pluginOff}
    <div class="mt-4 flex w-full flex-col items-center gap-2">
      <CopyAgentInstructions
        error={`${heading} (error ${status})${message ? `: ${message}` : ''}`}
        {agent}
        attempted={`Opening this page (HTTP ${status})`}
      />
    </div>
  {/if}
  {#if signedIn}
    <Button
      href={resolve('/')}
      class={pluginOff?.canManage ? 'mt-3' : 'mt-8'}
      size="lg"
      variant={pluginOff?.canManage ? 'outline' : 'default'}
      data-testid="error-back">{m.ui_error_back_dashboard()}</Button
    >
  {:else}
    <Button href={resolve('/login')} class="mt-8" size="lg" data-testid="error-back">{m.auth_sign_in()}</Button
    >
  {/if}
</div>

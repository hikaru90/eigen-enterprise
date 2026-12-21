<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import { resolve } from '$app/paths'
  import CopyAgentInstructions from '$lib/components/copy-agent-instructions.svelte'
  import Wordmark from '$lib/components/page/wordmark.svelte'
  import { Button } from '$lib/components/ui/button'
  import type { AgentReport } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'

  /**
   * The one error page body. Signed in: the way back is the dashboard. Signed
   * out: the way in is Sign in. Never an old-app link. A 403 is not an error
   * the person caused or can fix: it says plainly that the page is not
   * theirs and who can help (Contribute `2bda4814`) — no status code, no
   * "Forbidden". (A switched-off module is not an error page: it opens inside
   * the shell — $lib/components/page/module-off-page.svelte.)
   */
  let {
    status,
    message,
    signedIn,
    agent = null,
  }: {
    status: number
    message: string | null | undefined
    signedIn: boolean
    /** The server's agent report (App.Error.agent), for "Copy agent instructions". */
    agent?: AgentReport | null
  } = $props()

  const isNotFound = $derived(status === 404)
  const isForbidden = $derived(status === 403)
  const heading = $derived(
    isNotFound ? m.ui_error_not_found() : isForbidden ? m.ui_error_no_access() : m.ui_error_something_wrong(),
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
  {#if !isForbidden}
    <p class="text-xs text-muted-foreground tabular-nums">{m.ui_error_status({ status })}</p>
  {/if}
  <Heading level={1} class="mt-2">{heading}</Heading>
  {#if isNotFound}
    <p class="mt-2 text-sm text-foreground/60">{m.ui_error_address_gone()}</p>
  {:else if isForbidden}
    <p class="mt-2 text-sm text-foreground/60" data-testid="error-no-access">
      {m.ui_error_ask_owner()}
    </p>
  {:else if message}
    <p class="mt-2 text-xs text-foreground/60">{message}</p>
  {/if}
  <div class="mt-4 flex w-full flex-col items-center gap-2">
    <CopyAgentInstructions
      error={`${heading} (error ${status})${message ? `: ${message}` : ''}`}
      {agent}
      attempted={`Opening this page (HTTP ${status})`}
    />
  </div>
  {#if signedIn}
    <Button href={resolve('/')} class="mt-8" data-testid="error-back">{m.ui_error_back_dashboard()}</Button
    >
  {:else}
    <Button href={resolve('/login')} class="mt-8" data-testid="error-back">{m.auth_sign_in()}</Button
    >
  {/if}
</div>

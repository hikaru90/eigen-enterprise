<script lang="ts">
  import { resolve } from '$app/paths'
  import { authClient } from '$lib/auth-client'
  import { Button } from '$lib/components/ui/button'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * "Create your passkey" right after an account is made from a link (invite, claim): the way back
   * in without an email code. Skipping asks once, with the consequence spelled out.
   */
  let {
    email,
    passkeyName,
    doneHref,
    skipWarning,
    testId,
  }: {
    /** The signed-in account, shown so the person knows what the passkey is for. */
    email: string
    /** Name the passkey gets in Settings → Passkeys. */
    passkeyName: string
    /** The route to go to once the passkey exists, or after skipping. */
    doneHref: '/' | '/messages'
    /** Why skipping is risky here, in plain words. */
    skipWarning: string
    /** data-testid prefix (`invite`, `claim`). */
    testId: string
  } = $props()

  let busy = $state(false)
  let error = $state<string | null>(null)
  let confirmSkip = $state(false)

  async function createPasskey() {
    busy = true
    error = null
    try {
      const res = await authClient.passkey.addPasskey({ name: passkeyName })
      if (res?.error) {
        error =
          ('code' in res.error && res.error.code === 'canceled') ||
          /cancel/i.test(res.error.message ?? '')
            ? m.auth_passkey_cancelled_retry()
            : res.error.message || m.auth_passkey_not_created()
        return
      }
      window.location.href = resolve(doneHref)
    } catch (err) {
      error = err instanceof Error ? err.message : m.auth_passkey_not_created()
    } finally {
      busy = false
    }
  }
</script>

<div class="space-y-4" data-testid="{testId}-passkey-step">
  <p class="text-xs">
    {m.auth_passkey_explain()}
    {m.auth_passkey_signed_in_as()} <strong>{email}</strong>.
  </p>
  <Button
    type="button"
    class="w-full rounded-[4px]"
    onclick={createPasskey}
    disabled={busy}
    data-testid="{testId}-create-passkey"
  >
    {busy ? m.auth_passkey_waiting_device() : m.auth_passkey_create()}
  </Button>
  {#if error}
    <ErrorNotice
      class="text-xs"
      testid="{testId}-passkey-error"
      {error}
      attempted="Creating a passkey right after joining (browser WebAuthn prompt)"
    />
  {/if}
  {#if confirmSkip}
    <div
      class="space-y-2 rounded-[4px] border border-destructive/40 bg-destructive/5 p-3 text-xs"
      role="alert"
      data-testid="{testId}-skip-warning"
    >
      <p>{skipWarning}</p>
      <a
        href={resolve(doneHref)}
        class="underline underline-offset-4"
        data-testid="{testId}-skip-confirm">{m.auth_passkey_continue_without()}</a
      >
    </div>
  {:else}
    <p class="text-muted-foreground text-xs">
      <Button
        variant="link"
        class="h-auto px-0 text-[length:inherit] text-inherit underline"
        onclick={() => (confirmSkip = true)}
        data-testid="{testId}-skip-passkey">{m.auth_passkey_skip()}</Button
      >
    </p>
  {/if}
</div>

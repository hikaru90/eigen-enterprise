<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { sessionPlace } from '$lib/auth/session-label'
  import type { PageProps } from './$types'
  import { invalidateAll } from '$app/navigation'
  import { authClient } from '$lib/auth-client'
  import SettingsHeader from '$lib/components/settings/settings-header.svelte'
  import { Badge } from '$lib/components/ui/badge'
  import { Button } from '$lib/components/ui/button'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'

  /** Settings → Passkeys & sessions: ways back in, and where you are signed in. */
  let { data }: PageProps = $props()

  let adding = $state(false)
  let error = $state<string | null>(null)

  function passkeyErrorMessage(err: { message?: string; code?: string }): string {
    if (err.code === 'canceled' || /cancel/i.test(err.message ?? '')) {
      return m.settings_passkeys_cancelled()
    }
    return err.message || m.settings_passkeys_failed()
  }

  async function addPasskey() {
    adding = true
    error = null
    try {
      const res = await authClient.passkey.addPasskey()
      if (res?.error) error = passkeyErrorMessage(res.error)
      else await invalidateAll()
    } catch (err) {
      error = err instanceof Error ? err.message : m.settings_passkeys_failed()
    } finally {
      adding = false
    }
  }

  const day = (iso: string) => new Date(iso).toLocaleDateString()
</script>

<svelte:head>
  <title>{docTitle(m.settings_section_passkeys(), m.settings_title())}</title>
</svelte:head>

<SettingsHeader title={m.settings_section_passkeys()}>
  {#snippet description()}
    {m.settings_passkeys_intro_before()} <span class="font-mono text-xs">{data.origin}</span>{m.settings_passkeys_intro_after()}
  {/snippet}
</SettingsHeader>

<section class="mt-8 space-y-3" data-testid="passkeys">
  <div class="flex flex-wrap items-center justify-between gap-3">
    <Heading level={3}>{m.settings_passkeys_yours()}</Heading>
    <Button type="button" onclick={addPasskey} disabled={adding}>
      {adding ? m.settings_passkeys_waiting() : m.settings_passkeys_add()}
    </Button>
  </div>

  {#if error}
    <ErrorNotice
      class="text-xs"
      {error}
      attempted={m.settings_passkeys_add_attempted()}
    />
  {/if}

  {#if data.passkeys.length}
    <ul class="divide-y divide-border rounded-lg border border-border">
      {#each data.passkeys as pk (pk.id)}
        <li class="flex flex-wrap items-center justify-between gap-3 p-3" data-testid="passkey-row">
          <div class="min-w-0">
            <p class="text-sm">{pk.name}</p>
            <p class="text-xs text-muted-foreground">
              {m.settings_passkeys_row_meta({ kind: pk.syncs ? m.settings_passkeys_synced() : m.settings_passkeys_device_only(), date: day(pk.createdAt) })}
            </p>
          </div>
          {#if pk.backedUp}
            <Badge variant="outline">{m.settings_passkeys_backed_up()}</Badge>
          {:else}
            <Badge>{m.settings_passkeys_this_device()}</Badge>
          {/if}
        </li>
      {/each}
    </ul>
  {:else}
    <p class="text-sm text-foreground/60" data-testid="passkeys-empty">
      {m.settings_passkeys_empty()}
    </p>
  {/if}
</section>

<section class="mt-10 space-y-3" data-testid="sessions">
  <Heading level={3}>{m.settings_passkeys_sessions()}</Heading>
  <ul class="divide-y divide-border rounded-lg border border-border">
    {#each data.sessions as s (s.id)}
      <li class="flex flex-wrap items-center justify-between gap-3 p-3" data-testid="session-row">
        <div class="min-w-0">
          <p class="truncate text-sm" data-testid="session-device">
            {s.device ?? m.settings_passkeys_signed_in_on({ date: day(s.signedInAt) })}
          </p>
          <p class="text-xs text-muted-foreground">
            {[
              s.device
                ? sessionPlace({ ipAddress: s.ipAddress, createdAt: s.signedInAt }, day)
                : s.ipAddress,
              m.settings_passkeys_last_active({ date: day(s.lastActive) }),
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        {#if s.current}<Badge variant="outline">{m.settings_passkeys_this_browser()}</Badge>{/if}
      </li>
    {/each}
  </ul>
</section>

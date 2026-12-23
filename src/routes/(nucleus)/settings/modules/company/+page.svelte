<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import type { PageProps } from './$types'
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import SettingsHeader from '$lib/components/settings/settings-header.svelte'
  import { Button } from '$lib/components/ui/button'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'

  /**
   * Settings → Modules → Company modules (plan/phase-upgrades-u2.md §8): a
   * client of the modules.* tools. Where each module stands and the kernel's
   * own sentence on why; the owner's one-time sharing OK; the deploy that
   * waits for an admin's click; removal (code and data stay).
   */
  let { data, form }: PageProps = $props()

  let confirmingRemove = $state<string | null>(null)

  const STATE: Record<string, () => string> = {
    unpublished: () => m.settings_company_modules_state_unpublished(),
    publishing: () => m.settings_company_modules_state_publishing(),
    deploying: () => m.settings_company_modules_state_deploying(),
    connecting: () => m.settings_company_modules_state_connecting(),
    running: () => m.settings_company_modules_state_running(),
    failed: () => m.settings_company_modules_state_failed(),
    off: () => m.settings_company_modules_state_off(),
  }
  /** One line of what a waiting deploy newly grants (D13); a new outside host reads as such. */
  const NETWORK_WIDEN = 'permissions.network: '
  const widenText = (line: string) =>
    line.startsWith(NETWORK_WIDEN) ? m.settings_company_modules_widen_network({ host: line.slice(NETWORK_WIDEN.length) }) : line
  const resultFor = (id: string | null) => (form && 'id' in form && form.id === id ? form : null)
</script>

<svelte:head>
  <title>{docTitle(m.settings_company_modules_title(), m.settings_title())}</title>
</svelte:head>

<SettingsHeader title={m.settings_company_modules_title()}>
  {#snippet description()}
    {m.settings_company_modules_intro()} <a class="underline" href={resolve('/settings/modules')}>{m.settings_section_plugins()}</a>.
  {/snippet}
</SettingsHeader>

{#if !data.sharing}
  <section class="mt-6 rounded-lg border border-border p-4" data-testid="company-modules-sharing">
    <p class="text-sm font-medium">
      {m.settings_company_modules_sharing()}
    </p>
    {#if data.isOwner}
      <form method="post" action="?/acceptSharing" use:enhance class="mt-3">
        <Button type="submit" data-testid="company-modules-accept-sharing">{m.settings_company_modules_ok()}</Button>
      </form>
    {:else}
      <p class="mt-2 text-xs text-foreground/60">{m.settings_company_modules_owner_ok()}</p>
    {/if}
    {#if form && form.action === 'acceptSharing' && 'error' in form && form.error}
      <ErrorNotice class="mt-3 text-xs" error={form.error} agent={'agent' in form ? form.agent : null} attempted={m.settings_company_modules_sharing_attempted()} />
    {/if}
  </section>
{/if}

{#if data.modules.length === 0}
  <p class="mt-8 text-sm text-foreground/60" data-testid="company-modules-empty">
    {m.settings_company_modules_empty()}
  </p>
{:else}
  <ul class="mt-8 space-y-3" data-testid="company-modules">
    {#each data.modules as mod (mod.id)}
      {@const result = resultFor(mod.id)}
      <li class="rounded-lg border border-border p-4" data-testid={`company-module-${mod.id}`}>
        <div class="flex flex-wrap items-center gap-2">
          <Heading level={3} as="h4">{mod.name}</Heading>
          <span class="text-xs text-foreground/70" data-testid="company-module-state" data-state={mod.state}
            >{STATE[mod.state]?.() ?? mod.state}</span
          >
          {#if mod.version}<span class="text-xs text-muted-foreground">v{mod.version}</span>{/if}
          {#if mod.commit}<span class="font-mono text-xs text-muted-foreground">{mod.commit.slice(0, 12)}</span>{/if}
        </div>
        {#if mod.sentence}
          <p class="mt-1 text-xs text-foreground/70" data-testid="company-module-sentence">{mod.sentence}</p>
        {/if}
        {#if mod.pendingDeploy}
          <form method="post" action="?/deploy" use:enhance class="mt-3 flex items-center gap-2 text-xs">
            <input type="hidden" name="id" value={mod.id} />
            <input type="hidden" name="commit" value={mod.pendingDeploy.commit} />
            <span class="text-foreground/70"
              >{m.settings_company_modules_waiting_deploy({ commit: mod.pendingDeploy.commit.slice(0, 12) })}</span
            >
            <Button type="submit" data-testid="company-module-deploy">{m.settings_company_modules_deploy()}</Button>
          </form>
          {#if mod.pendingDeploy.widens && mod.pendingDeploy.widens.length > 0}
            <div class="mt-2 text-xs text-foreground/70" data-testid="company-module-widens">
              <p>{m.settings_company_modules_widens()}</p>
              <ul class="mt-1 list-disc pl-5">
                {#each mod.pendingDeploy.widens as line (line)}<li class="font-mono">{widenText(line)}</li>{/each}
              </ul>
            </div>
          {/if}
        {/if}
        {#if mod.network.length > 0}
          {@const net = data.network[mod.id]}
          <div class="mt-3 text-xs text-foreground/70" data-testid="company-module-network">
            <p>{m.settings_company_modules_network({ hosts: mod.network.join(', ') })}</p>
            {#if net && 'error' in net}
              <p class="mt-1 text-destructive">{m.settings_company_modules_network_unreadable({ error: net.error })}</p>
            {:else if net && net.refused.length > 0}
              <p class="mt-1">{m.settings_company_modules_network_refused()}</p>
              <ul class="mt-1 space-y-0.5" data-testid="company-module-refused">
                {#each net.refused as r (r.at + r.host)}
                  <li><span class="font-mono">{r.host}{r.port === null ? '' : `:${r.port}`}</span> · {new Date(r.at).toLocaleString()} · {r.reason}</li>
                {/each}
              </ul>
            {/if}
          </div>
        {/if}
        <div class="mt-3 flex gap-2">
          {#if confirmingRemove === mod.id}
            <form method="post" action="?/remove" use:enhance class="flex items-center gap-2 text-xs">
              <input type="hidden" name="id" value={mod.id} />
              <span>{m.settings_company_modules_remove_confirm({ name: mod.name })}</span>
              <Button type="submit" variant="destructive" data-testid="company-module-remove-confirm">{m.settings_company_modules_remove()}</Button>
              <Button type="button" variant="ghost" onclick={() => (confirmingRemove = null)}>{m.settings_modules_cancel()}</Button>
            </form>
          {:else}
            <Button type="button" variant="ghost" onclick={() => (confirmingRemove = mod.id)} data-testid="company-module-remove"
              >{m.settings_company_modules_remove_ellipsis()}</Button
            >
          {/if}
        </div>
        {#if result && 'error' in result && result.error}
          <ErrorNotice class="mt-3 text-xs" error={result.error} agent={'agent' in result ? result.agent : null} attempted={m.settings_company_modules_change_attempted({ id: mod.id })} />
        {:else if result && 'ok' in result && result.ok}
          <p class="mt-3 text-xs text-foreground/60" role="status">{m.settings_company_modules_done()}</p>
        {/if}
      </li>
    {/each}
  </ul>
{/if}

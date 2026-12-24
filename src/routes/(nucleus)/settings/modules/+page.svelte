<script lang="ts">
  import type { StoreEntry } from '../../../../lib/core-modules/company-modules/store-types'
  import type { PageProps } from './$types'
  import { enhance } from '$app/forms'
  import { goto } from '$app/navigation'
  import { resolve } from '$app/paths'
  import PillTabs from '$lib/components/page/pill-tabs.svelte'
  import SettingsHeader from '$lib/components/settings/settings-header.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Text } from '$lib/components/ui/typography'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'
  import { newerThan, type Checked } from './checked'
  import InstalledView from './installed-view.svelte'
  import StoreInstallDialog from './store-install-dialog.svelte'
  import StoreView from './store-view.svelte'

  /**
   * Settings → Modules: what is installed, and the store (`?view=store`, so a link can open it). Both views
   * install and update a module from the store through the same dialog, which first shows what it may do.
   */
  let { data, form }: PageProps = $props()

  const installedHref = resolve('/settings/modules')
  const tabs = $derived([
    { id: 'installed' as const, label: m.settings_modules_view_installed(), href: installedHref },
    { id: 'store' as const, label: m.settings_modules_view_store(), href: `${installedHref}?view=store` },
  ])

  /** What the last check found; null until someone checks. It outlives an install (the form result does not). */
  let checked = $state.raw<Checked | null>(null)
  let checking = $state(false)
  const noneNewer = $derived(
    checked !== null &&
      checked.storeFailed === null &&
      Object.keys(checked.failed).length === 0 &&
      [...data.plugins, ...data.core].every((p) => !p.release || newerThan(checked, p.id, p.release.version) === null) &&
      (!data.own.ok || data.own.modules.every((mod) => newerThan(checked, mod.kernelModuleId, mod.version ?? '0.0.0') === null)),
  )

  let installDialog = $state<ReturnType<typeof StoreInstallDialog> | null>(null)
  let storeView = $state<ReturnType<typeof StoreView> | null>(null)
  const names = $derived(Object.fromEntries([...data.plugins, ...data.core].map((p) => [p.id, p.name])))

  const install = (entry: StoreEntry) => installDialog?.ask({ ...entry, update: entry.action === 'update' })
  /** On this server now: shown where it lives, with whatever it still needs (a key, say). */
  const installed = (id: string) =>
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- installedHref is resolved
    goto(`${installedHref}#plugin-x-${id}`, { invalidateAll: true })
</script>

<svelte:head>
  <title>{docTitle(m.settings_section_plugins(), m.settings_title())}</title>
</svelte:head>

<SettingsHeader title={m.settings_section_plugins()} description={m.settings_modules_intro()} />

<div class="mt-6 flex flex-col gap-6">
  <div class="flex flex-col gap-2">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <PillTabs {tabs} current={data.view} label={m.settings_modules_view_label()} resolved testId="modules-view" />
      {#if data.view === 'store'}
        <Button type="button" onclick={() => storeView?.add()} data-testid="store-add">{m.settings_modules_add()}</Button>
      {:else}
        <form
          method="post"
          action="?/checkVersions"
          class="flex items-center"
          use:enhance={() => {
            checking = true
            return async ({ result, update }) => {
              await update()
              if (result.type === 'success' && result.data && 'newer' in result.data) checked = result.data as unknown as Checked
              checking = false
            }
          }}
        >
          <Button type="submit" variant="outline" disabled={checking} data-testid="plugins-check"
            >{checking ? m.settings_modules_checking() : m.settings_modules_check()}</Button
          >
        </form>
      {/if}
    </div>
    {#if noneNewer && data.view === 'installed'}
      <Text as="p" size="small" role="status" data-testid="plugins-none-newer">{m.settings_modules_none_newer()}</Text>
    {/if}
  </div>

  {#if data.view === 'store' && data.store}
    <StoreView
      bind:this={storeView}
      store={data.store}
      official={data.plugins.filter((p) => p.origin === 'official')}
      own={data.own}
      isOwner={data.isOwner}
      onask={install}
    />
  {:else}
    <InstalledView {data} {form} {checked} {checking} onask={(entry) => installDialog?.ask({ ...entry, update: true })} />
  {/if}
</div>

<StoreInstallDialog bind:this={installDialog} {names} oninstalled={installed} />

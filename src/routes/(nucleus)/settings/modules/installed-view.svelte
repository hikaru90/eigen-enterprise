<script lang="ts">
  import type { StoreEntry } from '../../../../lib/core-modules/company-modules/store-types'
  import type { PageProps } from './$types'
  import type { ModuleRelease, PluginRef, PluginRow } from './+page.server'
  import type { OwnModule } from './modules-data.server'
  import { enhance } from '$app/forms'
  import { page } from '$app/state'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Badge, type BadgeDot } from '$lib/components/ui/badge'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { Switch } from '$lib/components/ui/switch'
  import { Heading, Text } from '$lib/components/ui/typography'
  import { m } from '$lib/paraglide/messages.js'
  import { newerThan, type Checked } from './checked'
  import OwnModuleDetails from './own-module-details.svelte'

  /**
   * Settings → Modules › Installed: the modules added on this server first (from the store, a file or the
   * assistant), then every official one, on or off, its switch and the version that runs. A newer version
   * installs alone, while the app runs, and can be taken back; one from the store shows first what it may
   * newly do. Switching on is direct; switching off asks first and says what goes (the sidebar entry
   * dims, the agent loses its tools) and that its data is kept. The kernel
   * decides: what it refuses is shown on the module, in its words.
   */
  let {
    data,
    form,
    checked,
    checking,
    onask,
  }: Pick<PageProps, 'data' | 'form'> & {
    checked: Checked | null
    checking: boolean
    /** Opens the dialog that shows what the new version may do before it is installed. */
    onask: (entry: Pick<StoreEntry, 'id' | 'name' | 'version'>) => void
  } = $props()

  const official = $derived(data.plugins.filter((p) => p.origin === 'official'))
  const company = $derived(data.plugins.filter((p) => p.origin === 'company'))

  /** Everything added here: a module that never ran is known to its own list only, not to the kernel yet. */
  const addedRows = $derived.by<{ id: string; own: OwnModule | null; plugin: PluginRow | null }[]>(() => {
    const own = data.own.ok ? data.own.modules : []
    return [
      ...own.map((mod) => ({
        id: mod.kernelModuleId,
        own: mod,
        plugin: company.find((p) => p.id === mod.kernelModuleId) ?? null,
      })),
      ...company.filter((p) => !own.some((mod) => mod.kernelModuleId === p.id)).map((p) => ({ id: p.id, own: null, plugin: p })),
    ]
  })
  const STATE: Record<OwnModule['state'], { label: () => string; dot: BadgeDot }> = {
    unpublished: { label: m.settings_company_modules_state_unpublished, dot: 'off' },
    publishing: { label: m.settings_company_modules_state_publishing, dot: 'wait' },
    deploying: { label: m.settings_company_modules_state_deploying, dot: 'wait' },
    connecting: { label: m.settings_company_modules_state_connecting, dot: 'wait' },
    running: { label: m.settings_company_modules_state_running, dot: 'on' },
    failed: { label: m.settings_company_modules_state_failed, dot: 'bad' },
    off: { label: m.settings_company_modules_state_off, dot: 'off' },
  }

  /** The plugin whose switch-off is being confirmed. */
  let confirming = $state<string | null>(null)
  /** The plugin whose switch is being sent. */
  let pending = $state<string | null>(null)
  const activateForms: Record<string, HTMLFormElement> = $state({})

  function requestSwitch(plugin: PluginRow, next: boolean) {
    if (pending) return
    if (next) {
      confirming = null
      activateForms[plugin.id]?.requestSubmit()
    } else {
      confirming = plugin.id
    }
  }

  const sending = (id: string) => () => {
    pending = id
    return async ({ update }: { update: () => Promise<void> }) => {
      await update()
      pending = null
      confirming = null
    }
  }

  const resultFor = (id: string) =>
    form && 'moduleId' in form && form.moduleId === id && form.action !== 'deleteData' ? form : null

  const newerOf = (id: string, release: ModuleRelease) => newerThan(checked, id, release.version)
  /** The always-on modules someone can do something about: a newer or an earlier version, or a check that failed. */
  const coreVersions = $derived(
    data.core.filter(
      (c) => c.release && (newerOf(c.id, c.release) !== null || c.release.back !== null || checked?.failed[c.id] || resultFor(c.id)),
    ),
  )

  const names = (refs: PluginRef[]) => refs.map((r) => r.name).join(', ')
  const activeNames = (refs: PluginRef[]) => names(refs.filter((r) => r.active))

  /** A removed plugin's stored tables (plan/phase-module-tables.md T3): deleted only when its id is typed. */
  let deletingData = $state<string | null>(null)
  let typedId = $state('')
  const dataResult = $derived(form && 'action' in form && form.action === 'deleteData' ? form : null)
  /** A plugin's event line: what it listens to, how far behind it is, and what it gave up on. */
  function eventsLine(events: NonNullable<PluginRow['events']>): string {
    const waiting = events.waitingCapped ? `${events.waiting}+` : String(events.waiting)
    const parts = [m.settings_modules_events({ types: events.types, waiting })]
    if (events.dropped > 0) parts.push(m.settings_modules_events_dropped({ count: events.dropped }))
    return parts.join(' · ')
  }

  function size(bytes: number): string {
    const units = ['B', 'KB', 'MB', 'GB', 'TB']
    let n = bytes
    let i = 0
    while (n >= 1024 && i < units.length - 1) {
      n /= 1024
      i++
    }
    return `${i === 0 || n >= 10 ? Math.round(n) : n.toFixed(1)} ${units[i]}`
  }
</script>

{#snippet versions(id: string, release: ModuleRelease)}
  {@const newer = newerOf(id, release)}
  {@const failed = checked?.failed[id]}
  {#if newer || release.back}
    <div class="mt-3 flex flex-wrap items-center gap-2" data-testid={`plugin-versions-${id}`}>
      {#if newer}
        <form method="post" action="?/install" use:enhance={sending(id)} class="flex items-center">
          <input type="hidden" name="module_id" value={id} />
          <input type="hidden" name="version" value={newer} />
          <Button type="submit" disabled={pending !== null || checking} data-testid={`plugin-update-${id}`}
            >{pending === id ? m.settings_modules_updating() : m.settings_modules_update({ version: newer })}</Button
          >
        </form>
      {/if}
      {#if release.back}
        <form method="post" action="?/goBack" use:enhance={sending(id)} class="flex items-center">
          <input type="hidden" name="module_id" value={id} />
          <Button type="submit" variant="outline" disabled={pending !== null || checking} data-testid={`plugin-back-${id}`}
            >{m.settings_modules_back({ version: release.back })}</Button
          >
        </form>
      {/if}
    </div>
  {/if}
  {#if failed}
    <ErrorNotice
      class="mt-3"
      error={failed.error}
      agent={failed.agent}
      attempted={m.settings_modules_check_attempted({ id })}
    />
  {/if}
{/snippet}

{#snippet outcome(id: string)}
  {@const result = resultFor(id)}
  {#if result?.error}
    <ErrorNotice
      class="mt-3"
      error={result.error}
      agent={'agent' in result ? result.agent : null}
      attempted={result.action === 'install' || result.action === 'goBack'
        ? m.settings_modules_version_attempted({ id })
        : result.action === 'activate' || result.action === 'deactivate'
          ? m.settings_modules_switch_attempted({ id })
          : m.settings_company_modules_change_attempted({ id })}
    />
  {:else if result && 'ok' in result && result.ok}
    <Text as="p" size="small" tone="muted" class="mt-3" role="status">
      {'version' in result
        ? m.settings_modules_version_changed({ version: String(result.version) })
        : result.action === 'activate'
          ? m.settings_modules_switched_on()
          : result.action === 'deactivate'
            ? m.settings_modules_switched_off()
            : result.action === 'secretSet'
              ? m.settings_modules_key_saved()
              : result.action === 'deploy'
                ? m.settings_modules_started()
                : m.settings_company_modules_done()}
    </Text>
  {/if}
{/snippet}

{#snippet moduleItem(id: string, plugin: PluginRow | null, own: OwnModule | null)}
  {@const newer = own ? newerThan(checked, id, own.version ?? '0.0.0') : null}
  {@const highlighted = page.url.hash === `#plugin-${id}`}
  <!-- #plugin-<id> (a switched-off module's page and the store link here): scrolled to and outlined. -->
  <li
    id="plugin-{id}"
    class="scroll-mt-20 rounded-lg border bg-card p-4 {highlighted ? 'border-primary ring-2 ring-primary/20' : 'border-border'}"
    data-testid={`plugin-${id}`}
    data-highlighted={highlighted || undefined}
  >
    <div class="flex items-center gap-4">
      <div class="flex min-w-0 flex-1 flex-col gap-1">
        <div class="flex flex-wrap items-center gap-2">
          <Heading level={3} as="h4" class="min-w-0 wrap-break-word">{own?.name ?? plugin?.name}</Heading>
          {#if plugin}
            <Badge variant="outline" data-testid="plugin-origin"
              >{plugin.origin === 'official'
                ? m.settings_modules_official()
                : own
                  ? own.origin === 'store'
                    ? m.settings_modules_from_store()
                    : m.settings_modules_yours()
                  : m.settings_modules_company()}</Badge
            >
          {/if}
          {#if own}
            <Badge variant="outline" dot={STATE[own.state].dot} data-testid="company-module-state" data-state={own.state}
              >{STATE[own.state].label()}</Badge
            >
          {:else if plugin}
            <Badge variant="outline" dot={plugin.active ? 'on' : 'off'} data-testid="plugin-state"
              >{plugin.active ? m.settings_modules_on() : m.settings_modules_off()}</Badge
            >
          {/if}
          {#if plugin?.release || own?.version}
            <Badge variant="muted" data-testid="plugin-version">{plugin?.release?.version ?? own?.version}</Badge>
          {/if}
        </div>
        {#if plugin?.description}
          <Text as="p" size="small" tone="muted" class="wrap-break-word">{plugin.description}</Text>
        {/if}
        {#if own?.sentence}
          <Text as="p" size="small" class="wrap-break-word" data-testid="company-module-sentence">{own.sentence}</Text>
        {/if}
        {#if plugin}
          {#if plugin.unavailable && !plugin.active}
            <Text as="p" size="small" data-testid={`plugin-unavailable-${id}`}>{m.settings_modules_unavailable()}</Text>
          {:else if plugin.requires.length > 0}
            <Text as="p" size="small" tone="muted">{m.settings_modules_needs({ names: names(plugin.requires) })}</Text>
          {/if}
          {#if plugin.requiredBy.length > 0}
            <Text as="p" size="small" tone="muted">{m.settings_modules_needed_by({ names: names(plugin.requiredBy) })}</Text>
          {/if}
          {#if plugin.events}
            <Text as="p" size="small" tone="muted" data-testid={`plugin-events-${id}`}>{eventsLine(plugin.events)}</Text>
            {#if plugin.events.failing}
              <Text as="p" size="small" tone="destructive" class="wrap-break-word" data-testid={`plugin-events-failing-${id}`}>
                {m.settings_modules_events_failing({
                  attempts: plugin.events.failing.attempts,
                  error: plugin.events.failing.error ?? '',
                })}
              </Text>
            {/if}
          {/if}
        {/if}
      </div>
      {#if plugin}
        <form
          method="post"
          action="?/activate"
          class="hidden"
          use:enhance={sending(id)}
          bind:this={activateForms[id]}
          data-testid={`plugin-activate-form-${id}`}
        >
          <input type="hidden" name="module_id" value={id} />
        </form>
        <Switch
          bind:checked={() => plugin.active, (next) => requestSwitch(plugin, next)}
          disabled={pending !== null || (plugin.unavailable && !plugin.active)}
          aria-label={plugin.active ? m.settings_modules_switch_on_label({ name: plugin.name }) : m.settings_modules_switch_off_label({ name: plugin.name })}
          data-testid={`plugin-switch-${id}`}
        />
      {/if}
    </div>

    {#if plugin && confirming === id}{@render switchOff(plugin)}{/if}
    {#if plugin?.release}{@render versions(id, plugin.release)}{/if}
    {#if own && newer}
      <div class="mt-3 flex items-center">
        <Button
          type="button"
          disabled={pending !== null || checking}
          onclick={() => onask({ id: own.id, name: own.name, version: newer })}
          data-testid={`plugin-update-${id}`}>{m.settings_modules_update({ version: newer })}</Button
        >
      </div>
    {/if}
    {#if own}<OwnModuleDetails {own} pending={pending !== null} sending={sending(id)} />{/if}
    {@render outcome(id)}
  </li>
{/snippet}

{#snippet switchOff(plugin: PluginRow)}
      {@const needers = activeNames(plugin.requiredBy)}
      <form
        method="post"
        action="?/deactivate"
        use:enhance={sending(plugin.id)}
        class="mt-4 rounded-md bg-muted/50 p-4 type-small"
        data-testid={`plugin-confirm-form-${plugin.id}`}
      >
        <div data-testid={`plugin-confirm-${plugin.id}`} class="flex flex-col gap-2">
          <Heading level={3} as="div">{m.settings_modules_confirm_title({ name: plugin.name })}</Heading>
          <ul class="list-disc space-y-1 pl-4 text-foreground/70">
            <li>{m.settings_modules_confirm_dimmed()}</li>
            <li>
              {plugin.tools.length > 0
                ? m.settings_modules_confirm_tools({ count: plugin.tools.length })
                : m.settings_modules_confirm_no_tools()}
            </li>
            {#if needers}
              <li class="text-destructive">
                {plugin.requiredBy.filter((r) => r.active).length === 1
                  ? m.settings_modules_confirm_needed_one({ names: needers })
                  : m.settings_modules_confirm_needed_other({ names: needers })}
              </li>
            {/if}
            <li>{m.settings_modules_confirm_kept()}</li>
          </ul>
          <input type="hidden" name="module_id" value={plugin.id} />
          <div class="flex items-center gap-2 pt-1">
            <Button type="submit" variant="destructive" disabled={pending !== null || checking}
              >{m.settings_modules_switch_off()}</Button
            >
            <Button type="button" variant="ghost" onclick={() => (confirming = null)}
              >{m.settings_modules_cancel()}</Button
            >
          </div>
        </div>
      </form>
{/snippet}

<div class="flex flex-col gap-8" data-testid="settings-plugins">
  {#if addedRows.length > 0 || !data.own.ok || (form?.action === 'remove' && 'ok' in form)}
    <section class="flex flex-col gap-3" data-testid="own-modules">
      <div class="flex flex-col gap-1">
        <Heading level={2}>{m.settings_modules_company_title()}</Heading>
        <Text as="p" size="small" tone="muted">{m.settings_modules_company_help()}</Text>
      </div>
      {#if !data.own.ok}
        {#if data.own.unsupported}
          <Text as="p" size="small" tone="muted" data-testid="own-modules-unsupported">{data.own.error}</Text>
        {:else}
          <ErrorNotice error={data.own.error} agent={data.own.agent} attempted={m.settings_modules_own_attempted()} />
        {/if}
      {:else if data.own.sharing === null && data.own.modules.length > 0}
        <div class="flex flex-col gap-2 rounded-lg border border-border bg-card p-4" data-testid="company-modules-sharing">
          <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <Text as="p" class="min-w-0 flex-1 basis-64">{m.settings_company_modules_sharing()}</Text>
            {#if data.isOwner}
              <form method="post" action="?/acceptSharing" use:enhance={sending('sharing')} class="flex items-center">
                <Button type="submit" variant="outline" disabled={pending !== null || checking} data-testid="company-modules-accept-sharing"
                  >{m.settings_modules_add_agree()}</Button
                >
              </form>
            {/if}
          </div>
          {#if !data.isOwner}
            <Text as="p" size="small" tone="muted">{m.settings_company_modules_owner_ok()}</Text>
          {/if}
          {#if form?.action === 'acceptSharing' && 'error' in form && form.error}
            <ErrorNotice error={form.error} agent={form.agent} attempted={m.settings_company_modules_sharing_attempted()} />
          {/if}
        </div>
      {/if}
      {#if checked?.storeFailed}
        <ErrorNotice
          title={m.settings_modules_store_unreachable()}
          error={checked.storeFailed.error}
          agent={checked.storeFailed.agent}
          attempted={m.settings_modules_updates_store_attempted()}
          testid="plugins-store-failed"
        />
      {/if}
      {#if form?.action === 'remove' && 'ok' in form}
        <Text as="p" size="small" tone="muted" role="status">{m.settings_modules_removed()}</Text>
      {/if}
      {#if addedRows.length > 0}
        <ul class="flex flex-col gap-3" data-testid="plugins-company">
          {#each addedRows as row (row.id)}
            {@render moduleItem(row.id, row.plugin, row.own)}
          {/each}
        </ul>
      {/if}
    </section>
  {/if}

  <section class="flex flex-col gap-3">
    <div class="flex flex-col gap-1">
      <Heading level={2}>{m.settings_modules_official_title()}</Heading>
      <Text as="p" size="small" tone="muted">{m.settings_modules_official_help()}</Text>
    </div>
    <ul class="flex flex-col gap-3">
      {#each official as plugin (plugin.id)}
        {@render moduleItem(plugin.id, plugin, null)}
      {/each}
    </ul>
  </section>

  {#if data.removedData.length > 0 || dataResult}
    <section class="flex flex-col gap-3" data-testid="plugins-removed-data">
      <Heading level={2}>{m.settings_modules_removed_data_title()}</Heading>
      <Text as="p" size="small" tone="muted">{m.settings_modules_removed_data_help()}</Text>
      <ul class="flex flex-col gap-3">
        {#each data.removedData as stored (stored.moduleId)}
          <li class="rounded-lg border border-border bg-card p-4" data-testid={`removed-data-${stored.moduleId}`}>
            <div class="flex flex-wrap items-center gap-3">
              <div class="flex min-w-0 flex-1 basis-40 flex-col gap-1">
                <Heading level={3} as="h4">{stored.moduleId}</Heading>
                <Text as="p" size="small" tone="muted">
                  {m.settings_modules_removed_data_size({ tables: stored.tables, size: size(stored.bytes) })}
                </Text>
              </div>
              {#if stored.kept}
                <Text size="small" tone="muted">{m.settings_modules_removed_data_kept()}</Text>
              {:else if deletingData !== stored.moduleId}
                <Button
                  type="button"
                  variant="outline"
                  onclick={() => {
                    deletingData = stored.moduleId
                    typedId = ''
                  }}
                  data-testid={`removed-data-delete-${stored.moduleId}`}>{m.settings_modules_removed_data_delete()}</Button
                >
              {/if}
            </div>
            {#if deletingData === stored.moduleId}
              <form
                method="post"
                action="?/deleteData"
                use:enhance={sending(stored.moduleId)}
                class="mt-4 flex flex-col gap-2 rounded-md bg-muted/50 p-4"
                data-testid={`removed-data-confirm-${stored.moduleId}`}
              >
                <Heading level={3} as="div">{m.settings_modules_removed_data_confirm_title({ id: stored.moduleId })}</Heading>
                <Text as="p" size="small">{m.settings_modules_removed_data_confirm({ id: stored.moduleId })}</Text>
                <input type="hidden" name="module_id" value={stored.moduleId} />
                <Input
                  name="confirm"
                  bind:value={typedId}
                  autocomplete="off"
                  aria-label={m.settings_modules_removed_data_confirm_label()}
                  containerClass="max-w-xs"
                />
                <div class="flex items-center gap-2 pt-1">
                  <Button
                    type="submit"
                    variant="destructive"
                    disabled={pending !== null || typedId !== stored.moduleId}
                    >{m.settings_modules_removed_data_delete()}</Button
                  >
                  <Button type="button" variant="ghost" onclick={() => (deletingData = null)}
                    >{m.settings_modules_cancel()}</Button
                  >
                </div>
              </form>
            {/if}
          </li>
        {/each}
      </ul>
      {#if dataResult?.error}
        <ErrorNotice
          error={dataResult.error}
          agent={'agent' in dataResult ? dataResult.agent : null}
          attempted={m.settings_modules_removed_data_attempted({ id: dataResult.moduleId })}
        />
      {:else if dataResult && 'ok' in dataResult && dataResult.ok}
        <Text as="p" size="small" tone="muted" role="status">{m.settings_modules_removed_data_deleted()}</Text>
      {/if}
    </section>
  {/if}

  {#if coreVersions.length > 0}
    <section class="flex flex-col gap-3" data-testid="plugins-core-versions">
      <Heading level={2}>{m.settings_modules_core_updates()}</Heading>
      <ul class="flex flex-col gap-3">
        {#each coreVersions as part (part.id)}
          {#if part.release}
            <li class="rounded-lg border border-border bg-card p-4" data-testid={`plugin-${part.id}`}>
              <div class="flex flex-wrap items-center gap-2">
                <Heading level={3} as="h4">{part.name}</Heading>
                <Badge variant="muted">{part.release.version}</Badge>
              </div>
              {@render versions(part.id, part.release)}
              {@render outcome(part.id)}
            </li>
          {/if}
        {/each}
      </ul>
    </section>
  {/if}

  <div class="rounded-lg border border-dashed border-border p-4" data-testid="plugins-core">
    <Text as="p" size="small" tone="muted">
      {m.settings_modules_core()}
      {m.settings_modules_core_help({ names: data.core.map((c) => c.name).join(', ') })}
    </Text>
  </div>
</div>

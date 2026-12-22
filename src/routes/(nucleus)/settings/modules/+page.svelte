<script lang="ts">
  import { Heading, Text } from '$lib/components/ui/typography'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import type { PageProps } from './$types'
  import type { PluginRef, PluginRow } from './+page.server'
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import { page } from '$app/state'
  import SettingsHeader from '$lib/components/settings/settings-header.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { Switch } from '$lib/components/ui/switch'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'

  /**
   * Settings → Plugins: every plugin, on or off, and its switch. Switching on
   * is direct; switching off asks first and says what goes (the sidebar entry
   * dims, the agent loses its tools) and that its data is kept. The kernel
   * decides: what it refuses is shown on the plugin, in its words. Official
   * plugins are only switched on or off; a company's own plugins get their
   * own group once there are any.
   */
  let { data, form }: PageProps = $props()

  const official = $derived(data.plugins.filter((p) => p.origin === 'official'))
  const company = $derived(data.plugins.filter((p) => p.origin === 'company'))

  /** The plugin whose switch-off is being confirmed. */
  let confirming = $state<string | null>(null)
  /** The plugin whose switch is being sent. */
  let pending = $state<string | null>(null)
  const activateForms: Record<string, HTMLFormElement> = {}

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

  const names = (refs: PluginRef[]) => refs.map((r) => r.name).join(', ')
  const activeNames = (refs: PluginRef[]) => names(refs.filter((r) => r.active))
  const resultFor = (id: string) =>
    form && 'moduleId' in form && form.moduleId === id && form.action !== 'deleteData' ? form : null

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

<svelte:head>
  <title>{docTitle(m.settings_section_plugins(), m.settings_title())}</title>
</svelte:head>

<SettingsHeader title={m.settings_section_plugins()}>
  {#snippet description()}
    {m.settings_modules_intro()}
  {/snippet}
</SettingsHeader>

{#snippet pluginItem(plugin: PluginRow)}
  {@const result = resultFor(plugin.id)}
  <!-- #plugin-<id> (a switched-off module's page links here): scrolled to and outlined. -->
  <li
    id="plugin-{plugin.id}"
    class="scroll-mt-20 rounded-lg border p-4 {page.url.hash === `#plugin-${plugin.id}`
      ? 'border-primary ring-2 ring-primary/20'
      : 'border-border'}"
    data-testid={`plugin-${plugin.id}`}
    data-highlighted={page.url.hash === `#plugin-${plugin.id}` || undefined}
  >
    <div class="flex items-start gap-3">
      <div class="min-w-0 flex-1 space-y-1">
        <div class="flex flex-wrap items-center gap-2">
          <Heading level={3} as="h4">{plugin.name}</Heading>
          <span
            class="rounded-md border border-border px-1.5 py-0.5 text-xs font-medium text-foreground/70"
            data-testid="plugin-origin"
            >{plugin.origin === 'official' ? m.settings_modules_official() : m.settings_modules_company()}</span
          >
          <span
            class={['text-xs', plugin.active ? 'text-foreground/70' : 'text-muted-foreground']}
            data-testid="plugin-state">{plugin.active ? m.settings_modules_on() : m.settings_modules_off()}</span
          >
        </div>
        {#if plugin.description}
          <p class="text-xs text-foreground/60">{plugin.description}</p>
        {/if}
        {#if plugin.unavailable && !plugin.active}
          <p class="text-xs text-foreground/70" data-testid={`plugin-unavailable-${plugin.id}`}>
            {m.settings_modules_unavailable()}
          </p>
        {:else if plugin.requires.length > 0}
          <p class="text-xs text-foreground/60">{m.settings_modules_needs({ names: names(plugin.requires) })}</p>
        {/if}
        {#if plugin.requiredBy.length > 0}
          <p class="text-xs text-foreground/60">{m.settings_modules_needed_by({ names: names(plugin.requiredBy) })}</p>
        {/if}
        {#if plugin.events}
          <p class="text-xs text-foreground/60" data-testid={`plugin-events-${plugin.id}`}>
            {eventsLine(plugin.events)}
          </p>
          {#if plugin.events.failing}
            <p class="text-xs text-destructive" data-testid={`plugin-events-failing-${plugin.id}`}>
              {m.settings_modules_events_failing({
                attempts: plugin.events.failing.attempts,
                error: plugin.events.failing.error ?? '',
              })}
            </p>
          {/if}
        {/if}
      </div>
      <form
        method="post"
        action="?/activate"
        use:enhance={sending(plugin.id)}
        bind:this={activateForms[plugin.id]}
        data-testid={`plugin-activate-form-${plugin.id}`}
      >
        <input type="hidden" name="module_id" value={plugin.id} />
      </form>
      <Switch
        bind:checked={() => plugin.active, (next) => requestSwitch(plugin, next)}
        disabled={pending !== null || (plugin.unavailable && !plugin.active)}
        aria-label={plugin.active ? m.settings_modules_switch_on_label({ name: plugin.name }) : m.settings_modules_switch_off_label({ name: plugin.name })}
        data-testid={`plugin-switch-${plugin.id}`}
        class="mt-0.5"
      />
    </div>

    {#if confirming === plugin.id}
      {@const needers = activeNames(plugin.requiredBy)}
      <form
        method="post"
        action="?/deactivate"
        use:enhance={sending(plugin.id)}
        class="mt-4 space-y-2 rounded-md bg-muted/50 p-3 text-xs"
        data-testid={`plugin-confirm-form-${plugin.id}`}
      >
        <div data-testid={`plugin-confirm-${plugin.id}`} class="space-y-2">
          <p class="text-sm font-medium">{m.settings_modules_confirm_title({ name: plugin.name })}</p>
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
          <div class="flex gap-2 pt-1">
            <Button type="submit" variant="destructive" disabled={pending !== null}
              >{m.settings_modules_switch_off()}</Button
            >
            <Button type="button" variant="ghost" onclick={() => (confirming = null)}
              >{m.settings_modules_cancel()}</Button
            >
          </div>
        </div>
      </form>
    {/if}

    {#if result?.error}
      <ErrorNotice
        class="mt-3 text-xs"
        error={result.error}
        agent={'agent' in result ? result.agent : null}
        attempted={m.settings_modules_switch_attempted({ id: plugin.id })}
      />
    {:else if result && 'ok' in result && result.ok}
      <p class="mt-3 text-xs text-foreground/60" role="status">
        {result.action === 'activate' ? m.settings_modules_switched_on() : m.settings_modules_switched_off()}
      </p>
    {/if}
  </li>
{/snippet}

<div class="mt-8 space-y-8" data-testid="settings-plugins">
  <section class="space-y-3">
    <Heading level={3}>{m.settings_modules_official_title()}</Heading>
    <p class="text-xs text-foreground/60">
      {m.settings_modules_official_help()}
    </p>
    <ul class="space-y-3">
      {#each official as plugin (plugin.id)}
        {@render pluginItem(plugin)}
      {/each}
    </ul>
  </section>

  {#if company.length > 0}
    <section class="space-y-3" data-testid="plugins-company">
      <Heading level={3}>{m.settings_modules_company_title()}</Heading>
      <p class="text-xs text-foreground/60">{m.settings_modules_company_help()}</p>
      <ul class="space-y-3">
        {#each company as plugin (plugin.id)}
          {@render pluginItem(plugin)}
        {/each}
      </ul>
    </section>
  {/if}

  {#if data.removedData.length > 0 || dataResult}
    <section class="space-y-3" data-testid="plugins-removed-data">
      <Heading level={3}>{m.settings_modules_removed_data_title()}</Heading>
      <p class="text-xs text-foreground/60">{m.settings_modules_removed_data_help()}</p>
      <ul class="space-y-3">
        {#each data.removedData as stored (stored.moduleId)}
          <li class="rounded-lg border border-border p-4" data-testid={`removed-data-${stored.moduleId}`}>
            <div class="flex items-start gap-3">
              <div class="min-w-0 flex-1 space-y-1">
                <Heading level={3} as="h4">{stored.moduleId}</Heading>
                <p class="text-xs text-foreground/60">
                  {m.settings_modules_removed_data_size({ tables: stored.tables, size: size(stored.bytes) })}
                </p>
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
                class="mt-4 space-y-2 rounded-md bg-muted/50 p-3 text-xs"
                data-testid={`removed-data-confirm-${stored.moduleId}`}
              >
                <p class="text-sm font-medium">{m.settings_modules_removed_data_confirm_title({ id: stored.moduleId })}</p>
                <p class="text-foreground/70">{m.settings_modules_removed_data_confirm({ id: stored.moduleId })}</p>
                <input type="hidden" name="module_id" value={stored.moduleId} />
                <Input
                  name="confirm"
                  bind:value={typedId}
                  autocomplete="off"
                  aria-label={m.settings_modules_removed_data_confirm_label()}
                  class="h-8 max-w-xs text-xs"
                />
                <div class="flex gap-2 pt-1">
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
          class="text-xs"
          error={dataResult.error}
          agent={'agent' in dataResult ? dataResult.agent : null}
          attempted={m.settings_modules_removed_data_attempted({ id: dataResult.moduleId })}
        />
      {:else if dataResult && 'ok' in dataResult && dataResult.ok}
        <p class="text-xs text-foreground/60" role="status">{m.settings_modules_removed_data_deleted()}</p>
      {/if}
    </section>
  {/if}

  <p class="text-xs text-foreground/60" data-testid="plugins-company-modules-link">
    {m.settings_modules_company_link_lead()}
    <a class="underline" href={resolve('/settings/modules/company')}>{m.settings_company_modules_title()}</a>.
  </p>

  <p
    class="rounded-lg border border-dashed border-border p-4 text-xs text-foreground/60"
    data-testid="plugins-core"
  >
    <span class="font-medium text-foreground/80">{m.settings_modules_core()}</span>
    {m.settings_modules_core_help({ names: data.core.map((c) => c.name).join(', ') })}
  </p>
</div>

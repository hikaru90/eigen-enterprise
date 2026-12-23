<script lang="ts" module>
  import type { Component } from 'svelte'
  import Archive from '@lucide/svelte/icons/archive'
  import CircleUser from '@lucide/svelte/icons/circle-user'
  import CodeXml from '@lucide/svelte/icons/code-xml'
  import Download from '@lucide/svelte/icons/download'
  import Gauge from '@lucide/svelte/icons/gauge'
  import Globe from '@lucide/svelte/icons/globe'
  import HardDrive from '@lucide/svelte/icons/hard-drive'
  import KeyRound from '@lucide/svelte/icons/key-round'
  import Lock from '@lucide/svelte/icons/lock'
  import LogIn from '@lucide/svelte/icons/log-in'
  import Puzzle from '@lucide/svelte/icons/puzzle'
  import RefreshCw from '@lucide/svelte/icons/refresh-cw'
  import ShieldCheck from '@lucide/svelte/icons/shield-check'
  import Sparkles from '@lucide/svelte/icons/sparkles'

  /** Presentation only: each section's icon. */
  export const SETTINGS_ICONS: Record<string, Component> = {
    account: CircleUser,
    passkeys: KeyRound,
    domains: Globe,
    llm: Sparkles,
    'ai-usage': Gauge,
    'api-keys': CodeXml,
    modules: Puzzle,
    'drive-storage': HardDrive,
    'sign-in-apps': LogIn,
    security: ShieldCheck,
    updates: RefreshCw,
    backups: Archive,
    encryption: Lock,
    export: Download,
  }
</script>

<script lang="ts">
  import { Button } from '$lib/components/ui/button'
  import { SearchField } from '$lib/components/ui/search-field'
  import type { Capabilities } from '$lib/access/capabilities'
  import { m } from '$lib/paraglide/messages.js'
  import { groupedSettingsSections, settingsSections, type SettingsGroup } from '$lib/shell/settings-nav'

  /**
   * The settings sidebar: a second column inside the settings page, left of
   * the open section (owner, 2026-12-20 — the shell's own sidebar stays as it
   * is). Only the sections this person may open, in their groups; the search
   * box narrows the list by section name as you type (a nav filter, nothing
   * more). On a narrow pane the same list opens from a drop-down (SettingsMenu).
   */
  let {
    capabilities,
    hosted = false,
    current,
    onpick,
  }: {
    capabilities: Capabilities
    hosted?: boolean
    /** The open section's id (currentSettingsSection). */
    current: string
    /** A section was chosen (the drop-down closes on it). */
    onpick?: () => void
  } = $props()

  const GROUP_LABEL: Record<SettingsGroup, () => string> = {
    you: () => m.settings_group_you(),
    company: () => m.settings_group_company(),
    server: () => m.settings_group_server(),
  }

  let query = $state('')
  const sections = $derived(settingsSections(capabilities, { hosted }))
  const shown = $derived.by(() => {
    const q = query.trim().toLocaleLowerCase()
    return groupedSettingsSections(q ? sections.filter((s) => s.name.toLocaleLowerCase().includes(q)) : sections)
  })
</script>

<div class="flex min-w-0 flex-col gap-1" data-testid="settings-sidebar">
  <SearchField
    bind:value={query}
    placeholder={m.settings_search_placeholder()}
    aria-label={m.settings_search_placeholder()}
    data-testid="settings-search"
  />

  <nav class="min-w-0" aria-label={m.settings_sections()} data-testid="settings-nav">
    {#each shown as g (g.group)}
      <p class="px-3 pt-4 pb-1 text-xs text-muted-foreground" data-testid="settings-group-{g.group}">
        {GROUP_LABEL[g.group]()}
      </p>
      <ul class="flex flex-col gap-0.5">
        {#each g.sections as s (s.id)}
          {@const Icon = SETTINGS_ICONS[s.id]}
          {@const here = current === s.id}
          <li>
            <Button
              variant="ghost"
              href={s.href}
              onclick={onpick}
              aria-current={here ? 'page' : undefined}
              data-testid="settings-nav-{s.id}"
              class="group w-full min-w-0 justify-start gap-2.5
                {here ? 'surface-rim bg-white/75 font-medium text-foreground dark:bg-white/10' :'text-foreground hover:bg-accent/60'}"
            >
              <Icon
                class={here ? '' : 'text-muted-foreground group-hover:text-foreground'}
                aria-hidden="true"
                strokeWidth={1.75}
              />
              <span class="min-w-0 truncate">{s.name}</span>
            </Button>
          </li>
        {/each}
      </ul>
    {:else}
      <p class="px-3 pt-4 text-sm text-muted-foreground" data-testid="settings-search-empty">
        {m.settings_search_empty()}
      </p>
    {/each}
  </nav>
</div>

<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- hrefs go through appHref(), which calls resolve() */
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
  import Search from '@lucide/svelte/icons/search'
  import ShieldCheck from '@lucide/svelte/icons/shield-check'
  import Sparkles from '@lucide/svelte/icons/sparkles'
  import Undo2 from '@lucide/svelte/icons/undo-2'
  import type { Capabilities } from '$lib/access/capabilities'
  import { m } from '$lib/paraglide/messages.js'
  import { appHref } from '$lib/shell/href'
  import { groupedSettingsSections, settingsSections, type SettingsGroup } from '$lib/shell/settings-nav'

  /**
   * The settings sidebar: while a settings section is open it takes the shell
   * sidebar's place (owner, 2026-12-20 — the "Back to main menu" pattern).
   * Only the sections this person may open, in their groups; the search box
   * narrows the list by section name as you type (a nav filter, nothing more).
   * In the collapsed rail: the way back and each section's icon.
   */
  let {
    capabilities,
    hosted = false,
    current,
    backHref,
    rail = false,
    onnavigate,
  }: {
    capabilities: Capabilities
    hosted?: boolean
    /** The open section's id (currentSettingsSection). */
    current: string
    /** Where "Back to main menu" leads: the last page outside settings. */
    backHref: string
    rail?: boolean
    /** A link was followed (the phone drawer closes). */
    onnavigate?: () => void
  } = $props()

  /** Presentation only: each section's icon. */
  const ICONS: Record<string, Component> = {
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

<div class="flex h-full min-h-0 flex-col" data-testid="settings-sidebar">
  <div class="flex shrink-0 flex-col gap-2 pt-3 pb-1 {rail ? 'px-2' : 'px-3'}">
    <a
      href={backHref}
      onclick={onnavigate}
      aria-label={rail ? m.settings_back_to_main() : undefined}
      title={rail ? m.settings_back_to_main() : undefined}
      data-testid="settings-back"
      class="group flex h-9 min-w-0 items-center rounded-full text-sm font-medium text-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring
        {rail ? 'mx-auto w-9 justify-center' : 'gap-2.5 px-3'}"
    >
      <Undo2 class="size-4 shrink-0" aria-hidden="true" strokeWidth={1.75} />
      {#if !rail}<span class="truncate">{m.settings_back_to_main()}</span>{/if}
    </a>
    {#if !rail}
      <label
        class="flex h-8 items-center gap-2 rounded-full bg-card px-3 text-sm text-muted-foreground focus-within:ring-2 focus-within:ring-ring"
      >
        <Search class="size-4 shrink-0" aria-hidden="true" strokeWidth={1.75} />
        <input
          type="search"
          bind:value={query}
          placeholder={m.settings_search_placeholder()}
          aria-label={m.settings_search_placeholder()}
          class="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground"
          data-testid="settings-search"
        />
      </label>
    {/if}
  </div>

  <nav
    class="min-h-0 flex-1 overflow-x-hidden overflow-y-auto pt-1 pb-4 {rail ? 'px-2' : 'px-3'}"
    aria-label={m.settings_sections()}
    data-testid="settings-nav"
  >
    {#each shown as g, i (g.group)}
      {#if rail}
        {#if i > 0}<div class="mx-auto my-2 h-px w-6 bg-border" aria-hidden="true"></div>{/if}
      {:else}
        <p class="px-3 pt-4 pb-1 text-xs text-muted-foreground" data-testid="settings-group-{g.group}">
          {GROUP_LABEL[g.group]()}
        </p>
      {/if}
      <ul class="flex flex-col gap-0.5">
        {#each g.sections as s (s.id)}
          {@const Icon = ICONS[s.id]}
          {@const here = current === s.id}
          <li>
            <a
              href={appHref(s.href)}
              onclick={onnavigate}
              aria-current={here ? 'page' : undefined}
              aria-label={rail ? s.name : undefined}
              title={rail ? s.name : undefined}
              data-testid="settings-nav-{s.id}"
              class="group flex h-8 min-w-0 items-center rounded-full text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring
                {rail ? 'mx-auto w-8 justify-center' : 'gap-2.5 px-3'}
                {here
                ? 'bg-primary font-medium text-primary-foreground dark:bg-accent dark:text-accent-foreground'
                : 'text-foreground hover:bg-accent'}"
            >
              <Icon
                class="size-4 shrink-0 {here ? '' : 'text-muted-foreground group-hover:text-foreground'}"
                aria-hidden="true"
                strokeWidth={1.75}
              />
              {#if !rail}<span class="min-w-0 truncate">{s.name}</span>{/if}
            </a>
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

<script lang="ts">
  import PillTabs from '$lib/components/page/pill-tabs.svelte'
  import { Button } from '$lib/components/ui/button'
  import Monitor from '@lucide/svelte/icons/monitor'
  import Moon from '@lucide/svelte/icons/moon'
  import Sun from '@lucide/svelte/icons/sun'
  import { onMount } from 'svelte'
  import { m } from '$lib/paraglide/messages.js'
  import {
    THEME_CHANGE_EVENT,
    THEME_PREFERENCES,
    parseThemePreference,
    readThemePreference,
    setThemePreference,
    type ThemePreference,
  } from './theme'

  /**
   * Light · Dark · System for this device (src/lib/theme/theme.ts). A radio
   * group: the shell applies a choice the moment it is made, and on System it
   * follows the OS. Every switch on screen listens for the change, so the
   * settings menu and Settings → Account never disagree.
   */
  let {
    testid = 'theme-switch',
    class: className = '',
    iconsOnly = false,
  }: {
    testid?: string
    class?: string
    /** Icons only (the sidebar's profile menu); each choice keeps its name for screen readers and as its tooltip. */
    iconsOnly?: boolean
  } = $props()

  const icons = { light: Sun, dark: Moon, system: Monitor } as const
  const labels = {
    light: m.settings_theme_light,
    dark: m.settings_theme_dark,
    system: m.theme_system,
  } as const

  /** The labelled switch (Settings → Account) is the kit's PillTabs; the icons-only one stays below. */
  const themeTabs = $derived(
    THEME_PREFERENCES.map((option) => ({ id: option, label: labels[option](), icon: icons[option] })),
  )

  let current = $state<ThemePreference>('system')
  let saveError = $state<string | null>(null)

  onMount(() => {
    current = readThemePreference()
    const onChange = (event: Event) => {
      current = parseThemePreference(
        (event as CustomEvent<{ preference?: string }>).detail?.preference ?? null,
      )
    }
    window.addEventListener(THEME_CHANGE_EVENT, onChange)
    return () => window.removeEventListener(THEME_CHANGE_EVENT, onChange)
  })

  function choose(preference: ThemePreference): void {
    current = preference
    setThemePreference(preference)
    void keepWithAccount(preference)
  }

  /** The account keeps the choice too (members.set_my_appearance), so the co-worker and other devices see it. */
  async function keepWithAccount(theme: ThemePreference): Promise<void> {
    saveError = null
    let res: Response
    try {
      res = await fetch('/api/profile/appearance', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ theme }),
      })
    } catch (err) {
      saveError = m.theme_save_failed({ reason: err instanceof Error ? err.message : String(err) })
      return
    }
    if (res.ok) return
    const body = (await res.json().catch(() => null)) as { error?: string } | null
    saveError = m.theme_save_failed({ reason: body?.error ?? `HTTP ${res.status}` })
  }

  function onKeydown(event: KeyboardEvent, index: number): void {
    const step =
      event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
          ? -1
          : 0
    if (step === 0) return
    event.preventDefault()
    const next =
      THEME_PREFERENCES[(index + step + THEME_PREFERENCES.length) % THEME_PREFERENCES.length]
    choose(next)
    const group = (event.currentTarget as HTMLElement).parentElement
    group?.querySelector<HTMLButtonElement>(`[data-theme-value="${next}"]`)?.focus()
  }
</script>

{#if iconsOnly}
  <!-- Icons only (the sidebar's profile menu): PillTabs always shows its labels, so this track stays hand-built. -->
  <div
    role="radiogroup"
    aria-label={m.settings_theme_title()}
    class="inline-flex items-center gap-0.5 rounded-full bg-muted p-0.5 {className}"
    data-testid={testid}
  >
    {#each THEME_PREFERENCES as option, index (option)}
      {@const Icon = icons[option]}
      {@const chosen = current === option}
      <Button
        type="button"
        variant={chosen ? 'outline' : 'ghost'}
        size="icon-xs"
        role="radio"
        aria-checked={chosen}
        tabindex={chosen ? 0 : -1}
        class="flex-auto rounded-full {chosen ? '' : 'text-muted-foreground'}"
        onclick={() => choose(option)}
        onkeydown={(event) => onKeydown(event, index)}
        data-testid="{testid}-{option}"
        data-theme-value={option}
        title={labels[option]()}
      >
        <Icon strokeWidth={1.75} aria-hidden="true" />
        <span class="sr-only">{labels[option]()}</span>
      </Button>
    {/each}
  </div>
{:else}
  <PillTabs
    tabs={themeTabs}
    {current}
    role="radiogroup"
    label={m.settings_theme_title()}
    testId={testid}
    tabTestId={(option) => `${testid}-${option}`}
    onselect={choose}
    class={className}
  />
{/if}
{#if saveError}
  <p role="alert" class="mt-1 type-small text-destructive" data-testid="{testid}-error">{saveError}</p>
{/if}

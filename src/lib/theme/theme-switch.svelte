<script lang="ts">
  import PillTabs from '$lib/components/page/pill-tabs.svelte'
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

  /** The kit's PillTabs: labelled on Settings → Account, icons only (labels for screen readers + tooltip) in the menu. */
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
</script>

<PillTabs
  tabs={themeTabs}
  {current}
  role="radiogroup"
  iconOnly={iconsOnly}
  label={m.settings_theme_title()}
  testId={testid}
  tabTestId={(option) => `${testid}-${option}`}
  onselect={choose}
  class={className}
/>
{#if saveError}
  <p role="alert" class="mt-1 type-small text-destructive" data-testid="{testid}-error">{saveError}</p>
{/if}

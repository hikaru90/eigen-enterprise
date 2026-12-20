<script lang="ts">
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

<div
  role="radiogroup"
  aria-label={m.settings_theme_title()}
  class="inline-flex items-center gap-0.5 rounded-full bg-muted p-0.5 {className}"
  data-testid={testid}
>
  {#each THEME_PREFERENCES as option, index (option)}
    {@const Icon = icons[option]}
    {@const chosen = current === option}
    <button
      type="button"
      role="radio"
      aria-checked={chosen}
      tabindex={chosen ? 0 : -1}
      class="flex flex-auto cursor-pointer items-center justify-center gap-1 rounded-full text-xs font-medium transition-colors outline-none focus-visible:ring-1 focus-visible:ring-ring {iconsOnly
        ? 'h-6 w-7'
        : 'px-2.5 py-1'} {chosen
        ? 'surface-light'
        : 'text-muted-foreground hover:text-foreground'}"
      onclick={() => choose(option)}
      onkeydown={(event) => onKeydown(event, index)}
      data-testid="{testid}-{option}"
      data-theme-value={option}
      title={iconsOnly ? labels[option]() : undefined}
    >
      <Icon class="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
      {#if iconsOnly}<span class="sr-only">{labels[option]()}</span>{:else}{labels[option]()}{/if}
    </button>
  {/each}
</div>
{#if saveError}
  <p role="alert" class="mt-1 text-xs text-destructive" data-testid="{testid}-error">{saveError}</p>
{/if}

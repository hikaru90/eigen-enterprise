<script lang="ts">
  import { onMount } from 'svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import SettingsRow from '$lib/components/settings/settings-row.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Switch } from '$lib/components/ui/switch'
  import { m } from '$lib/paraglide/messages.js'
  import {
    loadRecapSettings,
    saveRecapSettings,
    type RecapSettingsState,
  } from './recap-api'

  /**
   * Settings → Account → Daily recap (wish b91e73fa): the person's own recap switch (on by
   * default), the time zone it is sent in, their latest recap's state and — for the owner and
   * admins — the company time zone for members without their own. A client of recap.settings_get
   * / recap.settings_set (GET / PUT /api/recap/settings).
   */
  type Props = {
    load?: () => Promise<RecapSettingsState>
    save?: (input: { enabled?: boolean; companyTimeZone?: string }) => Promise<RecapSettingsState>
    /** This device's time zone (offered as the company's); tests inject one. */
    deviceTimeZone?: string
  }

  let {
    load = loadRecapSettings,
    save = saveRecapSettings,
    deviceTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone,
  }: Props = $props()

  let view = $state<RecapSettingsState | null>(null)
  let error = $state<string | null>(null)
  let saving = $state(false)
  let note = $state<string | null>(null)

  onMount(() => {
    load()
      .then((s) => (view = s))
      .catch((e) => (error = e instanceof Error ? e.message : String(e)))
  })

  async function apply(input: { enabled?: boolean; companyTimeZone?: string }, done: string) {
    saving = true
    error = null
    note = null
    try {
      view = await save(input)
      note = done
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    } finally {
      saving = false
    }
  }

  function setEnabled(next: boolean) {
    void apply({ enabled: next }, next ? m.recap_settings_saved_on() : m.recap_settings_saved_off())
  }
</script>

<!-- A row of Settings → Account's Preferences list (SettingsRow): what it is, its switch, its state below. -->
<div id="recap" class="scroll-mt-6" data-testid="settings-recap">
<SettingsRow title={m.recap_settings_title()} help={m.recap_settings_description()}>
  {#snippet control()}
    {#if view?.kind === 'settings'}
      {@const settings = view.settings}
      <Switch
        bind:checked={() => settings.enabled, (next) => setEnabled(next)}
        disabled={saving}
        aria-label={m.recap_settings_switch_label()}
        data-testid="recap-switch"
      />
    {/if}
  {/snippet}
  <div class="space-y-2">

  {#if view === null && error === null}
    <p class="text-xs text-foreground/60">{m.recap_settings_loading()}</p>
  {:else if view?.kind === 'off'}
    <p class="text-xs text-foreground/70" data-testid="recap-module-off">{m.recap_settings_module_off()}</p>
  {:else if view?.kind === 'settings'}
    {@const settings = view.settings}
    <p class="text-xs text-foreground/70" data-testid="recap-zone">
      {#if settings.timeZone === null}
        {m.recap_settings_no_zone()}
      {:else if settings.timeZoneFrom === 'you'}
        {m.recap_settings_zone_yours({ timeZone: settings.timeZone })}
      {:else}
        {m.recap_settings_zone_company({ timeZone: settings.timeZone })}
      {/if}
    </p>
    {#if settings.last}
      <p class="text-xs text-foreground/60" data-testid="recap-last">
        {#if settings.last.status === 'failed'}
          {m.recap_settings_last_failed({ day: settings.last.day, error: settings.last.error ?? '' })}
        {:else if settings.last.status === 'empty'}
          {m.recap_settings_last_empty({ day: settings.last.day })}
        {:else if settings.last.status === 'sent'}
          {m.recap_settings_last_sent({ day: settings.last.day })}
        {/if}
      </p>
    {/if}
    {#if settings.canSetCompanyTimeZone}
      <div class="space-y-1 border-t border-border pt-3" data-testid="recap-company-zone">
        <p class="text-xs font-medium">{m.recap_settings_company_zone_label()}</p>
        <p class="text-xs text-foreground/60">
          {settings.companyTimeZone ?? m.recap_settings_company_zone_none()} · {m.recap_settings_company_zone_hint()}
        </p>
        {#if deviceTimeZone && settings.companyTimeZone !== deviceTimeZone}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={saving}
            onclick={() =>
              void apply({ companyTimeZone: deviceTimeZone }, m.recap_settings_saved_zone({ timeZone: deviceTimeZone }))}
            data-testid="recap-company-zone-use-device"
          >
            {m.recap_settings_company_zone_use_device({ timeZone: deviceTimeZone })}
          </Button>
        {/if}
      </div>
    {/if}
  {/if}

  {#if note}
    <p class="text-xs text-foreground/70" role="status">{note}</p>
  {/if}
  {#if error}
    <ErrorNotice class="text-xs" {error} agent={null} attempted="Changing the daily recap (Settings → Account)" />
  {/if}
  </div>
</SettingsRow>
</div>

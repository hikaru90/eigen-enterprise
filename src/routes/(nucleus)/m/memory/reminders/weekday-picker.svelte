<script lang="ts">
  import * as ToggleGroup from '$lib/components/ui/toggle-group'
  import { WEEKDAY_LABELS } from '$lib/memory/reminder-format'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * A reminder's weekdays: the kit's multi-select toggle group (like Calendar's work days, owner 2026-12-21: one
   * look per kind of control — a switch between views is PillTabs, several days at once is a toggle group). Each
   * picked day posts as `weekdays` with the surrounding form.
   * The seven days share the width, 40px each at most, so they fit the smallest phone.
   */
  let { selected, prefix }: { selected: readonly string[]; prefix: string } = $props()

  const weekdays = Object.entries(WEEKDAY_LABELS) as Array<[keyof typeof WEEKDAY_LABELS, string]>
  // Seeded once from the reminder; the person's picks are this form's own state.
  // svelte-ignore state_referenced_locally
  let value = $state<string[]>([...selected])
</script>

<ToggleGroup.Root type="multiple" variant="outline" bind:value aria-label={m.reminders_weekdays()} class="w-full max-w-70">
  {#each weekdays as [code, label] (code)}
    <ToggleGroup.Item value={code} class="min-w-0 flex-1" data-testid="{prefix}-day-{code}">{label}</ToggleGroup.Item>
  {/each}
</ToggleGroup.Root>
{#each weekdays.filter(([code]) => value.includes(code)) as [code] (code)}<input type="hidden" name="weekdays" value={code} />{/each}

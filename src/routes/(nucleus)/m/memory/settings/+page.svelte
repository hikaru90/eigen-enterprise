<script lang="ts">
  import type { ActionData, PageData } from './$types'
  import { enhance } from '$app/forms'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import * as AlertDialog from '$lib/components/ui/alert-dialog'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { Label } from '$lib/components/ui/label'
  import { TIMEZONE_OFFSET_OPTIONS } from '$lib/i18n/timezone-offset'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'
  import BrainMaintenance from './brain-maintenance.svelte'

  let { data, form }: { data: PageData; form: ActionData } = $props()
  let saving = $state(false)

  let archivedOpen = $state(false)
  let deletingArchived = $state(false)
  let confirmation = $state('')
  let deletingAll = $state(false)
  /** The typed phrase must match exactly before the button arms (server checks again). */
  const allArmed = $derived(confirmation.trim() === data.deleteAllConfirmation)

  const field =
    'h-9 rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/60'
</script>

<svelte:head><title>{docTitle(m.brain_link_settings(), m.brain_title())}</title></svelte:head>

<div class="w-full px-4 pt-8 pb-16 sm:px-8">
  <section aria-labelledby="settings-heading" data-testid="memory-settings">
    <h2 id="settings-heading" class="text-[13px] font-medium">{m.memory_settings_title()}</h2>
    <p class="mt-1 text-sm text-muted-foreground">
      {m.memory_settings_line()}
    </p>
    <form
      method="POST"
      action="?/settings"
      class="mt-4 grid gap-5 rounded-lg border border-border bg-card p-4 sm:p-5"
      use:enhance={() => {
        saving = true
        return async ({ update }) => {
          await update({ reset: false })
          saving = false
        }
      }}
    >
      <div class="grid gap-1.5 sm:max-w-xs">
        <Label for="memory-tz">{m.memory_settings_timezone()}</Label>
        <select
          id="memory-tz"
          name="timezoneOffsetMinutes"
          class={field}
          value={String(data.settings.timezoneOffsetMinutes)}
        >
          {#each TIMEZONE_OFFSET_OPTIONS as opt (opt.value)}
            <option value={String(opt.value)}>{opt.label}</option>
          {/each}
        </select>
      </div>

      <div class="flex flex-wrap items-end gap-x-6 gap-y-3">
        <label class="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            name="eventNotificationsEnabled"
            class="size-4 accent-primary"
            checked={data.settings.eventNotificationsEnabled}
          />
          {m.memory_settings_event_reminders()}
        </label>
        <div class="grid gap-1.5">
          <Label for="memory-lead">{m.memory_settings_minutes_before()}</Label>
          <Input
            id="memory-lead"
            name="eventReminderLeadMinutes"
            type="number"
            min="1"
            class="w-28"
            value={String(data.settings.eventReminderLeadMinutes)}
          />
        </div>
      </div>

      <div class="flex flex-wrap items-end gap-x-6 gap-y-3">
        <label class="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            name="dailySummaryEnabled"
            class="size-4 accent-primary"
            checked={data.settings.dailySummaryEnabled}
          />
          {m.memory_settings_daily_summary()}
        </label>
        <div class="grid gap-1.5">
          <Label for="memory-summary-time">{m.memory_settings_at()}</Label>
          <Input
            id="memory-summary-time"
            name="dailySummaryTimeLocal"
            type="time"
            class="w-32"
            value={data.settings.dailySummaryTimeLocal}
          />
        </div>
      </div>

      <label class="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          name="taskEmailsEnabled"
          class="size-4 accent-primary"
          checked={data.settings.taskEmailsEnabled}
        />
        {m.memory_settings_task_emails()}
      </label>

      <label class="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          name="taskClosureToastsEnabled"
          class="size-4 accent-primary"
          checked={data.settings.taskClosureToastsEnabled}
        />
        {m.memory_settings_task_closure_toasts()}
      </label>

      <label class="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          name="callWaitingAlertsEnabled"
          class="size-4 accent-primary"
          checked={data.settings.callWaitingAlertsEnabled}
        />
        {m.memory_settings_call_waiting_alerts()}
      </label>

      <label class="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          name="newMailNotificationsEnabled"
          class="size-4 accent-primary"
          checked={data.settings.newMailNotificationsEnabled}
        />
        {m.memory_settings_new_mail_notifications()}
      </label>

      <div class="flex flex-wrap items-center gap-3">
        <Button type="submit" size="sm" disabled={saving}>{saving
            ? m.memory_settings_saving()
            : m.memory_settings_save()}</Button>
        {#if form && 'saved' in form && form.message}
          <p
            class="text-sm text-muted-foreground"
            role="status"
            data-testid="memory-settings-message"
          >
            {form.message}
          </p>
        {:else if form && 'error' in form && form.error}
          <ErrorNotice
            testid="memory-settings-message"
            error={form.error}
            agent={form.agent}
            attempted="Saving the notification settings on /m/memory/settings"
          />
        {/if}
      </div>
    </form>
  </section>

  {#if data.maintenance}
    <BrainMaintenance maintenance={data.maintenance} form={form && 'maintenanceAction' in form ? form : null} />
  {/if}

  <section
    id="your-data"
    aria-labelledby="your-data-heading"
    class="mt-10 scroll-mt-6"
    data-testid="memory-your-data"
  >
    <h2 id="your-data-heading" class="text-[13px] font-medium">{m.memory_data_title()}</h2>
    <p class="mt-1 text-sm text-muted-foreground">
      {m.memory_data_line()}
    </p>

    <div class="mt-4 grid gap-4 rounded-lg border border-border bg-card p-4 sm:p-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="min-w-0">
          <p class="text-sm font-medium">{m.memory_data_archived()}</p>
          <p class="text-sm text-muted-foreground" data-testid="memory-archived-count">
            {#if form && 'archivedDeleted' in form}
              {form.archivedDeleted === 1
                ? m.memory_data_archived_deleted_one({ count: form.archivedDeleted })
                : m.memory_data_archived_deleted_many({ count: String(form.archivedDeleted) })}
            {:else if data.archivedCount === 0}
              {m.memory_data_archived_none()}
            {:else}
              {m.memory_data_archived_count({ count: data.archivedCount })}
            {/if}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={data.archivedCount === 0}
          onclick={() => (archivedOpen = true)}
          data-testid="memory-delete-archived"
        >
          {m.memory_data_delete_archived()}
        </Button>
      </div>

      <form
        method="POST"
        action="?/deleteAll"
        class="grid gap-3 border-t border-border pt-4"
        use:enhance={() => {
          deletingAll = true
          return async ({ update }) => {
            await update()
            deletingAll = false
            confirmation = ''
          }
        }}
        data-testid="memory-delete-all"
      >
        <div class="min-w-0">
          <p class="text-sm font-medium text-destructive">{m.memory_data_delete_all_title()}</p>
          <p class="text-sm text-muted-foreground">
            {m.memory_data_delete_all_line()}
          </p>
        </div>
        <div class="grid gap-1.5 sm:max-w-sm">
          <Label for="memory-delete-all-confirm">
            {m.memory_data_confirm_before()}
            <span class="font-mono">{data.deleteAllConfirmation}</span>
            {m.memory_data_confirm_after()}
          </Label>
          <Input
            dictation={false}
            id="memory-delete-all-confirm"
            name="confirmation"
            autocomplete="off"
            spellcheck={false}
            bind:value={confirmation}
          />
        </div>
        <div class="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="destructive" size="sm" disabled={!allArmed || deletingAll}>
            {deletingAll ? m.memory_data_deleting() : m.memory_data_delete_all()}
          </Button>
          {#if form && 'deletedAll' in form && form.deletedAll}
            <p class="text-sm text-muted-foreground" role="status">
              {m.memory_data_deleted_all({
                thoughts: form.deletedAll.thoughtsDeleted,
                notes: form.deletedAll.notesDeleted,
                entities: form.deletedAll.entitiesDeleted,
              })}
            </p>
          {:else if form && 'dataError' in form && form.dataError}
            <ErrorNotice {...form.dataError} />
          {/if}
        </div>
      </form>
    </div>
  </section>
</div>

<AlertDialog.Root
  open={archivedOpen}
  onOpenChange={(open) => {
    if (!deletingArchived) archivedOpen = open
  }}
>
  <AlertDialog.Content class="max-w-sm" data-testid="memory-delete-archived-confirm">
    <AlertDialog.Header>
      <AlertDialog.Title
        >{m.memory_data_archived_confirm_title({ count: data.archivedCount })}</AlertDialog.Title
      >
      <AlertDialog.Description>
        {m.memory_data_archived_confirm_body()}
      </AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel disabled={deletingArchived}>{m.memory_data_cancel()}</AlertDialog.Cancel>
      <form
        method="POST"
        action="?/deleteArchived"
        use:enhance={() => {
          deletingArchived = true
          return async ({ update }) => {
            await update()
            deletingArchived = false
            archivedOpen = false
          }
        }}
      >
        <Button type="submit" variant="destructive" disabled={deletingArchived}>
          {deletingArchived ? m.memory_data_deleting() : m.memory_data_delete()}
        </Button>
      </form>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>

<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import type { SubmitFunction } from '@sveltejs/kit'
  import { enhance } from '$app/forms'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import type { ShownError } from '$lib/errors/agent-report'
  import { dueLine, nextLine, rhythmLine } from '$lib/memory/reminder-format'
  import { m } from '$lib/paraglide/messages.js'
  import type { ReminderView } from '$lib/server/memory/reminders/service'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { NativeSelect } from '$lib/components/ui/native-select'
  import WeekdayPicker from './weekday-picker.svelte'

  /**
   * Memory › Reminders: the person's own recurring reminders (Contribute
   * 2c414719). A new one takes a title, an optional note, the weekdays and a
   * time — in the person's time zone (Settings). Each one can be changed,
   * paused, resumed or deleted; a due one is ticked off or snoozed here and
   * under Needs you on the dashboard. Every form posts to this page's actions
   * (the reminders.* registry tools); `formError` is the refusal for one
   * reminder ('new' = the create form), if any.
   */
  let {
    reminders,
    timeZone,
    formError = null,
  }: {
    reminders: ReminderView[]
    timeZone: string
    formError?: ({ reminderId: string } & ShownError) | null
  } = $props()

  const snoozeOptions = [
    { minutes: 60, label: m.reminders_snooze_1h() },
    { minutes: 180, label: m.reminders_snooze_3h() },
    { minutes: 1440, label: m.reminders_snooze_1d() },
    { minutes: 10080, label: m.reminders_snooze_1w() },
  ]

  /** The reminder whose edit form is open (view state only). */
  let editing = $state<string | null>(null)
  const closeOnSuccess: SubmitFunction =
    () =>
    async ({ result, update }) => {
      await update()
      if (result.type === 'success') editing = null
    }

  /** The new form empties once the reminder is in, and proposes nine o'clock again. */
  const DEFAULT_TIME = '09:00'
  let newTime = $state(DEFAULT_TIME)
  const createSubmit: SubmitFunction =
    () =>
    async ({ result, update }) => {
      await update()
      if (result.type === 'success') newTime = DEFAULT_TIME
    }
</script>
{#snippet message(id: string)}
  {#if formError?.reminderId === id}
    <ErrorNotice
      error={formError.error}
      agent={formError.agent}
      attempted="Changing a reminder on /m/memory/reminders"
    />
  {/if}
{/snippet}

<div class="flex min-w-0 flex-col gap-6" data-testid="reminders">
  <form
    method="POST"
    action="?/create"
    use:enhance={createSubmit}
    class="flex min-w-0 flex-col gap-3 rounded-2xl bg-card p-4"
    data-testid="reminder-new"
  >
    <div class="flex min-w-0 flex-col gap-0.5">
      <Heading level={2}>{m.reminders_new_title()}</Heading>
      <p class="text-sm text-muted-foreground">
        {m.reminders_new_line({ timeZone })}
      </p>
    </div>
    <label class="sr-only" for="reminder-title">{m.reminders_field_title()}</label>
    <Input
      id="reminder-title"
      name="title"
      required
      maxlength={200}
      placeholder={m.reminders_title_placeholder()}
    />
    <label class="sr-only" for="reminder-note">{m.reminders_field_note()}</label>
    <Input
      id="reminder-note"
      name="note"
      maxlength={2000}
      placeholder={m.reminders_note_placeholder()}
    />
    <div class="flex min-w-0 flex-wrap items-center gap-3">
      <WeekdayPicker selected={[]} prefix="new" />
      <label class="sr-only" for="reminder-time">{m.reminders_field_time()}</label>
      <Input
        id="reminder-time"
        name="time"
        type="time"
        required
        bind:value={newTime}
        class="w-28"
      />
      <Button type="submit" data-testid="reminder-create">{m.reminders_add()}</Button>
    </div>
    {@render message('new')}
  </form>

  {#if reminders.length === 0}
    <p class="text-sm text-muted-foreground" data-testid="reminders-empty">
      {m.reminders_empty()}
    </p>
  {:else}
    <ul class="flex flex-col gap-2" aria-label={m.reminders_list_label()}>
      {#each reminders as r (r.id)}
        <li
          class="flex min-w-0 flex-col gap-2 rounded-2xl bg-card p-4"
          data-testid="reminder"
          data-reminder-id={r.id}
          id="reminder-{r.id}"
        >
          {#if editing === r.id}
            <form
              method="POST"
              action="?/update"
              use:enhance={closeOnSuccess}
              class="flex min-w-0 flex-col gap-3"
              data-testid="reminder-edit"
            >
              <input type="hidden" name="reminder_id" value={r.id} />
              <label class="sr-only" for="title-{r.id}">{m.reminders_field_title()}</label>
              <Input
                id="title-{r.id}"
                name="title"
                required
                maxlength={200}
                value={r.title}
              />
              <label class="sr-only" for="note-{r.id}">{m.reminders_field_note()}</label>
              <Input
                id="note-{r.id}"
                name="note"
                maxlength={2000}
                value={r.note}
                placeholder={m.reminders_note_placeholder()}
              />
              <div class="flex min-w-0 flex-wrap items-center gap-3">
                <WeekdayPicker selected={r.weekdays} prefix={`edit-${r.id}`} />
                <label class="sr-only" for="time-{r.id}">{m.reminders_field_time()}</label>
                <Input
                  id="time-{r.id}"
                  name="time"
                  type="time"
                  required
                  value={r.time}
                  class="w-28"
                />
              </div>
              <div class="flex flex-wrap items-center gap-1.5">
                <Button type="submit" data-testid="reminder-save">{m.reminders_save()}</Button>
                <Button variant="secondary" onclick={() => (editing = null)}>{m.reminders_cancel()}</Button>
              </div>
            </form>
          {:else}
            <!-- On a phone the words get the card's whole width, then what is due, then the reminder's own buttons
                 (wish a3f5e1b5); in a wide card the buttons sit beside the words. -->
            <div class="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 @2xl:grid-cols-[minmax(0,1fr)_auto] @2xl:items-start">
              <div class="flex min-w-0 flex-col gap-1">
                <Heading level={3}
                  class="wrap-break-word {r.status === 'paused' ? 'text-muted-foreground' : ''}"
                >
                  {r.title}
                </Heading>
                <p class="text-sm text-muted-foreground" data-testid="reminder-rhythm">
                  {rhythmLine(r)} · {nextLine(r)}
                </p>
                {#if r.note}
                  <p class="text-sm whitespace-pre-line wrap-break-word">{r.note}</p>
                {/if}
              </div>
              {#if r.due}
                <div
                  class="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl @2xl:col-span-2 @2xl:row-start-2 bg-muted/50 p-2 pl-3"
                  data-testid="reminder-due"
                >
                  <p class="flex items-center gap-1.5 type-body">
                    <span class="size-2 shrink-0 rounded-full bg-coral" aria-hidden="true"></span><span>{dueLine(r)}</span>
                  </p>
                  <div class="flex flex-wrap items-center gap-1.5">
                    <form
                      method="POST"
                      action="?/snooze"
                      use:enhance
                      class="flex items-center gap-1.5"
                    >
                      <input type="hidden" name="reminder_id" value={r.id} />
                      <label class="sr-only" for="snooze-{r.id}">{m.reminders_snooze_for()}</label>
                      <NativeSelect id="snooze-{r.id}" name="minutes">
                        {#each snoozeOptions as o (o.minutes)}<option value={o.minutes}
                            >{o.label}</option
                          >{/each}
                      </NativeSelect>
                      <Button type="submit" variant="secondary" data-testid="reminder-snooze">{m.reminders_snooze()}</Button>
                    </form>
                    <form method="POST" action="?/complete" use:enhance>
                      <input type="hidden" name="reminder_id" value={r.id} />
                      <Button type="submit" data-testid="reminder-done">{m.reminders_done()}</Button>
                    </form>
                  </div>
                </div>
              {/if}
              <div class="flex flex-wrap items-center gap-1.5 @2xl:col-start-2 @2xl:row-start-1 @2xl:justify-end">
                <Button
                  variant="secondary"
                  onclick={() => (editing = r.id)}
                  data-testid="reminder-edit-open">{m.reminders_edit()}</Button
                >
                <form
                  method="POST"
                  action={r.status === 'paused' ? '?/resume' : '?/pause'}
                  use:enhance
                >
                  <input type="hidden" name="reminder_id" value={r.id} />
                  <Button
                    type="submit"
                    variant="secondary"
                    data-testid="reminder-{r.status === 'paused' ? 'resume' : 'pause'}"
                    >{r.status === 'paused' ? m.reminders_resume() : m.reminders_pause()}</Button
                  >
                </form>
                <form method="POST" action="?/delete" use:enhance>
                  <input type="hidden" name="reminder_id" value={r.id} />
                  <Button
                    type="submit"
                    variant="ghost"
                    class="text-muted-foreground"
                    data-testid="reminder-delete">{m.reminders_delete()}</Button
                  >
                </form>
              </div>
            </div>
          {/if}
          {@render message(r.id)}
        </li>
      {/each}
    </ul>
  {/if}
</div>

<script lang="ts">
  import type { ActionData, PageData } from './$types'
  import { page } from '$app/state'
  import LightningCard from '$lib/components/memory/lightning-card.svelte'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'
  import TimelineShell from '../../../../timeline/timeline-shell.svelte'
  import AssignedTasks from './assigned-tasks.svelte'
  import MyWorkList from './my-work-list.svelte'

  let { data, form }: { data: PageData; form: ActionData } = $props()

  const initialEventId = $derived(page.url.searchParams.get('event'))
  const formError = $derived.by(() => {
    const shown = shownErrorOf(form)
    return shown && form && 'taskId' in form ? { taskId: form.taskId, ...shown } : null
  })
  // Done tasks already acknowledged are closed (AssignedTasks hides them): no empty band for them.
  const hasAssigned = $derived(
    [...data.assigned.assignedToMe, ...data.assigned.assignedByMe].some(
      (t) => t.status !== 'done' || t.update !== null,
    ),
  )
</script>

<svelte:head><title>{docTitle(m.memory_tab_tasks(), m.projects_title())}</title></svelte:head>

<!-- Everything assigned to me first (wish b3333130): the overview, each row linking to where it lives. -->
<div class="w-full shrink-0 px-4 pt-4 sm:px-8">
  <MyWorkList myWork={data.myWork} />
</div>
<div class="w-full shrink-0 px-4 pt-4 sm:px-8"><LightningCard /></div>
{#if hasAssigned}
  <!-- Tasks assigned between members: shared with one colleague, not part of your private Memory. -->
  <div class="w-full shrink-0 px-4 pt-4 sm:px-8">
    <AssignedTasks assigned={data.assigned} {formError} />
  </div>
{/if}
<div class="flex min-h-[70dvh] flex-1 flex-col overflow-hidden">
  <TimelineShell
    mode="tasks"
    {initialEventId}
    prefetchedSource={data.prefetchedTimeline}
    prefetchedAuthorScope={data.prefetchedAuthorScope}
    userTimeZone={data.preferredTimezone}
    userName={data.user.name}
    eventNotificationsEnabled={data.eventNotificationsEnabled}
    eventReminderLeadMinutes={data.eventReminderLeadMinutes}
    initialSegment={page.url.searchParams.get('segment') === 'overdue' ? 'overdue' : null}
  />
</div>

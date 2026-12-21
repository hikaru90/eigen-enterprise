<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import { enhance } from '$app/forms'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import type { ShownError } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'
  import type { QueueStatus } from '../../core-modules/email/platform/analytics/service'

  /**
   * The email job queue (Owlery's worker status): running, paused or offline, the last background tick, jobs
   * per kind and the latest failures; admins pause, resume and retry failed jobs (email.queue_* tools).
   */
  let { queue, isAdmin, error = null }: { queue: QueueStatus; isAdmin: boolean; error?: ShownError | null } = $props()

  const STATE: Record<QueueStatus['status'], () => string> = {
    running: m.email_queue_running,
    paused: m.email_queue_paused,
    offline: m.email_queue_offline,
  }
  const KIND: Record<string, () => string> = {
    send_scheduled: m.email_queue_kind_send_scheduled,
    flow_step: m.email_queue_kind_flow_step,
    webhook_dispatch: m.email_queue_kind_webhook_dispatch,
  }
  const when = (iso: string | null) =>
    iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' }) : m.email_queue_never()
</script>

<section
  class="mt-6 rounded-lg border px-4 py-3 sm:px-5 {queue.status === 'running' ? 'border-border' : 'border-destructive/50'}"
  data-testid="queue-status"
  data-status={queue.status}
>
  <div class="flex flex-wrap items-center justify-between gap-3">
    <div class="min-w-0">
      <Heading level={3} class="{queue.status === 'running' ? '' : 'text-destructive'}">
        {m.email_queue_title()} · {STATE[queue.status]()}
      </Heading>
      <p class="text-xs text-muted-foreground">
        {m.email_queue_last_tick({ when: when(queue.lastTickAt) })}{#if queue.paused && queue.pausedAt}
          · {m.email_queue_paused_since({ when: when(queue.pausedAt) })}{/if}
      </p>
    </div>
    {#if isAdmin}
      <div class="flex flex-wrap gap-2">
        {#if queue.paused}
          <form method="POST" action="?/queueResume" use:enhance>
            <Button type="submit" variant="outline" data-testid="queue-resume">{m.email_queue_resume()}</Button>
          </form>
        {:else}
          <form method="POST" action="?/queuePause" use:enhance>
            <Button type="submit" variant="ghost" data-testid="queue-pause">{m.email_queue_pause()}</Button>
          </form>
        {/if}
        {#if queue.totals.failed > 0}
          <form method="POST" action="?/queueRetry" use:enhance>
            <Button type="submit" variant="outline" data-testid="queue-retry">{m.email_queue_retry_all()}</Button>
          </form>
        {/if}
      </div>
    {/if}
  </div>
  {#if error}<ErrorNotice {...error} class="mt-2" />{/if}

  <dl class="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm">
    <div><dt class="inline text-muted-foreground">{m.email_queue_pending()}</dt> <dd class="inline tabular-nums">{queue.totals.pending}</dd></div>
    <div><dt class="inline text-muted-foreground">{m.email_queue_running_jobs()}</dt> <dd class="inline tabular-nums">{queue.totals.running}</dd></div>
    <div><dt class="inline text-muted-foreground">{m.email_queue_failed()}</dt> <dd class="inline tabular-nums">{queue.totals.failed}</dd></div>
  </dl>

  {#if queue.queues.length > 0}
    <ul class="mt-2 space-y-0.5 text-xs text-muted-foreground">
      {#each queue.queues as q (q.kind)}
        <li>
          {KIND[q.kind]?.() ?? q.kind}: {m.email_queue_counts({ pending: q.pending, running: q.running, failed: q.failed })}
        </li>
      {/each}
    </ul>
  {/if}

  {#if queue.recentFailures.length > 0}
    <details class="mt-3">
      <summary class="cursor-pointer text-xs font-medium">{m.email_queue_failures()}</summary>
      <ul class="mt-2 divide-y divide-border text-xs">
        {#each queue.recentFailures as f (f.id)}
          <li class="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
            <span class="font-medium">{KIND[f.kind]?.() ?? f.kind}</span>
            <span class="min-w-0 flex-1 truncate text-muted-foreground">{f.lastError ?? ''}</span>
            <span class="text-muted-foreground">{m.email_queue_attempts({ n: f.attempts })} · {when(f.updatedAt)}</span>
            {#if isAdmin}
              <form method="POST" action="?/queueRetry" use:enhance>
                <input type="hidden" name="jobId" value={f.id} />
                <Button type="submit" variant="ghost">{m.email_queue_retry()}</Button>
              </form>
            {/if}
          </li>
        {/each}
      </ul>
    </details>
  {/if}
</section>

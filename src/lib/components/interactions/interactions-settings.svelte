<script lang="ts">
  import type { InteractionsRun, InteractionsSettingsView } from './types'
  import type { AgentReport } from '$lib/errors/agent-report'
  import { enhance } from '$app/forms'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * Settings → Account → Who you were in touch with (plan/phase-crm.md §3.1): the person's own
   * switch for the interaction ledger (interactions.set_my_participation) and — for the owner and
   * admins — filling it from stored mail (interactions.backfill, its last run from
   * interactions.backfill_status). The page's form actions run those tools as the person.
   */
  type Outcome = {
    interactionsAction?: 'participation' | 'backfill'
    included?: boolean
    removed?: number
    error?: string
    agent?: AgentReport | null
  }
  let { interactions, form }: { interactions: InteractionsSettingsView; form: Outcome | null } = $props()

  let busy = $state(false)
  const outcome = (action: NonNullable<Outcome['interactionsAction']>) => (form?.interactionsAction === action ? form : null)
  const submit = () => {
    busy = true
    return async ({ update }: { update: (o?: { reset?: boolean }) => Promise<void> }) => {
      await update({ reset: false })
      busy = false
    }
  }
  const reports = (run: InteractionsRun) =>
    Object.values(run.counts).reduce((n, kinds) => n + Object.values(kinds).reduce((a, c) => a + c, 0), 0)
  const statusLabel = (s: InteractionsRun['status']) =>
    ({
      pending: m.interactions_backfill_status_pending(),
      running: m.interactions_backfill_status_running(),
      done: m.interactions_backfill_status_done(),
      failed: m.interactions_backfill_status_failed(),
    })[s]
</script>

<section class="space-y-3 rounded-lg border border-border p-4" data-testid="settings-interactions">
  <div class="flex flex-wrap items-start justify-between gap-3">
    <div class="min-w-0 max-w-[60ch] space-y-1">
      <h3 class="text-sm font-medium">{m.interactions_settings_title()}</h3>
      <p class="text-xs text-muted-foreground">{m.interactions_settings_help()}</p>
      <p class="text-xs" data-testid="settings-interactions-state">
        {interactions.included ? m.interactions_settings_in() : m.interactions_settings_out()}
      </p>
    </div>
    <form method="post" action="?/setInteractions" use:enhance={submit}>
      <input type="hidden" name="included" value={interactions.included ? 'false' : 'true'} />
      <Button type="submit" variant="outline" size="sm" disabled={busy} data-testid="settings-interactions-toggle">
        {interactions.included ? m.interactions_settings_exclude() : m.interactions_settings_include()}
      </Button>
    </form>
  </div>
  {#if outcome('participation')?.error}
    {@const o = outcome('participation')!}
    <ErrorNotice class="text-xs" error={o.error!} agent={o.agent ?? null} attempted={m.interactions_settings_attempted()} />
  {:else if outcome('participation')}
    {@const o = outcome('participation')!}
    <p class="text-xs text-muted-foreground" role="status" data-testid="settings-interactions-done">
      {o.included ? m.interactions_settings_included() : m.interactions_settings_removed({ count: o.removed ?? 0 })}
    </p>
  {/if}

  {#if interactions.admin}
    {@const last = interactions.admin.lastRun}
    <div class="flex flex-wrap items-start justify-between gap-3 border-t border-border pt-3" data-testid="settings-interactions-backfill">
      <div class="min-w-0 max-w-[60ch] space-y-1">
        <p class="text-sm font-medium">{m.interactions_backfill_title()}</p>
        <p class="text-xs text-muted-foreground">{m.interactions_backfill_help()}</p>
        <p class="text-xs text-muted-foreground" data-testid="settings-interactions-backfill-last">
          {last ? m.interactions_backfill_last({ status: statusLabel(last.status), count: reports(last) }) : m.interactions_backfill_last_none()}
        </p>
        {#if last?.status === 'failed' && last.error}
          <p class="text-xs text-destructive">{last.error}</p>
        {/if}
      </div>
      <form method="post" action="?/interactionsBackfill" use:enhance={submit}>
        <Button
          type="submit"
          variant="outline"
          size="sm"
          disabled={busy || last?.status === 'pending' || last?.status === 'running'}
          data-testid="settings-interactions-backfill-run"
        >
          {m.interactions_backfill_button()}
        </Button>
      </form>
    </div>
    {#if outcome('backfill')?.error}
      {@const o = outcome('backfill')!}
      <ErrorNotice class="text-xs" error={o.error!} agent={o.agent ?? null} attempted={m.interactions_backfill_attempted()} />
    {:else if outcome('backfill')}
      <p class="text-xs text-muted-foreground" role="status" data-testid="settings-interactions-backfill-started">
        {m.interactions_backfill_started()}
      </p>
    {/if}
  {/if}
</section>

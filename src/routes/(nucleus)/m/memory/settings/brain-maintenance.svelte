<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import type { AgentReport } from '$lib/errors/agent-report'
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import * as AlertDialog from '$lib/components/ui/alert-dialog'
  import { Button } from '$lib/components/ui/button'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * Company brain maintenance (owner, 2026-12-04): the admin's buttons for what the brain's admin
   * tools do, so nobody needs the CLI for them — retry what failed (brain.intake_retry), send
   * everything again (brain.intake_backfill), rebuild the wiki (brain.wiki_rebuild, behind a
   * confirmation: it costs one AI call per source). Shown only to owner and admins (the load
   * returns `maintenance` for them alone); every button is also a registry tool. Rebuild the graph
   * (brain.graph_rebuild) projects the company graph again from the brain's tables: no AI calls.
   */
  type Outcome = {
    maintenanceAction?: 'retryFailed' | 'resendAll' | 'rebuildWiki' | 'rebuildGraph'
    requeued?: number
    resent?: number
    removedPages?: number
    requeuedItems?: number
    graphContents?: number
    graphEntities?: number
    error?: string
    agent?: AgentReport | null
  }
  let { maintenance, form }: { maintenance: { failed: number }; form: Outcome | null } = $props()

  let busy = $state<Outcome['maintenanceAction'] | null>(null)
  let rebuildOpen = $state(false)

  const outcome = (action: NonNullable<Outcome['maintenanceAction']>) => (form?.maintenanceAction === action ? form : null)

  const run = (action: NonNullable<Outcome['maintenanceAction']>) => () => {
    busy = action
    return async ({ update }: { update: (o?: { reset?: boolean }) => Promise<void> }) => {
      await update({ reset: false })
      busy = null
      rebuildOpen = false
    }
  }
</script>

{#snippet result(action: NonNullable<Outcome['maintenanceAction']>, done: (o: Outcome) => string)}
  {@const o = outcome(action)}
  {#if o?.error}
    <ErrorNotice testid="brain-maint-{action}-error" error={o.error} agent={o.agent ?? null} attempted="Company brain maintenance" />
  {:else if o}
    <p class="text-sm text-muted-foreground" role="status" data-testid="brain-maint-{action}-done">{done(o)}</p>
  {/if}
{/snippet}

<section aria-labelledby="brain-maint-heading" class="mt-10" data-testid="brain-maintenance">
  <div class="flex flex-wrap items-baseline justify-between gap-2">
    <Heading level={2} id="brain-maint-heading">{m.brain_maint_title()}</Heading>
    <a href={resolve('/m/memory/overview')} class="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
      {m.brain_maint_overview_link()}
    </a>
  </div>
  <p class="mt-1 text-sm text-muted-foreground">{m.brain_maint_line()}</p>

  <div class="mt-4 divide-y divide-border rounded-lg border border-border bg-card">
    <div class="grid gap-2 p-4 sm:p-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="min-w-0">
          <p class="text-sm font-medium">{m.brain_maint_retry()}</p>
          <p class="text-sm text-muted-foreground" data-testid="brain-maint-failed">
            {maintenance.failed === 0 ? m.brain_maint_failed_none() : m.brain_maint_failed({ count: maintenance.failed })}
          </p>
        </div>
        <form method="POST" action="?/retryFailed" use:enhance={run('retryFailed')}>
          <Button type="submit" variant="outline" disabled={busy !== null || maintenance.failed === 0} data-testid="brain-maint-retry">
            {m.brain_maint_retry()}
          </Button>
        </form>
      </div>
      {@render result('retryFailed', (o) => m.brain_maint_retried({ count: o.requeued ?? 0 }))}
    </div>

    <div class="grid gap-2 p-4 sm:p-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="min-w-0 max-w-[60ch]">
          <p class="text-sm font-medium">{m.brain_maint_resend()}</p>
          <p class="text-sm text-muted-foreground">{m.brain_maint_resend_line()}</p>
        </div>
        <form method="POST" action="?/resendAll" use:enhance={run('resendAll')}>
          <Button type="submit" variant="outline" disabled={busy !== null} data-testid="brain-maint-resend">
            {m.brain_maint_resend()}
          </Button>
        </form>
      </div>
      {@render result('resendAll', (o) => m.brain_maint_resent({ count: o.resent ?? 0 }))}
    </div>

    <div class="grid gap-2 p-4 sm:p-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="min-w-0 max-w-[60ch]">
          <p class="text-sm font-medium">{m.brain_maint_rebuild()}</p>
          <p class="text-sm text-muted-foreground">{m.brain_maint_rebuild_line()}</p>
        </div>
        <Button type="button" variant="outline" disabled={busy !== null} onclick={() => (rebuildOpen = true)} data-testid="brain-maint-rebuild">
          {m.brain_maint_rebuild()}
        </Button>
      </div>
      {@render result('rebuildWiki', (o) => m.brain_maint_rebuilt({ pages: o.removedPages ?? 0, items: o.requeuedItems ?? 0 }))}
    </div>

    <div class="grid gap-2 p-4 sm:p-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="min-w-0 max-w-[60ch]">
          <p class="text-sm font-medium">{m.brain_maint_graph()}</p>
          <p class="text-sm text-muted-foreground">{m.brain_maint_graph_line()}</p>
        </div>
        <form method="POST" action="?/rebuildGraph" use:enhance={run('rebuildGraph')}>
          <Button type="submit" variant="outline" disabled={busy !== null} data-testid="brain-maint-graph">
            {m.brain_maint_graph()}
          </Button>
        </form>
      </div>
      {@render result('rebuildGraph', (o) => m.brain_maint_graph_done({ contents: o.graphContents ?? 0, entities: o.graphEntities ?? 0 }))}
    </div>
  </div>
</section>

<AlertDialog.Root
  open={rebuildOpen}
  onOpenChange={(open) => {
    if (busy === null) rebuildOpen = open
  }}
>
  <AlertDialog.Content class="max-w-sm" data-testid="brain-maint-rebuild-confirm">
    <AlertDialog.Header>
      <AlertDialog.Title>{m.brain_maint_rebuild_confirm_title()}</AlertDialog.Title>
      <AlertDialog.Description>{m.brain_maint_rebuild_confirm_body()}</AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel disabled={busy !== null}>{m.memory_data_cancel()}</AlertDialog.Cancel>
      <form method="POST" action="?/rebuildWiki" use:enhance={run('rebuildWiki')}>
        <Button type="submit" disabled={busy !== null}>{m.brain_maint_rebuild_confirm()}</Button>
      </form>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>

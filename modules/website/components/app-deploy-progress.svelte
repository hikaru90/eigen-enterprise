<script lang="ts" module>
  import type { AgentReport } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'
  export type DeployStage = 'fetching' | 'building' | 'starting' | 'health' | 'live' | 'failed'

  /** What the deploy-progress route returns (modules/website/apps/deploy-jobs.ts). */
  export type DeployProgressView = {
    jobId: string
    name: string
    state: 'running' | 'live' | 'failed'
    stage: DeployStage
    stages: Array<{ stage: DeployStage; at: string }>
    failedStage: DeployStage | null
    error: string | null
    /** The agent half of the failure (ErrorReport.agent). */
    agent?: AgentReport | null
    deployId: string | null
    lines: string[]
  }

  export type ContractChanges = Partial<
    Record<'install' | 'build' | 'start' | 'health' | 'nodeVersion' | 'portEnv', string>
  >

  type Diagnosis = {
    cause: string
    fix: string
    suggestedContractChanges?: ContractChanges | null
    contractSource: 'repo' | 'form'
  }

  const STEPS: Array<{ stage: DeployStage; label: () => string }> = [
    { stage: 'fetching', label: () => m.website_deploy_stage_fetching() },
    { stage: 'building', label: () => m.website_deploy_stage_building() },
    { stage: 'starting', label: () => m.website_deploy_stage_starting() },
    { stage: 'health', label: () => m.website_deploy_stage_health() },
    { stage: 'live', label: () => m.website_deploy_stage_live() },
  ]

  const CHANGE_LABELS: Record<keyof ContractChanges, () => string> = {
    install: () => m.website_build_install(),
    build: () => m.website_deploy_change_build(),
    start: () => m.website_build_start(),
    health: () => m.website_deploy_change_health(),
    nodeVersion: () => m.website_deploy_change_node(),
    portEnv: () => m.website_deploy_change_port(),
  }

  export const POLL_MS = 1500
</script>

<script lang="ts">
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { shownErrorOf, type ShownError } from '$lib/errors/agent-report'
  /**
   * A deploy in progress (spinner, current stage, live log), and on failure
   * the plain cause, the log tail and "Ask AI what went wrong". Polling is
   * started by `follow(jobId)` from a click handler (never an $effect).
   */
  let {
    name,
    initial = null,
    onlive,
  }: {
    name: string
    initial?: DeployProgressView | null
    onlive?: () => void
  } = $props()

  // Seeded once from the page's last attempt; then owned by the polling loop.
  // svelte-ignore state_referenced_locally
  let progress = $state<DeployProgressView | null>(initial)
  // svelte-ignore state_referenced_locally
  let appName = $state(name)
  let pollError = $state<ShownError | null>(null)
  let diagnosing = $state(false)
  let diagnosis = $state<Diagnosis | null>(null)
  let diagnoseError = $state<ShownError | null>(null)
  let applying = $state(false)
  let loop = 0

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const base = () => `/m/website/apps/${encodeURIComponent(appName)}`

  /** Follow a background deploy until it ends. A newer call replaces an older loop. */
  export async function follow(jobId: string, forName: string = name): Promise<void> {
    const mine = ++loop
    appName = forName
    pollError = null
    diagnosis = null
    diagnoseError = null
    progress = {
      jobId,
      name: forName,
      state: 'running',
      stage: 'fetching',
      stages: [],
      failedStage: null,
      error: null,
      deployId: null,
      lines: [],
    }
    while (mine === loop) {
      try {
        const res = await fetch(`${base()}/deploy-progress?job=${encodeURIComponent(jobId)}`)
        const body = (await res.json()) as DeployProgressView | { error: string }
        if (mine !== loop) return
        if ('error' in body && !('state' in body)) {
          pollError = shownErrorOf(body)
          return
        }
        progress = body as DeployProgressView
        if (progress.state === 'live') {
          onlive?.()
          return
        }
        if (progress.state === 'failed') return
      } catch {
        pollError = {
          error: m.website_deploy_lost_contact_following(),
          agent: null,
        }
        return
      }
      await sleep(POLL_MS)
    }
  }

  /** Start a redeploy (optionally with the AI's contract changes) and follow it. */
  export async function redeploy(changes?: ContractChanges): Promise<void> {
    applying = true
    pollError = null
    try {
      const res = await fetch(`${base()}/deploy`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(changes ? { changes } : {}),
      })
      const body = (await res.json()) as { jobId?: string; error?: string }
      if (!res.ok || !body.jobId) {
        pollError = shownErrorOf(body) ?? {
          error: m.website_deploy_not_started(),
          agent: null,
        }
        return
      }
      void follow(body.jobId, appName)
    } finally {
      applying = false
    }
  }

  async function askAi(deployId: string) {
    diagnosing = true
    diagnoseError = null
    diagnosis = null
    try {
      const res = await fetch(`${base()}/diagnose`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ deployId }),
      })
      const body = (await res.json()) as Diagnosis | { error: string }
      if ('error' in body) diagnoseError = shownErrorOf(body)
      else diagnosis = body
    } catch {
      diagnoseError = { error: m.website_deploy_lost_contact(), agent: null }
    } finally {
      diagnosing = false
    }
  }

  const reached = (p: DeployProgressView, stage: DeployStage) =>
    p.stages.some((s) => s.stage === stage)
  const when = (iso: string) => new Date(iso).toLocaleTimeString()
  const changeEntries = (c: ContractChanges) =>
    (Object.keys(c) as Array<keyof ContractChanges>).filter((k) => c[k] !== undefined)
</script>

{#if progress}
  <section
    class="flex flex-col gap-3 rounded-md border border-border p-4"
    aria-label={m.website_deploy_progress_label()}
    data-testid="deploy-progress"
    data-state={progress.state}
  >
    <div class="flex flex-wrap items-center gap-2 text-sm">
      {#if progress.state === 'running'}
        <span
          class="inline-block size-4 animate-spin rounded-full border-2 border-foreground/20 border-t-foreground"
          role="status"
          aria-label={m.website_deploy_deploying()}
        ></span>
        <span class="font-medium">{m.website_deploy_deploying_name({ name: progress.name })}</span>
      {:else if progress.state === 'live'}
        <span class="font-medium text-green-700 dark:text-success"
          >{m.website_deploy_is_live({ name: progress.name })}</span
        >
      {:else}
        <span class="font-medium text-red-600 dark:text-destructive"
          >{m.website_deploy_failed_name({ name: progress.name })}</span
        >
      {/if}
    </div>

    <ol class="flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-label={m.website_deploy_stages_label()}>
      {#each STEPS as step (step.stage)}
        {@const current = progress.stage === step.stage && progress.state === 'running'}
        {@const failedHere = progress.failedStage === step.stage}
        {@const at = progress.stages.find((s) => s.stage === step.stage)?.at}
        <li
          class={failedHere
            ? 'font-medium text-red-600 dark:text-destructive'
            : current
              ? 'font-medium text-foreground'
              : reached(progress, step.stage)
                ? 'text-foreground/70'
                : 'text-muted-foreground'}
          aria-current={current ? 'step' : undefined}
        >
          {step.label()}{failedHere ? m.website_deploy_stage_failed_suffix() : ''}{at
            ? ` · ${when(at)}`
            : ''}
        </li>
      {/each}
    </ol>

    {#if progress.state === 'failed' && progress.error}
      <ErrorNotice
        error={progress.error}
        agent={progress.agent ?? null}
        attempted={`Deploying the app ${progress.name}`}
      />
    {/if}
    {#if pollError}
      <ErrorNotice
        error={pollError.error}
        agent={pollError.agent}
        attempted={`Following the deploy of ${appName}`}
      />
    {/if}

    {#if progress.lines.length > 0}
      <pre
        class="max-h-80 overflow-auto rounded-md border border-border bg-muted/40 p-3 text-xs whitespace-pre-wrap"
        aria-label={m.website_deploy_log_label()}>{progress.lines.join('\n')}</pre>
    {:else if progress.state === 'running'}
      <p class="text-xs text-muted-foreground">
        {m.website_deploy_output_hint()}
      </p>
    {/if}

    {#if progress.state === 'failed' && progress.deployId}
      {@const deployId = progress.deployId}
      <div class="flex flex-col gap-2">
        <div>
          <button
            type="button"
            disabled={diagnosing}
            onclick={() => askAi(deployId)}
            class="rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground disabled:opacity-60"
          >
            {diagnosing ? m.website_deploy_asking_ai() : m.website_deploy_ask_ai()}
          </button>
        </div>
        {#if diagnoseError}
          <ErrorNotice
            error={diagnoseError.error}
            agent={diagnoseError.agent}
            attempted={`Asking the AI to diagnose the failed deploy of ${appName}`}
          />
        {/if}
        {#if diagnosis}
          <div
            class="flex flex-col gap-2 rounded-md bg-muted/40 p-3 text-sm"
            aria-label={m.website_deploy_diagnosis_label()}
          >
            <p>
              <span class="font-medium">{m.website_deploy_diagnosis_cause()}</span>
              {diagnosis.cause}
            </p>
            <p><span class="font-medium">{m.website_deploy_diagnosis_fix()}</span> {diagnosis.fix}</p>
            {#if diagnosis.suggestedContractChanges && diagnosis.contractSource === 'form'}
              {@const changes = diagnosis.suggestedContractChanges}
              <ul class="flex flex-col gap-0.5 font-mono text-xs">
                {#each changeEntries(changes) as key (key)}
                  <li>{CHANGE_LABELS[key]()}: {changes[key]}</li>
                {/each}
              </ul>
              <div>
                <button
                  type="button"
                  disabled={applying}
                  onclick={() => redeploy(changes)}
                  class="rounded-md border border-border px-3 py-1.5 text-sm disabled:opacity-60"
                >
                  {applying ? m.website_starting() : m.website_deploy_apply_redeploy()}
                </button>
              </div>
            {/if}
          </div>
        {/if}
      </div>
    {/if}
  </section>
{/if}

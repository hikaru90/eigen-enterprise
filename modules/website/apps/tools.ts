import { z } from 'zod'
import {
  githubAppOf,
  isViaBrain,
  principalRef,
  toolError,
  type EeCatalog as Catalog,
  type EeDeploy,
  type EeStatusView as EeStatus,
  type ModuleEe,
  type ToolContext,
  type ToolDescriptor,
} from 'eigen-sdk/official'
import { hostnameSchema } from 'eigen-sdk/official/hostname'
import { websiteContext } from '../context'
import {
  liveEe,
  liveEeFailureOf,
  liveRequireHuman,
  liveTargets,
  type EeFailureOf,
  type RequireHuman,
  type WebsiteTargets,
} from '../live'
import {
  defaultConnectedRepoStore,
  type ConnectedRepo,
  type ConnectedRepoStore,
} from '../github/repos-store'
import { defaultGitHubStore } from '../github/store'
import { WEBSITE_MODULE_ID } from '../manifest'
import { siteOrigin } from '../site-info'
import {
  AppUserError,
  contractFromForm,
  contractFormSchema,
  formFromContract,
  gapError,
  resolveContract,
  type ContractForm,
} from './contract'
import { failedStageOf, failureSentence, sentence } from './deploy-jobs'
import { diagnoseDeploy, gatewayDiagnoseLlm, type DiagnoseLlm, type Diagnosis } from './diagnose'
import { fetchInputFor, mirrorName } from './fetch-auth'
import { appHost } from './host'
import { dbAppMailKeys, MAIL_KEY_ENV, type AppMailKeys } from './mail-keys'
import { defaultServiceStore, type Service, type ServiceKind, type ServiceStore } from './store'
import { suggestContract, type ContractSuggestion, type SuggestChatFn } from './suggest'

/**
 * Website → Apps (plan/phase-platform.md step 3): a connected repo + branch
 * becomes a service (web app or back-end service) that ee builds sandboxed,
 * health-gates, switches blue-green and routes.
 *
 * Who may change the server (D11 as amended by the owner, 2026-10-20):
 * - the owner's own click on the page is a human action;
 * - the agent may deploy and set env, but ONLY through the approval gate: those
 *   tools are on APPROVAL_REQUIRED_TOOLS (modules/index.ts; a test holds the two
 *   lists together), so under "ask" every agent deploy waits for the owner and
 *   the mode decides the rest;
 * - removing an app stays human-only (requireHuman);
 * - push-to-deploy runs as the webhook's service principal, only for services
 *   whose owner switched auto-deploy on (that switch is the standing approval).
 */

/** ee's verbs this module uses; a seam so tests fake ee without a socket. */
export type AppsEe = Pick<
  ModuleEe,
  | 'status'
  | 'catalog'
  | 'fetchSource'
  | 'sourceContract'
  | 'sourceTree'
  | 'sourceFile'
  | 'createApp'
  | 'addDomain'
  | 'removeDomain'
  | 'setSecret'
  | 'revealSecret'
  | 'deleteSecret'
  | 'events'
  | 'logs'
  | 'removeApp'
  | 'deploys'
  | 'deployLog'
  | 'sourceFiles'
>

export type AppToolDeps = {
  ee?: AppsEe
  repos?: ConnectedRepoStore
  services?: ServiceStore
  /** A fresh GitHub App installation token (never stored). */
  mintToken?: (installationId: number) => Promise<string>
  now?: () => Date
  /** The gateway call behind "Ask AI what went wrong" (tests inject a fake). */
  diagnoseLlm?: DiagnoseLlm
  /** The gateway call behind website.app_suggest_contract (tests inject a fake). */
  chat?: SuggestChatFn
  /** The mail-only key behind "Allow this app to send email" (tests inject a fake). */
  mailKeys?: AppMailKeys
  /** The hostname-target rule (ctx.server); tests give a double. */
  targets?: WebsiteTargets
  /** Which ee failure an error is (ctx.server); tests classify their fake errors. */
  eeFailureOf?: EeFailureOf
  /** D11 (ctx.hosting.requireHuman); tests give the SDK rule. */
  requireHuman?: RequireHuman
}

const firstLine = (s: string) => s.split('\n')[0] ?? s

/** Agent-callable tools that change the server: each MUST be approval-gated. */
import { APP_AGENT_GATED_TOOLS } from './manifest'
export { APP_AGENT_GATED_TOOLS }

export const EE_UNAVAILABLE_APPS =
  "Deploying needs the server's deploy agent (ee). This copy of Eigen Enterprise isn't running on a server set up with ee."

/** Variables ee sets itself; an env editor may not shadow them. */
const RESERVED_ENV = [
  'PORT',
  'HOST',
  'NODE_ENV',
  'EE_WORKLOAD',
  'EE_STATE_DIR',
  'DATABASE_URL',
  'DATABASE_ADMIN_URL',
  // The platform API and the app's mail key: set by ee and the email toggle, never by hand.
  'EE_API_URL',
  MAIL_KEY_ENV,
]

function refuseReserved(key: string) {
  if (RESERVED_ENV.includes(key))
    throw new AppUserError(`${key} is set by the server itself and can't be changed here.`)
}

const NAME = z
  .string()
  .regex(/^[a-z][a-z0-9-]{1,30}$/, 'app name: lowercase letters, digits, dashes (2–31)')
const REPO = z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/, 'repository as owner/name')
const BRANCH = z.string().regex(/^[A-Za-z0-9._/-]{1,200}$/, 'a branch name')
const HOST = hostnameSchema
const ENV_KEY = z.string().regex(/^[A-Z_][A-Z0-9_]*$/, 'a variable name in CAPITALS, like API_KEY')

const deployInput = z
  .object({
    name: NAME,
    /** New service: the connected repo + branch it builds from. Redeploys omit them. */
    repo: REPO.optional(),
    branch: BRANCH.optional(),
    kind: z.enum(['web', 'backend']).optional(),
    /** How to build and start it, when the repo has no ee.json. */
    contract: contractFormSchema.optional(),
    /** Web apps on the owner's own domain; otherwise derived from this server's host. */
    host: HOST.optional(),
    /** Several domains at once (instead of `host`): all are routed to the app, the first is its main address. */
    hosts: z.array(HOST).min(1).max(20).optional(),
    /** Push-to-deploy (GitHub App repos only). */
    autoDeploy: z.boolean().optional(),
  })
  .strict()
  .refine((i) => !(i.host && i.hosts), {
    message: 'give either host or hosts, not both',
    path: ['hosts'],
  })
const nameInput = z.object({ name: NAME }).strict()
const deployStatusInput = z.object({ name: NAME, after: z.string().datetime().optional() }).strict()
const diagnoseInput = z.object({ name: NAME, deployId: z.string().uuid() }).strict()

export type DeployStatus = { deploy: EeDeploy | null; lines: string[] }
export type DiagnoseResult = Diagnosis & { contractSource: 'repo' | 'form' }
const suggestInput = z
  .object({
    /** The app name the mirror is keyed on (a redeploy: the app's own repo + branch). */
    name: NAME,
    repo: REPO.optional(),
    branch: BRANCH.optional(),
  })
  .strict()
const envSetInput = z
  .object({ name: NAME, key: ENV_KEY, value: z.string().min(1).max(16384) })
  .strict()
const envKeyInput = z.object({ name: NAME, key: ENV_KEY }).strict()
const autoDeployInput = z
  .object({
    repoId: z.number().int().positive(),
    repo: REPO,
    ref: BRANCH,
    after: z.string().regex(/^[0-9a-f]{40}$/),
  })
  .strict()

/** The shape website.app_list answers with (advertised to MCP/OpenAPI, checked on execute). */
const appListOutput = z.object({
  managed: z.boolean(),
  catalog: z
    .object({
      runtimes: z.object({ node: z.array(z.string()), static: z.array(z.string()) }),
      services: z.array(z.string()),
      capabilities: z.array(z.string()),
    })
    .nullable(),
  repositories: z.array(
    z.object({
      fullName: z.string(),
      branch: z.string(),
      htmlUrl: z.string(),
      visibility: z.enum(['public', 'private']),
      authKind: z.enum(['public', 'deploy_key', 'github_app']),
      apps: z.array(z.string()),
    }),
  ),
  services: z.array(
    z.object({
      name: z.string(),
      kind: z.enum(['web', 'backend']),
      repo: z.string(),
      branch: z.string(),
      authKind: z.enum(['public', 'deploy_key', 'github_app']),
      status: z.enum(['healthy', 'deploying', 'failed']),
      url: z.string().nullable(),
      shortSha: z.string().nullable(),
      lastDeployedAt: z.string().nullable(),
      lastError: z.string().nullable(),
      autoDeploy: z.boolean(),
      domains: z.array(z.string()),
      lastDeploy: z
        .object({
          status: z.enum(['running', 'live', 'failed']),
          stage: z.enum(['fetching', 'building', 'starting', 'health', 'live', 'failed']),
          startedAt: z.string(),
          endedAt: z.string().nullable(),
        })
        .nullable(),
    }),
  ),
  site: z.object({
    publicHost: z.string().nullable(),
    url: z.string().nullable(),
  }),
})

export type ServiceStatus = 'healthy' | 'deploying' | 'failed'

export type ServiceView = {
  name: string
  kind: ServiceKind
  repo: string
  branch: string
  authKind: Service['authKind']
  status: ServiceStatus
  url: string | null
  shortSha: string | null
  lastDeployedAt: string | null
  lastError: string | null
  autoDeploy: boolean
}

/** The newest deploy attempt ee recorded for a workload (the overview line). */
export type LastDeploySummary = {
  status: EeDeploy['status']
  stage: EeDeploy['stage']
  startedAt: string
  endedAt: string | null
}

/** One card of the Apps overview (the site is not in here — see `site`). */
export type AppListService = ServiceView & {
  domains: string[]
  lastDeploy: LastDeploySummary | null
}

/** The company site as a service (synthesized from ee settings, D-W1; pages are gone from the surface). */
export type SiteOverview = {
  publicHost: string | null
  url: string | null
}

export type AppListRepository = Pick<
  ConnectedRepo,
  'fullName' | 'branch' | 'htmlUrl' | 'visibility' | 'authKind'
> & {
  /** App names using this exact repository and branch. */
  apps: string[]
}

export type AppListResult = {
  /** False when ee is unreachable: the rows are the store's record, nothing pretends ee spoke. */
  managed: boolean
  catalog: Catalog | null
  services: AppListService[]
  repositories: AppListRepository[]
  site: SiteOverview
}

export type DeployResult = {
  name: string
  repo: string
  branch: string
  kind: ServiceKind
  commit: string
  url: string | null
  state: 'healthy'
  contractSource: 'repo' | 'form'
  /** Each address that changed, in plain words ("shop.kindred.dev now shows the app shop instead of the company website."). */
  addresses: string[]
}

/** Human, or the agent past the approval gate (APP_AGENT_GATED_TOOLS). Never a service. */
function deployer(ctx: ToolContext, tool: string): string {
  // The brain acting for a person: that person, via the brain (CB3).
  if (isViaBrain(ctx.principal)) return principalRef(ctx.principal)
  if (ctx.principal.kind === 'human') return `human:${ctx.principal.id}`
  if (ctx.principal.kind === 'agent') return `agent:${ctx.principal.id}`
  throw toolError('permission_denied', `${tool} is run by the owner, or by the agent with the owner's approval`)
}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
/** A web app's address: its first route on this server (ee's routes are the store). */
const urlFor = (kind: ServiceKind, host: string | null | undefined) =>
  kind === 'web' && host ? `https://${host}` : null

/** The shared domain rule's plain sentence as an app error. */
function asAppError<T>(targets: WebsiteTargets, call: () => T): T {
  try {
    return call()
  } catch (err) {
    if (targets.isTargetFailure(err) && err instanceof Error) throw new AppUserError(err.message, { cause: err })
    throw err
  }
}

/** ee failures in plain words; the original stays in the server log and as `cause`. */
async function viaEeWith<T>(failureOf: EeFailureOf, what: string, call: () => Promise<T>): Promise<T> {
  try {
    return await call()
  } catch (err) {
    if (err instanceof AppUserError) throw err
    const failure = failureOf(err)
    if (failure?.kind === 'unavailable')
      throw new AppUserError(EE_UNAVAILABLE_APPS, { cause: err })
    if (failure?.kind === 'server') {
      console.error(`[website/apps] ee could not ${what}: ${failure.status} ${failure.message}`)
      throw new AppUserError(
        `The server's deploy agent could not ${what}. Try again; if it keeps happening, ask in the chat.`,
        {
          cause: err,
        },
      )
    }
    throw err
  }
}

function statusOf(s: Service, w: EeStatus['workloads'][number] | undefined): ServiceStatus {
  if (s.state === 'deploying') return 'deploying'
  if (w?.live && !w.lastError && s.state !== 'failed') return 'healthy'
  return 'failed'
}

/** Without ee there is no live state to ask: the row's own record is the truth. */
function statusFromRow(s: Service): ServiceStatus {
  if (s.state === 'healthy') return 'healthy'
  if (s.state === 'failed') return 'failed'
  return 'deploying'
}

export function createAppTools(deps: AppToolDeps = {}): ToolDescriptor[] {
  const ee: AppsEe = deps.ee ?? liveEe()
  const repos = deps.repos ?? defaultConnectedRepoStore()
  const services = deps.services ?? defaultServiceStore()
  const mailKeys = deps.mailKeys ?? dbAppMailKeys()
  const now = deps.now ?? (() => new Date())
  const hostRule = deps.targets ?? liveTargets()
  const failureOf = deps.eeFailureOf ?? liveEeFailureOf
  const requireHuman = deps.requireHuman ?? liveRequireHuman
  const viaEe = <T,>(what: string, call: () => Promise<T>): Promise<T> => viaEeWith(failureOf, what, call)
  const mintToken =
    deps.mintToken ??
    (async (installationId: number) => {
      const github = defaultGitHubStore()
      const conn = await github.connection()
      if (!conn)
        throw new AppUserError(
          'GitHub is not connected any more — reconnect it under Website → GitHub.',
        )
      const creds = await github.credentials()
      return githubAppOf(websiteContext()).api().installationToken(conn.appId, creds.privateKeyPem, installationId)
    })

  async function connectedRepo(fullName: string, branch: string): Promise<ConnectedRepo> {
    const found = (await repos.list()).find(
      (r) => sameName(r.fullName, fullName) && r.branch === branch,
    )
    if (!found)
      throw new AppUserError(
        `Connect ${fullName} (${branch}) first under Website → GitHub, then deploy it.`,
      )
    return found
  }

  /** Fetch → contract → app → route → health. Records the outcome on the service row. */

  async function deploy(i: z.infer<typeof deployInput>, author: string): Promise<DeployResult> {
    const startedAt = now()
    const existing = await services.get(i.name)
    if (!existing && (!i.repo || !i.branch || !i.kind)) {
      throw new AppUserError(
        `There is no app called ${i.name} yet. To deploy a new one, give its repo, branch and kind (web app or back-end service).`,
      )
    }
    if (
      existing &&
      ((i.repo && !sameName(i.repo, existing.repoFullName)) ||
        (i.branch && i.branch !== existing.branch))
    ) {
      throw new AppUserError(
        `${i.name} deploys ${existing.repoFullName} (${existing.branch}). To deploy another repo or branch, give it a new name.`,
      )
    }
    const repoName = existing?.repoFullName ?? i.repo!
    const branch = existing?.branch ?? i.branch!
    const kind = i.kind ?? existing!.kind
    const repo = await connectedRepo(repoName, branch)
    const autoDeploy = i.autoDeploy ?? existing?.autoDeploy ?? false
    if (autoDeploy && (repo.authKind !== 'github_app' || repo.repoId === null)) {
      throw new AppUserError(
        'Push-to-deploy needs the repo connected through the GitHub App. Repos read with a deploy key or by public link are deployed by hand (Redeploy).',
      )
    }

    const status = await viaEe('read the server status', () => ee.status())
    const workload = status.workloads.find((w) => w.name === i.name)
    if (workload && !existing)
      throw new AppUserError(`An app named ${i.name} already runs here. Pick another name.`)

    // The given domains (deduplicated, order kept); the first is the app's main address.
    const given = [...new Set(i.hosts ?? (i.host ? [i.host] : []))]
    // What each address shows now is the domains rule's to judge (it may switch to this app,
    // never the console or calls); checked before anything is built.
    for (const h of given) asAppError(hostRule, () => hostRule.planTarget(status, h, { kind: 'app', app: i.name }))
    let host: string | null = null
    if (kind === 'web') {
      const current = status.routes.find((r) => r.workload === i.name)?.host
      host = given[0] ?? current ?? appHost(status.settings.consoleHost, i.name)
      if (!host) {
        throw new AppUserError(
          `This server has no automatic address for apps. Give ${i.name} a domain (for example ${i.name}.yourdomain.com) and point its DNS at this server.`,
        )
      }
    }

    const fetch = await fetchInputFor(repo, i.name, mintToken)
    const fetched = await viaEe(`fetch ${repo.fullName} (${branch}) from GitHub`, () =>
      ee.fetchSource(fetch),
    )
    const [repoContract, catalog] = await Promise.all([
      viaEe("read the repo's ee.json", () =>
        ee.sourceContract({ name: mirrorName(i.name), rev: fetched.rev }),
      ),
      viaEe('read the catalog', () => ee.catalog()),
    ])
    // The saved build settings of the last healthy deploy outrank what ee
    // still holds: they are what the owner last deployed through Eigen.
    const savedApp = existing?.contract ? contractFromForm(existing.contract) : null
    const resolved = resolveContract({
      repo: repoContract,
      form: i.contract ?? null,
      stored: savedApp ?? workload?.contract ?? null,
      catalog,
    })
    // The config a later Redeploy replays: the form that produced this deploy,
    // or (when this deploy fell back to a stored contract) that contract as
    // form values, when the form can express it. An ee.json app saves nothing
    // — its config lives in the repo.
    const saved =
      resolved.source === 'form'
        ? (i.contract ??
          (resolved.contract.build.length <= 2 ? formFromContract(resolved.contract) : null))
        : null

    await services.upsert({
      name: i.name,
      kind,
      repoFullName: repo.fullName,
      branch,
      repoId: repo.repoId,
      authKind: repo.authKind,
      autoDeploy,
      createdBy: author,
    })
    await services.markDeploying(i.name)

    // A failed deploy keeps the previous saved settings; only a healthy deploy
    // overwrites them (or clears them, when the repo's ee.json took over).
    const keep = existing?.contract ?? null
    const record = (
      state: 'healthy' | 'failed',
      error: string | null,
      contract: ContractForm | null,
    ) =>
      services.recordDeploy(i.name, {
        state,
        rev: fetched.rev,
        error,
        by: author,
        at: now(),
        contract,
      })
    const addresses: string[] = []
    try {
      await ee.createApp({
        name: i.name,
        source: { kind: 'git', mirror: fetched.mirror, ref: branch, rev: fetched.rev },
        env: {},
        secrets: workload?.declaredSecrets ?? [],
        deploy: { auto: false },
        ...(resolved.source === 'form' ? { contract: resolved.contract } : {}),
        author,
      })
      for (const h of host ? [...new Set([host, ...given])] : []) {
        const change = await hostRule.setTarget(ee, { host: h, shows: { kind: 'app', app: i.name }, author })
        if (change.changed) addresses.push(change.message)
      }
    } catch (err) {
      if (hostRule.isTargetFailure(err) && err instanceof Error) {
        await record('failed', err.message, keep)
        throw new AppUserError(err.message, { cause: err })
      }
      const failure = failureOf(err)
      const plain =
        failure?.kind === 'server' && failure.type === 'urn:ee:catalog_gap'
          ? gapError((failure.body as { missing?: string[] } | null)?.missing ?? [], catalog)
          : null
      if (plain) {
        await record('failed', plain.message, keep)
        throw plain
      }
      await record('failed', 'The server could not apply this deploy.', keep)
      return viaEe(`deploy ${i.name}`, () => Promise.reject(err))
    }

    const after = await viaEe('read the server status', () => ee.status())
    const live = after.workloads.find((w) => w.name === i.name)
    const isNew =
      live?.live?.release === 'static' || live?.live?.release.startsWith(fetched.rev.slice(0, 16))
    if (live && isNew && !live.lastError) {
      await record('healthy', null, saved)
      return {
        name: i.name,
        repo: repo.fullName,
        branch,
        kind,
        commit: fetched.rev,
        url: urlFor(kind, host),
        state: 'healthy',
        contractSource: resolved.source,
        addresses,
      }
    }
    const message = await failureMessage(
      i.name,
      startedAt,
      live?.live != null,
      live?.lastError ?? null,
    )
    console.error(
      `[website/apps] deploy of ${i.name} @ ${fetched.rev.slice(0, 12)} failed: ${live?.lastError ?? 'no live release'}`,
    )
    await record('failed', message, keep)
    throw new AppUserError(message)
  }

  /**
   * The plain cause ee recorded for this attempt (its deploy record), never a
   * pointer elsewhere: the page shows it with the log, and offers the AI.
   */
  async function failureMessage(
    name: string,
    startedAt: Date,
    previousServes: boolean,
    lastError: string | null,
  ): Promise<string> {
    const { deploys } = await viaEe('read the deploy record', () => ee.deploys(name))
    const last = deploys[0]
    const keeps = previousServes ? ' The previous version keeps serving.' : ''
    if (last?.status === 'failed' && last.error) {
      const retried = Date.parse(last.startedAt) >= startedAt.getTime() - 1000
      const again = retried
        ? ''
        : ' This exact version and build settings failed before, so it was not retried: change the build settings or push a fix.'
      return `${failureSentence(name, last)}${again}${keeps}`
    }
    if (lastError) return `${name} could not be deployed: ${sentence(firstLine(lastError))}${keeps}`
    return `${name} did not go live and the server recorded no cause.${keeps} Ask the AI in the chat to look at the server's events for ${name}.`
  }

  async function views(): Promise<{ services: ServiceView[]; status: EeStatus }> {
    const [rows, status] = await Promise.all([
      services.list(),
      viaEe('read the server status', () => ee.status()),
    ])
    return {
      status,
      services: rows.map((s) => {
        const w = status.workloads.find((x) => x.name === s.name)
        return {
          name: s.name,
          kind: s.kind,
          repo: s.repoFullName,
          branch: s.branch,
          authKind: s.authKind,
          status: statusOf(s, w),
          url: urlFor(s.kind, status.routes.find((r) => r.workload === s.name)?.host),
          shortSha: s.lastRev ? s.lastRev.slice(0, 7) : null,
          lastDeployedAt: s.lastDeployedAt ? s.lastDeployedAt.toISOString() : null,
          lastError: s.lastError,
          autoDeploy: s.autoDeploy,
        }
      }),
    }
  }

  async function mustService(name: string): Promise<Service> {
    const s = await services.get(name)
    if (!s) throw new AppUserError(`There is no app called ${name}.`)
    return s
  }

  /** The newest attempt ee recorded (optionally only one that started after `after`). */
  async function latestDeploy(name: string, after: Date | null): Promise<DeployStatus> {
    const { deploys } = await viaEe('read the deploy record', () => ee.deploys(name))
    const deploy =
      deploys.find((d) => !after || Date.parse(d.startedAt) >= after.getTime() - 1000) ?? null
    if (!deploy) return { deploy: null, lines: [] }
    const { lines } = await viaEe('read the deploy log', () => ee.deployLog(deploy.id))
    return { deploy, lines }
  }

  async function diagnose(userId: string, name: string, deployId: string): Promise<DiagnoseResult> {
    const { deploy, lines } = await viaEe('read the deploy log', () => ee.deployLog(deployId))
    if (deploy.workload !== name) throw new AppUserError(`That deploy isn't one of ${name}'s.`)
    if (deploy.status !== 'failed') {
      throw new AppUserError(
        deploy.status === 'live'
          ? 'That deploy went live; there is nothing to diagnose.'
          : 'That deploy is still running.',
      )
    }
    const status = await viaEe('read the server status', () => ee.status())
    const w = status.workloads.find((x) => x.name === name)
    const source = w?.source.kind === 'git' ? w.source : null
    const repoContract = source
      ? await viaEe("read the repo's ee.json", () =>
          ee.sourceContract({ name: mirrorName(name), rev: source.rev }),
        )
      : null
    const contractSource: 'repo' | 'form' = repoContract?.present ? 'repo' : 'form'
    const contract =
      contractSource === 'repo' ? (repoContract?.contract ?? null) : (w?.contract ?? null)
    const files = source
      ? (
          await viaEe('list the repo files', () =>
            ee.sourceFiles({ name: mirrorName(name), rev: source.rev }),
          )
        ).files
      : null
    const answer = await diagnoseDeploy(
      userId,
      {
        app: name,
        deploy,
        failedStage: failedStageOf(deploy),
        logTail: lines,
        contract,
        contractSource,
        files,
      },
      deps.diagnoseLlm ?? gatewayDiagnoseLlm,
    )
    return { ...answer, contractSource }
  }

  return [
    {
      name: 'website.app_list',
      module: WEBSITE_MODULE_ID,
      summary:
        'The Apps overview: every connected repository and branch, its linked apps, and every app with domains, URL, status and newest deploy attempt. Includes the company site address and whether a deployment server is connected. With managed:false, repositories and app records remain available; live server state is unavailable.',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      outputSchema: appListOutput,
      permission: { roles: ['admin', 'agent'] },
      handler: async (): Promise<AppListResult> => {
        const [rows, connected] = await Promise.all([services.list(), repos.list()])
        const repositories: AppListRepository[] = connected.map((repo) => ({
          fullName: repo.fullName,
          branch: repo.branch,
          htmlUrl: repo.htmlUrl,
          visibility: repo.visibility,
          authKind: repo.authKind,
          apps: rows
            .filter((s) => sameName(s.repoFullName, repo.fullName) && s.branch === repo.branch)
            .map((s) => s.name),
        }))
        let status: EeStatus | null = null
        try {
          status = await ee.status()
        } catch (err) {
          // Only "ee is not there" becomes the explicit managed:false state (the
          // page says so); any other ee problem stays loud, in plain words.
          if (failureOf(err)?.kind !== 'unavailable')
            await viaEe('read the server status', () => Promise.reject(err))
        }
        const site: SiteOverview = {
          publicHost: status?.settings.publicHost ?? null,
          // Same host normalization as website.site_info: a bare host becomes https://host.
          url: status?.settings.publicHost ? siteOrigin(status.settings.publicHost) : null,
        }
        if (!status) {
          return {
            managed: false,
            catalog: null,
            repositories,
            site,
            services: rows.map((s) => ({
              name: s.name,
              kind: s.kind,
              repo: s.repoFullName,
              branch: s.branch,
              authKind: s.authKind,
              status: statusFromRow(s),
              url: null,
              shortSha: s.lastRev ? s.lastRev.slice(0, 7) : null,
              lastDeployedAt: s.lastDeployedAt ? s.lastDeployedAt.toISOString() : null,
              lastError: s.lastError,
              autoDeploy: s.autoDeploy,
              domains: [],
              lastDeploy: null,
            })),
          }
        }
        // What a build form can pick from (D16: nothing outside the catalog).
        const catalog = await viaEe('read the catalog', () => ee.catalog())
        const cards = await Promise.all(
          rows.map(async (s) => {
            const w = status.workloads.find((x) => x.name === s.name)
            const domains = status.routes.filter((r) => r.workload === s.name).map((r) => r.host)
            const { deploys } = await viaEe(`read the deploys of ${s.name}`, () =>
              ee.deploys(s.name),
            )
            const last = deploys[0] ?? null
            return {
              name: s.name,
              kind: s.kind,
              repo: s.repoFullName,
              branch: s.branch,
              authKind: s.authKind,
              status: statusOf(s, w),
              // The first route is the app's address on this server.
              url: domains[0] ? `https://${domains[0]}` : null,
              shortSha: s.lastRev ? s.lastRev.slice(0, 7) : null,
              lastDeployedAt: s.lastDeployedAt ? s.lastDeployedAt.toISOString() : null,
              lastError: s.lastError,
              autoDeploy: s.autoDeploy,
              domains,
              lastDeploy: last
                ? {
                    status: last.status,
                    stage: last.stage,
                    startedAt: last.startedAt,
                    endedAt: last.endedAt,
                  }
                : null,
            }
          }),
        )
        return { managed: true, catalog, services: cards, repositories, site }
      },
    },
    {
      name: 'website.app_get',
      module: WEBSITE_MODULE_ID,
      summary:
        "One app's detail: status, deploy history, domains, env variable NAMES (values are never shown), and where its build contract comes from.",
      auditClass: 'read',
      inputSchema: nameInput,
      permission: { roles: ['admin', 'agent'] },
      handler: async (_ctx, input) => {
        const { name } = nameInput.parse(input)
        const svc = await mustService(name)
        const { services: all, status } = await views()
        const view = all.find((s) => s.name === name)!
        const w = status.workloads.find((x) => x.name === name)
        const { events } = await viaEe('read the deploy history', () => ee.events(name))
        // ee's live workload is the truth while it lasts; the saved build
        // settings keep the page (and Redeploy) working when it's gone.
        const savedContract = svc.contract ? contractFromForm(svc.contract) : null
        return {
          ...view,
          env: w?.secrets ?? [],
          domains: status.routes.filter((r) => r.workload === name).map((r) => r.host),
          contractSource: w?.contract || savedContract ? 'form' : 'repo',
          contract: w?.contract ?? savedContract,
          catalog: await viaEe('read the catalog', () => ee.catalog()),
          mail: { enabled: svc.mailKeyId !== null },
          history: events
            .filter(
              (e) =>
                e.type.startsWith('deploy.') ||
                e.type === 'workload.error' ||
                e.type === 'secret.set',
            )
            .reverse()
            .map((e) => ({ time: e.time, type: e.type, message: e.message })),
        }
      },
    },
    {
      name: 'website.app_deploy_status',
      module: WEBSITE_MODULE_ID,
      summary:
        "An app's latest deploy attempt: stage (fetching, building, starting, health, live, failed) with timestamps, the plain cause if it failed, and its build + start log (secrets redacted).",
      auditClass: 'read',
      inputSchema: deployStatusInput,
      permission: { roles: ['admin', 'agent'] },
      handler: async (_ctx, input) => {
        const i = deployStatusInput.parse(input)
        return latestDeploy(i.name, i.after ? new Date(i.after) : null)
      },
    },
    {
      name: 'website.app_diagnose',
      module: WEBSITE_MODULE_ID,
      summary:
        "Ask the AI what went wrong with a failed deploy: it reads the failed stage, ee's recorded cause, the log tail, the build contract and the repo's file list, and answers with the cause, the fix, and (when the build form is the contract) suggested contract changes.",
      auditClass: 'read',
      inputSchema: diagnoseInput,
      permission: { roles: ['admin', 'agent'] },
      handler: async (ctx, input) => {
        const i = diagnoseInput.parse(input)
        await mustService(i.name)
        return diagnose(ctx.principal.id, i.name, i.deployId)
      },
    },
    {
      name: 'website.app_logs',
      module: WEBSITE_MODULE_ID,
      summary: "Recent log lines of an app's live version (plain text).",
      auditClass: 'read',
      inputSchema: nameInput,
      permission: { roles: ['admin', 'agent'] },
      handler: async (_ctx, input) => {
        const { name } = nameInput.parse(input)
        await mustService(name)
        try {
          const out = await ee.logs(name)
          return { name, lines: out.lines }
        } catch (err) {
          const failure = failureOf(err)
          if (failure?.kind === 'server' && failure.status === 404) {
            throw new AppUserError(`Nothing of ${name} is live yet, so there are no logs.`, {
              cause: err,
            })
          }
          return viaEe(`read the logs of ${name}`, () => Promise.reject(err))
        }
      },
    },
    {
      name: 'website.app_suggest_contract',
      module: WEBSITE_MODULE_ID,
      summary:
        "Let AI fill in the build form: reads the repo's README and manifests through the server's mirror and proposes runtime (from the catalog), install/build/start commands, health path and folder to serve, with reasons and warnings. Changes nothing (owner only).",
      auditClass: 'read',
      inputSchema: suggestInput,
      permission: { roles: ['admin'] },
      handler: async (ctx, input): Promise<ContractSuggestion> => {
        requireHuman(ctx, 'website.app_suggest_contract')
        const i = suggestInput.parse(input)
        const existing = await services.get(i.name)
        const repoName = i.repo ?? existing?.repoFullName
        const branch = i.branch ?? existing?.branch
        if (!repoName || !branch) {
          throw new AppUserError('Pick the repo and branch first, then let AI fill this out.')
        }
        const repo = await connectedRepo(repoName, branch)
        const fetchInput = await fetchInputFor(repo, i.name, mintToken)
        const fetched = await viaEe(`fetch ${repo.fullName} (${branch}) from GitHub`, () =>
          ee.fetchSource(fetchInput),
        )
        return viaEe('read the repo', () =>
          suggestContract(
            { ee, ...(deps.chat ? { chat: deps.chat } : {}) },
            { userId: ctx.principal.id, mirror: mirrorName(i.name), rev: fetched.rev },
          ),
        )
      },
    },
    {
      name: 'website.app_deploy',
      module: WEBSITE_MODULE_ID,
      summary:
        "Deploy a connected GitHub repo + branch as an app on this server, or redeploy an app by name. The build contract comes from the repo's ee.json, else from `contract` (runtime, install, start, health). Health-gated and blue-green: a failing release never replaces the live one. The agent needs the owner's approval.",
      auditClass: 'mutate',
      // 'public': a deploy puts new code live at a reachable address (on a
      // server, the open internet). Under "reasonable" it still waits for the
      // owner, like publishing a page; only "allow all" lets it through.
      approvalRisk: 'public',
      activity: (input: z.infer<typeof deployInput>, output?: DeployResult) => {
        if (output) return `Deployed ${output.repo} (${output.branch}) as ${output.name}`
        if (input.repo && input.branch)
          return `Tried to deploy ${input.repo} (${input.branch}) as ${input.name}`
        return `Tried to deploy ${input.name}`
      },
      inputSchema: deployInput,
      permission: { roles: ['admin', 'agent'] },
      handler: async (ctx, input) => {
        const author = deployer(ctx, 'website.app_deploy')
        return deploy(deployInput.parse(input), author)
      },
    },
    {
      name: 'website.app_env_set',
      module: WEBSITE_MODULE_ID,
      summary:
        "Set an environment variable for an app. The value is stored sealed by the server and never shown again; the app restarts with it (health-gated). The agent needs the owner's approval.",
      auditClass: 'mutate',
      // 'public': it restarts a live app with new configuration, a change visible to its users.
      approvalRisk: 'public',
      activity: (input: z.infer<typeof envSetInput>) => `Set ${input.key} on ${input.name}`,
      inputSchema: envSetInput,
      permission: { roles: ['admin', 'agent'] },
      handler: async (ctx, input) => {
        const author = deployer(ctx, 'website.app_env_set')
        const i = envSetInput.parse(input)
        refuseReserved(i.key)
        await mustService(i.name)
        const out = await viaEe(`store ${i.key}`, () =>
          ee.setSecret({ workload: i.name, name: i.key, value: i.value, author }),
        )
        if (out.reconcileError)
          console.error(`[website/apps] ${i.name} after setting ${i.key}: ${out.reconcileError}`)
        return { name: i.name, key: i.key, applied: out.reconcileError === null }
      },
    },
    {
      name: 'website.app_env_reveal',
      module: WEBSITE_MODULE_ID,
      summary:
        "Show the value of one of an app's environment variables (human only: the agent never reads a value back). Each reveal is recorded in the app's history, without the value.",
      auditClass: 'read',
      inputSchema: envKeyInput,
      permission: { roles: ['admin'] },
      handler: async (ctx, input) => {
        const author = requireHuman(ctx, 'website.app_env_reveal', 'Website › Apps')
        const i = envKeyInput.parse(input)
        refuseReserved(i.key)
        await mustService(i.name)
        const { value } = await viaEe(`read ${i.key}`, () =>
          ee.revealSecret({ workload: i.name, name: i.key, author }),
        )
        return { name: i.name, key: i.key, value }
      },
    },
    {
      name: 'website.app_env_delete',
      module: WEBSITE_MODULE_ID,
      summary:
        "Delete an environment variable from an app: its value and the app's use of it. The app restarts without it (health-gated). The agent needs the owner's approval.",
      auditClass: 'mutate',
      approvalRisk: 'public',
      activity: (input: z.infer<typeof envKeyInput>) => `Deleted ${input.key} on ${input.name}`,
      inputSchema: envKeyInput,
      permission: { roles: ['admin', 'agent'] },
      handler: async (ctx, input) => {
        const author = deployer(ctx, 'website.app_env_delete')
        const i = envKeyInput.parse(input)
        refuseReserved(i.key)
        await mustService(i.name)
        const out = await viaEe(`delete ${i.key}`, () =>
          ee.deleteSecret({ workload: i.name, name: i.key, author }),
        )
        if (out.reconcileError)
          console.error(`[website/apps] ${i.name} after deleting ${i.key}: ${out.reconcileError}`)
        return { name: i.name, key: i.key, applied: out.reconcileError === null }
      },
    },
    {
      name: 'website.app_mail_enable',
      module: WEBSITE_MODULE_ID,
      summary:
        'Allow an app to send email through this server (human only). A key that can only send mail is minted and sealed into the app as EE_API_KEY; the app is rebuilt with it (minutes, health-gated). Turning it on again rotates the key.',
      auditClass: 'mutate',
      approvalRisk: 'public',
      activity: (input: z.infer<typeof nameInput>) => `Allowed the app ${input.name} to send email`,
      inputSchema: nameInput,
      permission: { roles: ['admin'] },
      handler: async (ctx, input) => {
        const author = requireHuman(ctx, 'website.app_mail_enable')
        const { name } = nameInput.parse(input)
        const svc = await mustService(name)
        const { id, raw } = await mailKeys.mint({ userId: ctx.principal.id, name: `app:${name}` })
        let out: { reconcileError: string | null }
        try {
          out = await viaEe('store the mail key', () =>
            ee.setSecret({ workload: name, name: MAIL_KEY_ENV, value: raw, author }),
          )
        } catch (err) {
          // Never leave a live key that no app holds.
          await mailKeys.revoke(id)
          throw err
        }
        if (svc.mailKeyId) await mailKeys.revoke(svc.mailKeyId)
        await services.setMailKey(name, id)
        if (out.reconcileError)
          console.error(`[website/apps] ${name} after enabling email: ${out.reconcileError}`)
        return { name, enabled: true, applied: out.reconcileError === null }
      },
    },
    {
      name: 'website.app_mail_disable',
      module: WEBSITE_MODULE_ID,
      summary:
        'Stop an app from sending email (human only). Its key is revoked at once; the app keeps running and its next send is refused.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof nameInput>) =>
        `Stopped the app ${input.name} from sending email`,
      inputSchema: nameInput,
      permission: { roles: ['admin'] },
      handler: async (ctx, input) => {
        requireHuman(ctx, 'website.app_mail_disable')
        const { name } = nameInput.parse(input)
        const svc = await mustService(name)
        if (svc.mailKeyId) await mailKeys.revoke(svc.mailKeyId)
        await services.setMailKey(name, null)
        return { name, enabled: false }
      },
    },
    {
      name: 'website.app_remove',
      module: WEBSITE_MODULE_ID,
      summary:
        'Stop and remove an app from this server, with its route (human only). The repo stays connected.',
      auditClass: 'mutate',
      approvalRisk: 'destructive',
      activity: (input: z.infer<typeof nameInput>) => `Removed the app ${input.name}`,
      inputSchema: nameInput,
      permission: { roles: ['admin'] },
      handler: async (ctx, input) => {
        const author = requireHuman(ctx, 'website.app_remove')
        const { name } = nameInput.parse(input)
        const svc = await mustService(name)
        const status = await viaEe('read the server status', () => ee.status())
        if (status.workloads.some((w) => w.name === name)) {
          await viaEe(`remove ${name}`, () => ee.removeApp({ name, author }))
        }
        if (svc.mailKeyId) await mailKeys.revoke(svc.mailKeyId)
        await services.remove(name)
        return { name, removed: true }
      },
    },
    {
      name: 'website.app_auto_deploy',
      module: WEBSITE_MODULE_ID,
      summary:
        'Webhook path: deploy a push to every service built from that repo id + branch with push-to-deploy on.',
      auditClass: 'mutate',
      activity: (
        input: z.infer<typeof autoDeployInput>,
        output?: { deployed: { name: string }[] },
      ) => {
        if (!output) return `Deployed a push to ${input.repo}`
        if (output.deployed.length === 0)
          return `Received a push to ${input.repo}; no app deploys it automatically`
        return `Deployed a push to ${input.repo} to ${output.deployed.map((d) => d.name).join(', ')}`
      },
      inputSchema: autoDeployInput,
      permission: { roles: ['service'] },
      handler: async (ctx, input) => {
        if (ctx.principal.kind !== 'service') {
          throw toolError('permission_denied', 'website.app_auto_deploy is reserved for the GitHub webhook')
        }
        const i = autoDeployInput.parse(input)
        // By GitHub's numeric id, so a renamed repo still deploys.
        const targets = (await services.list()).filter(
          (s) =>
            s.autoDeploy &&
            s.authKind === 'github_app' &&
            s.repoId === i.repoId &&
            s.branch === i.ref,
        )
        const deployed: Array<{ name: string; commit?: string; error?: string }> = []
        for (const s of targets) {
          try {
            const r = await deploy({ name: s.name }, 'github:auto-deploy')
            deployed.push({ name: s.name, commit: r.commit })
          } catch (err) {
            deployed.push({ name: s.name, error: err instanceof Error ? err.message : String(err) })
          }
        }
        return { deployed }
      },
    },
  ]
}

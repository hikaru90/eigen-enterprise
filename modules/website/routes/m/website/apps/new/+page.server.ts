import type { ServiceView } from '../../../../../apps/tools'
import type {
  ConnectedRepoView,
  GitHubConnectStatus,
  InspectedRepo,
} from '../../../../../github/connect-tools'
import { randomBytes } from 'node:crypto'
import { fail, redirect } from '@sveltejs/kit'
import { pageRefusal as refusalReport, type EeCatalog as Catalog, type PageErrorReport as ErrorReport } from 'eigen-sdk/official'
import type { Actions, PageServerLoad } from 'eigen-sdk/official/ui/types'
import { githubErrorReport as githubErrorReportWith } from '../../../../../github/plain-errors'
import { liveGitHubApiFailureOf, ownerRun } from '../../../../../live'
import { requireAdmin } from '../../../../../page-auth'
import { appErrorReport, logAppFailure } from '../../../../../apps/app-errors'
import { contractFormSchema } from '../../../../../apps/contract'
import { settleBriefly, startOwnerDeploy } from '../../../../../apps/deploy-runner'
import { appSlug, freeName } from '../../../../../apps/host'
import { GITHUB_STATE_COOKIE, githubAppManifest } from '../../../../../github/app-manifest'
import { RepoNotVisibleError } from '../../../../../github/connect-tools'
import { parseGitHubRepo } from '../../../../../github/repo-url'
import { formContract } from '../form'

/** The one error shape for a GitHub failure (GitHub API failures read through ctx.github.app). */
const githubErrorReport = (err: unknown, ctx: { attempted: string; tool?: string; input?: unknown }): ErrorReport =>
  githubErrorReportWith(liveGitHubApiFailureOf, err, ctx)

const SETTLE_MS = 1500

/**
 * /m/website/apps/new: adding an app from a repo (decision D-W4). Connecting
 * the repo — inspect, a deploy key only when the repo is private — is a step
 * of the flow; the Deploy click at the end is the same the Apps overview had.
 * The owner's click is their approval (ownerRun); GitHub errors reach the
 * page as plain sentences, never raw API errors.
 */

/** A connected repo as the stepper shows it. */
export type RepoRow = {
  fullName: string
  branch: string
  htmlUrl: string
  visibility: 'public' | 'private'
  authKind: 'public' | 'github_app' | 'deploy_key'
  /** A service already deploys this repo + branch (so it may not be disconnected here). */
  used: boolean
  usedBy: string | null
  /** A free app name derived from the repo (free of the names in takenNames). */
  suggestedName: string
}

/** A repo the installed GitHub App can see, not connected yet. */
export type AvailableRepoRow = {
  repoId: number
  fullName: string
  visibility: 'public' | 'private'
  defaultBranch: string
}

type SubstrateStatus =
  { managed: true; settings: { consoleHost: string } } | { managed: false; reason: string }

export const load = (async (event) => {
  const user = await requireAdmin(event.locals.user)
  const listed = await ownerRun<{ github: GitHubConnectStatus; repos: ConnectedRepoView[] }>(
    user,
    'website.github_list_repos',
    {},
  )
  let services: ServiceView[] = []
  let catalog: Catalog | null = null
  let appsError: ErrorReport | null = null
  try {
    // When ee is unreachable app_list does not throw: it returns the services from
    // the database with `catalog: null`; the not-managed state is read below.
    const out = await ownerRun<{ services: ServiceView[]; catalog: Catalog | null }>(
      user,
      'website.app_list',
      {},
    )
    services = out.services
    catalog = out.catalog
  } catch (err) {
    logAppFailure('website.app_list', err)
    appsError = appErrorReport(err, {
      attempted: 'Listing the apps',
      tool: 'website.app_list',
      input: {},
    })
  }
  // ee unreachable is the explicit not-managed state (never a fallback): the
  // page keeps working for repo connecting and says plainly why deploy is off.
  const status = await ownerRun<SubstrateStatus>(user, 'substrate.status', {})

  let available: AvailableRepoRow[] | null = null
  let availableError: ErrorReport | null = null
  if (listed.github.installed) {
    try {
      available = await ownerRun<AvailableRepoRow[]>(user, 'website.github_available_repos', {})
    } catch (err) {
      logAppFailure('website.github_available_repos', err)
      availableError = githubErrorReport(err, {
        attempted: 'Listing the repositories the GitHub App can see',
        tool: 'website.github_available_repos',
        input: {},
      })
    }
  }

  const taken = new Set(services.map((s) => s.name))
  const serviceOf = (r: ConnectedRepoView) =>
    services.find((s) => s.repo.toLowerCase() === r.fullName.toLowerCase() && s.branch === r.branch)

  // The GitHub App connection lives here now (it exists to feed this page).
  // Same manifest and state cookie the callback endpoints under
  // /settings/hosting/github expect — their shape stays verbatim.
  let githubManifest: { json: string; state: string } | null = null
  if (!listed.github.connected) {
    const state = randomBytes(16).toString('hex')
    event.cookies.set(GITHUB_STATE_COOKIE, state, {
      path: '/settings/hosting/github',
      httpOnly: true,
      sameSite: 'lax',
      secure: event.url.protocol === 'https:',
      maxAge: 60 * 30,
    })
    githubManifest = {
      json: JSON.stringify(githubAppManifest(event.url.origin, randomBytes(2).toString('hex'))),
      state,
    }
  }

  return {
    ownerId: user.id,
    repoHint: event.url.searchParams.get('repo'),
    branchHint: event.url.searchParams.get('branch'),
    github: listed.github,
    githubManifest,
    repos: listed.repos.map((r) => {
      const usedBy = serviceOf(r)
      return {
        fullName: r.fullName,
        branch: r.branch,
        htmlUrl: r.htmlUrl,
        visibility: r.visibility,
        authKind: r.authKind,
        used: usedBy !== undefined,
        usedBy: usedBy?.name ?? null,
        suggestedName: freeName(taken, appSlug(r.fullName.split('/')[1] ?? r.fullName)),
      }
    }),
    available,
    availableError,
    takenNames: services.map((s) => s.name),
    catalog,
    appsError,
    managed: status.managed,
    consoleHost: status.managed ? status.settings.consoleHost : null,
    managedReason: status.managed ? null : status.reason,
  }
}) satisfies PageServerLoad

const field = (f: FormData, name: string) => String(f.get(name) ?? '').trim()

type DeployKeyPending = { repo: string; keyId: string; publicKey: string; addKeyUrl: string }

function pendingKey(f: FormData): DeployKeyPending {
  const repo = field(f, 'repo')
  return {
    repo,
    keyId: field(f, 'keyId'),
    publicKey: field(f, 'publicKey'),
    addKeyUrl: `https://github.com/${repo}/settings/keys/new`,
  }
}

const keysPage = (repo: string) => ({
  href: `https://github.com/${repo}/settings/keys`,
  label: `Deploy keys of ${repo} on GitHub`,
})

export const actions = {
  /** Read a repo (link or owner/name) as GitHub sees it: visibility decides the next step. */
  inspect: async (event) => {
    const user = await requireAdmin(event.locals.user)
    const repo = field(await event.request.formData(), 'repo')
    try {
      const inspected = await ownerRun<InspectedRepo>(user, 'website.github_inspect_repo', { repo })
      const parsed = parseGitHubRepo(repo)
      const linked = parsed.ok ? parsed.branch : null
      const branch =
        linked && inspected.branches.includes(linked) ? linked : inspected.defaultBranch
      return { action: 'inspect' as const, repo, inspected, branch }
    } catch (err) {
      logAppFailure('website.github_inspect_repo', err)
      // A private repo without the GitHub App is invisible to a plain read —
      // that is exactly the case the deploy-key flow below is for, so the
      // stepper offers it instead of dead-ending on the sentence.
      const keyPath = err instanceof RepoNotVisibleError && !err.appInstalled
      return fail(400, {
        action: 'inspect' as const,
        repo,
        ...(keyPath ? { keyPath: true as const } : {}),
        ...githubErrorReport(err, {
          attempted: `Reading the repository ${repo}`,
          tool: 'website.github_inspect_repo',
          input: { repo },
        }),
      })
    }
  },

  /** Step 1 of the private flow: ee makes a read-only key; the page only carries its public half. */
  deployKeyCreate: async (event) => {
    const user = await requireAdmin(event.locals.user)
    const repo = field(await event.request.formData(), 'repo')
    try {
      const key = await ownerRun<DeployKeyPending>(user, 'website.github_deploy_key_create', {
        repo,
      })
      return { action: 'deploy_key' as const, ...key }
    } catch (err) {
      logAppFailure('website.github_deploy_key_create', err)
      return fail(400, {
        action: 'deploy_key' as const,
        repo,
        ...githubErrorReport(err, {
          attempted: `Creating a deploy key for ${repo}`,
          tool: 'website.github_deploy_key_create',
          input: { repo },
        }),
      })
    }
  },

  /** Step 2: a read-only check that GitHub accepts the key; the answer lists the branches. */
  deployKeyCheck: async (event) => {
    const user = await requireAdmin(event.locals.user)
    const pending = pendingKey(await event.request.formData())
    try {
      const checked = await ownerRun<
        { ok: true; branches: string[] } | { ok: false; message: string }
      >(user, 'website.github_deploy_key_check', { repo: pending.repo, keyId: pending.keyId })
      if (!checked.ok) {
        return fail(400, {
          action: 'deploy_key' as const,
          ...pending,
          ...refusalReport(checked.message, {
            attempted: `Checking that GitHub accepts the deploy key for ${pending.repo}`,
            tool: 'website.github_deploy_key_check',
            input: { repo: pending.repo, keyId: pending.keyId },
            nextSteps: [
              'The tool answered ok:false: GitHub did not accept the read-only key (yet). Check that the public key was added under the repo’s Settings → Deploy keys, then check again.',
            ],
          }),
        })
      }
      // Preselect only; the owner picks the branch.
      const branch = checked.branches.includes('main') ? 'main' : (checked.branches[0] ?? '')
      return { action: 'deploy_key' as const, ...pending, branches: checked.branches, branch }
    } catch (err) {
      logAppFailure('website.github_deploy_key_check', err)
      return fail(400, {
        action: 'deploy_key' as const,
        ...pending,
        ...githubErrorReport(err, {
          attempted: `Checking the deploy key for ${pending.repo}`,
          tool: 'website.github_deploy_key_check',
          input: { repo: pending.repo, keyId: pending.keyId },
        }),
      })
    }
  },

  /** Giving up before connecting: the unused key is deleted on the server. */
  deployKeyCancel: async (event) => {
    const user = await requireAdmin(event.locals.user)
    const pending = pendingKey(await event.request.formData())
    try {
      await ownerRun(user, 'website.github_deploy_key_delete', {
        repo: pending.repo,
        keyId: pending.keyId,
      })
      return {
        action: 'deploy_key_cancel' as const,
        ok: true,
        message: `Deleted the unused deploy key for ${pending.repo} on this server. If you already added it on GitHub, you can remove it there too.`,
        link: keysPage(pending.repo),
      }
    } catch (err) {
      logAppFailure('website.github_deploy_key_delete', err)
      return fail(400, {
        action: 'deploy_key' as const,
        ...pending,
        ...githubErrorReport(err, {
          attempted: `Deleting the unused deploy key for ${pending.repo}`,
          tool: 'website.github_deploy_key_delete',
          input: { repo: pending.repo, keyId: pending.keyId },
        }),
      })
    }
  },

  /** Record the repo + branch so it can be deployed (public by link, private via App or key). */
  connect: async (event) => {
    const user = await requireAdmin(event.locals.user)
    const f = await event.request.formData()
    const repo = field(f, 'repo')
    const branch = field(f, 'branch')
    const keyId = field(f, 'keyId')
    try {
      await ownerRun(user, 'website.github_connect_repo', {
        repo,
        branch,
        ...(keyId ? { auth: { kind: 'deploy_key' as const, keyId } } : {}),
      })
      return {
        action: 'connect' as const,
        ok: true,
        repo,
        branch,
        keyId: keyId || null,
        message: `Connected ${repo} (${branch}).`,
      }
    } catch (err) {
      logAppFailure('website.github_connect_repo', err)
      return fail(400, {
        action: 'connect' as const,
        repo,
        ...githubErrorReport(err, {
          attempted: `Connecting ${repo} (${branch})`,
          tool: 'website.github_connect_repo',
          input: { repo, branch, ...(keyId ? { auth: { kind: 'deploy_key', keyId } } : {}) },
        }),
      })
    }
  },

  /** Only offered for repos no service uses; the tool refuses an unknown pair in plain words. */
  disconnect: async (event) => {
    const user = await requireAdmin(event.locals.user)
    const f = await event.request.formData()
    const repo = field(f, 'repo')
    const branch = field(f, 'branch')
    try {
      const removed = await ownerRun<{ removeKeyUrl: string | null }>(
        user,
        'website.github_disconnect_repo',
        { repo, branch },
      )
      return removed.removeKeyUrl
        ? {
            action: 'disconnect' as const,
            ok: true,
            message: `Disconnected ${repo} (${branch}) and deleted its deploy key on this server. You can remove the key on GitHub too.`,
            link: keysPage(repo),
          }
        : { action: 'disconnect' as const, ok: true, message: `Disconnected ${repo} (${branch}).` }
    } catch (err) {
      logAppFailure('website.github_disconnect_repo', err)
      return fail(400, {
        action: 'disconnect' as const,
        repo,
        ...githubErrorReport(err, {
          attempted: `Disconnecting ${repo} (${branch})`,
          tool: 'website.github_disconnect_repo',
          input: { repo, branch },
        }),
      })
    }
  },

  /** The old overview's deploy: validate, start in the background, redirect when it settles fast. */
  deploy: async (event) => {
    const user = await requireAdmin(event.locals.user)
    const f = await event.request.formData()
    const repo = field(f, 'repo')
    const branch = field(f, 'branch')
    const name = field(f, 'name')
    const contract = formContract(f)
    if (contract) {
      const checked = contractFormSchema.safeParse(contract)
      if (!checked.success) {
        return fail(400, {
          action: 'deploy' as const,
          name,
          ...refusalReport(checked.error.issues[0]?.message ?? 'Check the build form.', {
            attempted: `Deploying ${repo} (${branch}) as ${name}`,
            input: { contract },
            cause: checked.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
            nextSteps: [
              'The build form was refused by contractFormSchema (modules/website/apps/contract.ts) before anything ran; the cause lists each field.',
            ],
          }),
        })
      }
    }
    // The domain field takes several domains, comma separated; the first is the main address.
    const hosts = field(f, 'host')
      .split(',')
      .map((h) => h.trim())
      .filter(Boolean)
    const input = {
      name,
      repo,
      branch,
      kind: field(f, 'kind') === 'backend' ? 'backend' : 'web',
      ...(contract ? { contract } : {}),
      ...(hosts.length ? { hosts } : {}),
      ...(field(f, 'autoDeploy') === 'on' ? { autoDeploy: true } : {}),
    }
    // In the background: the page follows the job (stage + log) instead of one long request.
    const job = startOwnerDeploy(user, input)
    await settleBriefly(job, SETTLE_MS)
    if (job.state === 'failed') {
      // An instant refusal (form, repo, name) goes straight back to the form; the page
      // still follows the job, so a recorded attempt shows its log and "Ask AI".
      return fail(400, {
        action: 'deploy' as const,
        name,
        error: job.error ?? '',
        agent: job.agent,
        jobId: job.id,
      })
    }
    if (job.state === 'done') redirect(303, `/m/website/apps/${name}`)
    return { action: 'deploy' as const, name, jobId: job.id }
  },
} satisfies Actions

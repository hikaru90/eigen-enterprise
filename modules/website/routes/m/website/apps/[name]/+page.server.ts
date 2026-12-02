import type { DeployProgress } from '../../../../../apps/deploy-jobs'
import type { DeployStatus, ServiceView } from '../../../../../apps/tools'
import { error, fail, redirect } from '@sveltejs/kit'
import type { ErrorReport } from '$lib/errors/agent-report'
import type { Actions, PageServerLoad } from '$lib/module-kit/types'
import { requireAdmin } from '$lib/server/auth/require-admin'
import { addressesShowing } from '$lib/server/domains/addresses'
import type { EeStatus } from '$lib/server/ee/client'
import { refusalReport } from '$lib/server/errors/report'
import { ownerRun } from '$lib/server/website/owner-run'
import { appErrorReport, logAppFailure, plainAppMessage } from '../../../../../apps/app-errors'
import {
  contractFormSchema,
  type AppContract,
  type Catalog,
} from '../../../../../apps/contract'
import { lastAttempt, startOwnerDeploy } from '../../../../../apps/deploy-runner'
import { contractFields, formContract } from '../form'
import { loadUsage } from './usage'

/**
 * /m/website/apps/[name]: one app — Redeploy (in the background, followed
 * through deploy-progress; it replays the saved build settings), its addresses
 * with their status (shown and linked: domains are edited only in Settings ›
 * Domains, plan/domains-one-claim.md D5), build settings, env variables (names
 * only; values stored sealed by ee), secrets (write-only via
 * substrate.secret_set), deploy history, recent logs.
 */

export type AppDetail = ServiceView & {
  env: string[]
  domains: string[]
  contractSource: 'repo' | 'form'
  contract: AppContract | null
  catalog: Catalog
  /** "Allow this app to send email": a mail-only key sealed into the app as EE_API_KEY. */
  mail: { enabled: boolean }
  history: Array<{ time: string; type: string; message: string }>
}

/** substrate.status: the server state, or the explicit "not managed by ee". */
type SubstrateView = ({ managed: true } & EeStatus) | { managed: false; reason: string }

export const load = (async (event) => {
  const user = await requireAdmin(event.locals.user)
  const name = event.params.name
  let app: AppDetail
  try {
    app = await ownerRun<AppDetail>(user, 'website.app_get', { name })
  } catch (err) {
    logAppFailure('website.app_get', err)
    error(404, {
      message: plainAppMessage(err),
      agent: appErrorReport(err, {
        attempted: `Opening the app ${name}`,
        tool: 'website.app_get',
        input: { name },
      }).agent,
    })
  }
  let logs: string[] = []
  let logsError: ErrorReport | null = null
  try {
    logs = (await ownerRun<{ lines: string[] }>(user, 'website.app_logs', { name })).lines
  } catch (err) {
    logsError = appErrorReport(err, {
      attempted: `Reading the logs of ${name}`,
      tool: 'website.app_logs',
      input: { name },
    })
  }
  // The last attempt (stage, plain cause, log): a failure stays visible with "Ask AI" after a reload.
  let lastDeploy: DeployProgress | null = null
  try {
    lastDeploy = lastAttempt(
      name,
      await ownerRun<DeployStatus>(user, 'website.app_deploy_status', { name }),
    )
  } catch (err) {
    logAppFailure('website.app_deploy_status', err)
  }
  // Secret names for this workload (declared + set), from the substrate read —
  // values are write-only and never come back.
  const substrate = await ownerRun<SubstrateView>(user, 'substrate.status', {})
  const workload = substrate.managed ? substrate.workloads.find((w) => w.name === name) : undefined
  const secretNames = workload
    ? [...new Set([...workload.declaredSecrets, ...workload.secrets])].sort()
    : []
  const { addresses, addressesError } = await addressesShowing(
    user,
    `the app ${name}`,
    (shows) => shows.kind === 'app' && shows.app === name,
  )
  return {
    app,
    addresses,
    addressesError,
    logs,
    logsError,
    ...(await loadUsage(user, name)),
    lastDeploy,
    nodeVersions: app.catalog.runtimes.node,
    contractFields: contractFields(app.contract),
    secretNames,
    managed: substrate.managed,
    // The how-to the app's coding agent reads; pinned from the app repo's AGENTS.md.
    howtoUrl: `${event.url.origin}/docs/send-mail.md`,
  }
}) satisfies PageServerLoad

const field = (f: FormData, name: string) => String(f.get(name) ?? '').trim()

export const actions = {
  deploy: async (event) => {
    const user = await requireAdmin(event.locals.user)
    // The build form, when the owner opened it to edit the contract for this redeploy.
    const contract = formContract(await event.request.formData())
    if (contract) {
      const checked = contractFormSchema.safeParse(contract)
      if (!checked.success) {
        return fail(400, {
          action: 'deploy' as const,
          ...refusalReport(checked.error.issues[0]?.message ?? 'Check the build form.', {
            attempted: `Redeploying ${event.params.name} with an edited build form`,
            input: { contract },
            cause: checked.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
            nextSteps: [
              'The build form was refused by contractFormSchema (modules/website/apps/contract.ts) before anything ran; the cause lists each field.',
            ],
          }),
        })
      }
    }
    // In the background: the page follows the job (stage + live log) from the submit handler.
    const job = startOwnerDeploy(user, {
      name: event.params.name,
      ...(contract ? { contract } : {}),
    })
    return { action: 'deploy' as const, jobId: job.id, name: event.params.name }
  },
  env: async (event) => {
    const user = await requireAdmin(event.locals.user)
    const f = await event.request.formData()
    const key = field(f, 'key')
    try {
      const out = await ownerRun<{ applied: boolean }>(user, 'website.app_env_set', {
        name: event.params.name,
        key,
        value: String(f.get('value') ?? ''),
      })
      return {
        action: 'env' as const,
        ok: true,
        message: out.applied
          ? `Saved ${key}. The app restarted with it.`
          : `Saved ${key}, but the app didn't restart cleanly with it — see the deploy history.`,
      }
    } catch (err) {
      logAppFailure('website.app_env_set', err)
      return fail(400, {
        action: 'env' as const,
        ...appErrorReport(err, {
          attempted: `Saving the variable ${key} for ${event.params.name}`,
          tool: 'website.app_env_set',
          input: { name: event.params.name, key, value: String(f.get('value') ?? '') },
        }),
      })
    }
  },
  envReveal: async (event) => {
    const user = await requireAdmin(event.locals.user)
    const key = field(await event.request.formData(), 'key')
    try {
      const out = await ownerRun<{ value: string }>(user, 'website.app_env_reveal', {
        name: event.params.name,
        key,
      })
      return { action: 'envReveal' as const, ok: true, key, value: out.value }
    } catch (err) {
      logAppFailure('website.app_env_reveal', err)
      return fail(400, {
        action: 'envReveal' as const,
        ...appErrorReport(err, {
          attempted: `Showing the variable ${key} of ${event.params.name}`,
          tool: 'website.app_env_reveal',
          input: { name: event.params.name, key },
        }),
      })
    }
  },
  envDelete: async (event) => {
    const user = await requireAdmin(event.locals.user)
    const key = field(await event.request.formData(), 'key')
    try {
      const out = await ownerRun<{ applied: boolean }>(user, 'website.app_env_delete', {
        name: event.params.name,
        key,
      })
      return {
        action: 'envDelete' as const,
        ok: true,
        message: out.applied
          ? `Deleted ${key}. The app restarted without it.`
          : `Deleted ${key}, but the app didn't restart cleanly without it — see the deploy history.`,
      }
    } catch (err) {
      logAppFailure('website.app_env_delete', err)
      return fail(400, {
        action: 'envDelete' as const,
        ...appErrorReport(err, {
          attempted: `Deleting the variable ${key} of ${event.params.name}`,
          tool: 'website.app_env_delete',
          input: { name: event.params.name, key },
        }),
      })
    }
  },
  secretSet: async (event) => {
    const user = await requireAdmin(event.locals.user)
    const f = await event.request.formData()
    const name = field(f, 'name')
    try {
      await ownerRun(user, 'substrate.secret_set', {
        workload: event.params.name,
        name,
        value: String(f.get('value') ?? ''),
      })
      return {
        action: 'secretSet' as const,
        ok: true,
        message: `Saved ${name} as a secret. The app gets it sealed; the value is never shown again.`,
      }
    } catch (err) {
      logAppFailure('substrate.secret_set', err)
      return fail(400, {
        action: 'secretSet' as const,
        ...appErrorReport(err, {
          attempted: `Saving the secret ${name} for ${event.params.name}`,
          tool: 'substrate.secret_set',
          input: { workload: event.params.name, name, value: String(f.get('value') ?? '') },
        }),
      })
    }
  },
  remove: async (event) => {
    const user = await requireAdmin(event.locals.user)
    try {
      await ownerRun(user, 'website.app_remove', { name: event.params.name })
    } catch (err) {
      logAppFailure('website.app_remove', err)
      return fail(400, {
        action: 'remove' as const,
        ...appErrorReport(err, {
          attempted: `Removing the app ${event.params.name}`,
          tool: 'website.app_remove',
          input: { name: event.params.name },
        }),
      })
    }
    redirect(303, '/m/website')
  },
  mailEnable: async (event) => {
    const user = await requireAdmin(event.locals.user)
    try {
      const out = await ownerRun<{ applied: boolean }>(user, 'website.app_mail_enable', {
        name: event.params.name,
      })
      return {
        action: 'mailEnable' as const,
        ok: true,
        message: out.applied
          ? 'Email is on. The app is being rebuilt with its key; that takes a few minutes. Hand the how-to below to whoever builds the app.'
          : "Email is on, but the app didn't rebuild cleanly with its key — see the deploy history.",
      }
    } catch (err) {
      logAppFailure('website.app_mail_enable', err)
      return fail(400, {
        action: 'mailEnable' as const,
        ...appErrorReport(err, {
          attempted: `Allowing ${event.params.name} to send email`,
          tool: 'website.app_mail_enable',
          input: { name: event.params.name },
        }),
      })
    }
  },
  mailDisable: async (event) => {
    const user = await requireAdmin(event.locals.user)
    try {
      await ownerRun(user, 'website.app_mail_disable', { name: event.params.name })
      return {
        action: 'mailDisable' as const,
        ok: true,
        message: "Email is off. The app's key is revoked; its next send is refused.",
      }
    } catch (err) {
      logAppFailure('website.app_mail_disable', err)
      return fail(400, {
        action: 'mailDisable' as const,
        ...appErrorReport(err, {
          attempted: `Stopping ${event.params.name} from sending email`,
          tool: 'website.app_mail_disable',
          input: { name: event.params.name },
        }),
      })
    }
  },
} satisfies Actions

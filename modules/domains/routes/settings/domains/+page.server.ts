import { error, fail, redirect } from '@sveltejs/kit'
import { pageActions, pageHost, toolErrorCode, type PageErrorReport } from 'eigen-sdk/official'
import type { Actions, ModuleRequestEvent, PageServerLoad } from 'eigen-sdk/official/ui/types'
import { hosting, mailDomains, registrar } from '../../../live'
import {
  decodeShows,
  type DomainsList,
  type HostedAddressUse,
  type HostView,
  type HttpsChange,
  type TargetChange,
} from '../../../published/domains'
import { mailNote } from '../../../rows'

/**
 * Settings › Domains (plan/domains-one-claim.md, "Settings › Domains (the one
 * place)"): the company's domains as `domains.list` shows them — each domain
 * with its hostnames, what each shows, email, DNS, claim and certificate, and
 * the records still to add. Domains are a global setting edited only here;
 * module pages show their address and link to it. Every change is a form
 * action that runs the domains registry tool as the signed-in person (no
 * UI-only actions); the answer is the tool's own sentence. Buy / connect stay
 * as before (plan/managed-domains.md). Owner and admins (`company.manage`).
 * What it needs from the core comes from the SDK page host and page actions
 * (contracts/sdk/official/pages.ts) and the module's context (live.ts).
 */

const REASON = 'Only the owner or an admin manages the company’s domains.'

/** code ↔ person: the tool's plain sentence; human-only refusals and bad input in plain words. */
function plainDomainsMessage(err: unknown): string {
  const failure = hosting().failureOf(err)
  if (failure?.kind === 'target' || failure?.kind === 'server') return (err as Error).message
  const code = toolErrorCode(err)
  if (code !== null) {
    const message = (err as Error).message
    if (code === 'permission_denied') return `Not done: ${message}.`
    if (code === 'invalid_input')
      return 'That is not a valid host name. Enter just the name, like www or shop (no https:// and no /).'
    if (code === 'approval_required') return 'This is waiting for your approval in the chat.'
    if (code === 'not_configured') return message
  }
  return 'Something went wrong while changing the domains. Try again; if it keeps happening, copy the agent instructions and give them to your agent.'
}

function logFailure(tool: string, err: unknown): void {
  const cause = err instanceof Error && err.cause instanceof Error ? ` (${err.cause.message})` : ''
  console.error(
    `[settings/domains] ${tool} failed: ${err instanceof Error ? err.message : String(err)}${cause}`,
  )
}

/**
 * Route guard (the core's requireCapability for `company.manage`): signed out → /login; not the
 * owner or an admin → 403 with the reason.
 */
async function requireManager(locals: ModuleRequestEvent['locals']): Promise<{ user: NonNullable<ModuleRequestEvent['locals']['user']> }> {
  const user = locals.user
  if (!user) throw redirect(302, '/login')
  const member = await pageHost().member(user.id)
  if (!member?.admin) error(403, REASON)
  return { user }
}

/** A domains tool as the signed-in owner's or admin's click (the core's ownerRun). */
async function ownerRun<T>(user: { id: string }, tool: string, input: Record<string, unknown>): Promise<T> {
  return (await pageActions().runAsClick(user.id, tool, input)) as T
}

export const load = (async ({ locals }) => {
  const { user } = await requireManager(locals)
  const canBuy = await registrar().configured()
  let list: DomainsList | null = null
  let listError: PageErrorReport | null = null
  try {
    list = await ownerRun<DomainsList>(user, 'domains.list', {})
  } catch (err) {
    logFailure('domains.list', err)
    listError = pageHost().errorReport(err, {
      attempted: "Listing the company's domains (Settings › Domains)",
      tool: 'domains.list',
      input: {},
      plain: plainDomainsMessage,
    })
  }
  const mode = await (await mailDomains()).mode()
  const mailNotes: Record<string, string> = {}
  for (const d of list?.domains ?? []) {
    if (!d.bought || d.hosts.some((h) => h.email !== null)) continue
    const note = mailNote(d.bought.state, mode)
    if (note) mailNotes[d.name] = note
  }
  return {
    canBuy,
    list,
    listError,
    mailNotes,
    registrant: canBuy ? await registrar().registrantDefaults(user) : null,
  }
}) satisfies PageServerLoad

const field = (f: FormData, name: string) =>
  String(f.get(name) ?? '')
    .trim()
    .toLowerCase()

/** Runs one domains tool for a form action: the tool's answer, or the one error shape. */
async function run<T>(
  user: { id: string },
  action: string,
  tool: string,
  input: Record<string, unknown>,
  attempted: string,
): Promise<{ ok: true; out: T } | { ok: false; failure: ReturnType<typeof fail> }> {
  try {
    return { ok: true, out: await ownerRun<T>(user, tool, input) }
  } catch (err) {
    logFailure(tool, err)
    return {
      ok: false,
      failure: fail(400, {
        action,
        host: typeof input.host === 'string' ? input.host : null,
        ...pageHost().errorReport(err, { attempted, tool, input, plain: plainDomainsMessage }),
      }),
    }
  }
}

function changed(action: string, out: TargetChange | HttpsChange) {
  return {
    action,
    ok: true as const,
    host: out.host,
    message: out.message,
    reconcileError: out.reconcileError,
  }
}

function badTarget(action: string, host: string, value: string) {
  return fail(400, {
    action,
    host,
    ...pageActions().refusalReport('Choose what this address shows.', {
      attempted: `Changing what ${host} shows (Settings › Domains)`,
      input: { host, shows: value },
      nextSteps: [
        'The form sent a "shows" value that is not console, site, nothing or app:<name> (decodeShows, modules/domains/published/domains.ts); fix the picker.',
      ],
    }),
  })
}

export const actions = {
  /** "Shows" picker, after the confirmation that names what the host shows now. */
  setTarget: async ({ locals, request }) => {
    const { user } = await requireManager(locals)
    const f = await request.formData()
    const host = field(f, 'host')
    const value = String(f.get('shows') ?? '')
    const shows = decodeShows(value)
    if (!shows) return badTarget('setTarget', host, value)
    const r = await run<TargetChange>(
      user,
      'setTarget',
      'domains.set_target',
      { host, shows },
      `Changing what ${host} shows (Settings › Domains)`,
    )
    return r.ok ? changed('setTarget', r.out) : r.failure
  },
  /** "Encryption" picker, after its confirmation: HTTPS only, or HTTP as well. */
  setHttpsOnly: async ({ locals, request }) => {
    const { user } = await requireManager(locals)
    const f = await request.formData()
    const host = field(f, 'host')
    const value = field(f, 'httpsOnly')
    const attempted = `Changing the encryption of ${host} (Settings › Domains)`
    if (value !== 'true' && value !== 'false') {
      return fail(400, {
        action: 'setHttpsOnly',
        host,
        ...pageActions().refusalReport('Choose HTTPS only or HTTP allowed.', {
          attempted,
          input: { host, httpsOnly: value },
          nextSteps: ['The form sent an "httpsOnly" value that is not true or false; fix the picker.'],
        }),
      })
    }
    const r = await run<HttpsChange>(
      user,
      'setHttpsOnly',
      'domains.set_https_only',
      { host, httpsOnly: value === 'true' },
      attempted,
    )
    return r.ok ? changed('setHttpsOnly', r.out) : r.failure
  },
  /** "Add a hostname": a name under this domain (empty = the domain itself) and what it shows. */
  addHost: async ({ locals, request }) => {
    const { user } = await requireManager(locals)
    const f = await request.formData()
    const domain = field(f, 'domain')
    const label = field(f, 'label').replace(/\.$/, '')
    const host = label ? `${label}.${domain}` : domain
    const value = String(f.get('shows') ?? '')
    const shows = decodeShows(value)
    if (!shows) return badTarget('addHost', host, value)
    const r = await run<TargetChange>(
      user,
      'addHost',
      'domains.set_target',
      { host, shows },
      `Adding the hostname ${host} (Settings › Domains)`,
    )
    return r.ok ? changed('addHost', r.out) : r.failure
  },
  remove: async ({ locals, request }) => {
    const { user } = await requireManager(locals)
    const host = field(await request.formData(), 'host')
    const r = await run<TargetChange>(
      user,
      'remove',
      'domains.remove',
      { host },
      `Removing ${host} from this server (Settings › Domains)`,
    )
    return r.ok ? changed('remove', r.out) : r.failure
  },
  /** "Check now" for a domain: every hostname under it looked up again, past the cache. */
  recheck: async ({ locals, request }) => {
    const { user } = await requireManager(locals)
    const f = await request.formData()
    const domain = field(f, 'domain')
    const hosts = [...new Set(f.getAll('host').map((h) => String(h).trim().toLowerCase()))]
    const checked: HostView[] = []
    for (const host of hosts) {
      const r = await run<{ host: HostView }>(
        user,
        'recheck',
        'domains.recheck',
        { host },
        `Checking the DNS of ${host} again (Settings › Domains)`,
      )
      if (!r.ok) return r.failure
      checked.push(r.out.host)
    }
    const toFix = checked.flatMap((h) =>
      h.records.filter((x) => x.status === 'missing' || x.status === 'wrong'),
    ).length
    return {
      action: 'recheck',
      ok: true as const,
      host: domain,
      message:
        toFix === 0
          ? `Checked ${domain} again: every record is in place.`
          : `Checked ${domain} again: ${toFix} ${toFix === 1 ? 'record' : 'records'} still to add or fix.`,
      reconcileError: null,
    }
  },
  /** The free address card's "Use it": domains.use_hosted_address (mail domain, then hello@ as the default sender). */
  useHosted: async ({ locals }) => {
    const { user } = await requireManager(locals)
    const r = await run<HostedAddressUse>(
      user,
      'useHosted',
      'domains.use_hosted_address',
      {},
      'Using the free address for email (Settings › Domains)',
    )
    if (!r.ok) return r.failure
    return {
      action: 'useHosted',
      ok: true as const,
      host: r.out.mailDomain,
      message: r.out.message,
      reconcileError: null,
    }
  },
  retryCertificate: async ({ locals, request }) => {
    const { user } = await requireManager(locals)
    const host = field(await request.formData(), 'host')
    const r = await run<{ host: string; reloaded: true }>(
      user,
      'retryCertificate',
      'domains.retry_certificate',
      { host },
      `Retrying the certificate of ${host} (Settings › Domains)`,
    )
    if (!r.ok) return r.failure
    return {
      action: 'retryCertificate',
      ok: true as const,
      host,
      message: `Asked for a new certificate for ${host}. It usually takes under a minute; check again then.`,
      reconcileError: null,
    }
  },
} satisfies Actions

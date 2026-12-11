import type { ModuleData } from './data'
import { bindOfficialHost } from './host'
import type { ModuleLlm } from './llm'
import type { OfficialModuleContext } from './module'
import type { ModulePeople } from './people'
import type { ModulePush } from './push'
import type { ToolContext, ToolPrincipal } from './tools'

/**
 * The official-module test kernel (plan/phase-module-repos.md §3 "module repo gate"): a module's
 * unit tests run against these doubles, never the core. `officialTestContext` builds a context whose
 * every service fails loud unless the test gives it (a test that needs the database says so);
 * `bindTestHost` installs the SDK host, so `toolError` throws a `TestToolError` carrying the code.
 */

/** What `toolError` throws under the test host: the code a real call would answer with. */
export class TestToolError extends Error {
  readonly code: string
  readonly details: Record<string, unknown> | undefined
  constructor(code: string, message: string, details?: Record<string, unknown>) {
    super(message)
    this.name = 'KernelError'
    this.code = code
    this.details = details
  }
}

export function bindTestHost(): void {
  bindOfficialHost({ toolError: (code, message, details) => new TestToolError(code, message, details) })
}

const missing = (what: string) => () => {
  throw new Error(`official test kernel: this test gave no ${what}`)
}

export type OfficialTestContextOptions = {
  moduleId: string
  /** Module ids switched on (default: none). */
  active?: string[] | ((moduleId: string) => boolean | Promise<boolean>)
  registry?: OfficialModuleContext['registry']['execute']
  ports?: Record<string, unknown>
  /** Collects emitted events here (default: an array the context returns). */
  events?: Array<{ type: string; payload: Record<string, unknown> | null }>
  data?: Partial<ModuleData>
  people?: Partial<ModulePeople>
  llm?: Partial<ModuleLlm>
  push?: Partial<ModulePush>
}

/** A context for one module's tests; also binds the test host. */
export function officialTestContext(o: OfficialTestContextOptions): OfficialModuleContext & {
  emitted: Array<{ type: string; payload: Record<string, unknown> | null }>
} {
  bindTestHost()
  const emitted = o.events ?? []
  const isActive = async (id: string) =>
    typeof o.active === 'function' ? o.active(id) : (o.active ?? []).includes(id)
  return {
    moduleId: o.moduleId,
    emitted,
    registry: { execute: o.registry ?? missing('registry') },
    activations: { get: isActive },
    ports: {
      get: async <T,>(name: string): Promise<T> => {
        if (!o.ports || !(name in o.ports)) throw new TestToolError('port_unavailable', `Port ${name} is not available in this test`)
        return o.ports[name] as T
      },
    },
    events: {
      emit: async (type, payload) => {
        emitted.push({ type, payload })
      },
    },
    data: { db: o.data?.db ?? missing('data.db'), companyTables: o.data?.companyTables ?? missing('data.companyTables') },
    people: {
      members: o.people?.members ?? missing('people.members'),
      timeZone: o.people?.timeZone ?? missing('people.timeZone'),
      uiLocale: o.people?.uiLocale ?? missing('people.uiLocale'),
      asPerson: o.people?.asPerson ?? (async (_id, fn) => fn()),
    },
    llm: {
      chat: o.llm?.chat ?? missing('llm.chat'),
      onCompanyProvider: o.llm?.onCompanyProvider ?? (async (fn) => fn()),
      assertOutputScript: o.llm?.assertOutputScript ?? ((text) => text),
    },
    push: { toPerson: o.push?.toPerson ?? missing('push.toPerson') },
  }
}

/** A tool call's context, as a person (member by default). */
export function testToolContext(principal: Partial<ToolPrincipal> & { id: string }): ToolContext {
  return { principal: { kind: 'human', roles: ['member'], ...principal }, requestId: 'test-request' }
}

// ── appended (contacts on the SDK): doubles of the gateway's errors and the brain's principal ──

/** What the gateway throws when the company has no AI provider (recognised by `isLlmNotConfigured`). */
export class TestLlmNotConfiguredError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LlmNotConfiguredError'
  }
}

/** What the gateway throws on a provider's HTTP failure (recognised by `llmHttpStatus`). */
export class TestLlmHttpError extends Error {
  readonly status: number
  constructor(status: number, detail: string) {
    super(`LLM HTTP ${status}: ${detail}`)
    this.name = 'LlmHttpError'
    this.status = status
  }
}

/** The company brain acting for a person (the principal IS the person, via brain, with its agent id). */
export function testBrainPrincipal(person: { id: string; roles: string[] }, agentId: string): ToolPrincipal {
  return { id: person.id, kind: 'human', roles: [...person.roles], via: 'brain', agentId }
}

// An import in the appended part (append-only file); ES imports are hoisted.
import { bindPageHost, type PageHost } from './pages'

/**
 * A page host for a module's route and endpoint specs (pages.ts): `member` and `run` fail loud unless
 * the spec gives them; `errorReport` builds the one error shape the way the core does for a module's
 * own error (the person's sentence from `plain`, else a generic one; the agent half with the code —
 * a refusal's code, else the error's name — the message as the cause, and the spec's next steps).
 */
export function bindTestPageHost(o: Partial<PageHost> = {}): void {
  bindPageHost({
    member: o.member ?? missing('pageHost.member'),
    run: o.run ?? missing('pageHost.run'),
    errorReport:
      o.errorReport ??
      ((err, ctx) => {
        const e = err instanceof Error ? err : new Error(String(err))
        const code = typeof (e as Error & { code?: unknown }).code === 'string' && e.name === 'KernelError' ? (e as Error & { code: string }).code : e.name
        return {
          error: ctx.plain ? ctx.plain(err) : 'Something went wrong.',
          agent: {
            attempted: ctx.attempted,
            ...(ctx.tool ? { tool: ctx.tool } : {}),
            ...(ctx.input !== undefined ? { input: ctx.input } : {}),
            code,
            cause: e.message,
            nextSteps: [...(ctx.nextSteps ?? [])],
          },
        }
      }),
  })
}
/** TEST ONLY: the module hub's test receipt key and origin (a byte copy of contracts/fixtures/module-hub-test-key.ts). */
export * from './u2/module-hub-test-key'

// ── appended (brand on the SDK) ────────────────────────────────────────────────────────────────

/** What the gateway throws when the provider did not answer in time (recognised by `isLlmTimeout`). */
export class TestLlmTimeoutError extends Error {
  readonly timeoutMs: number
  constructor(timeoutMs: number, what = 'LLM request') {
    super(`${what} timed out after ${timeoutMs}ms`)
    this.name = 'LlmTimeoutError'
    this.timeoutMs = timeoutMs
  }
}

// An import in the appended part (append-only file); ES imports are hoisted.
import type { ToolDescriptor as SdkToolDescriptor } from './tools'

/**
 * A registry for a module's tool specs (brand on the SDK): what the core's KernelRegistry checks before
 * and after a handler, in its order and with its refusal codes — the module switched on
 * (`module_inactive`), a role the tool allows (`permission_denied`), the approval gate for the tools
 * `gated` names (`approval_required`; every other call passes, as with an auto-approving policy),
 * the input against its schema (`invalid_input`, details `{ tool, issues }`), and the output contract.
 * No audit, events or VCS: a spec that needs those runs in the core.
 */
/** Which modules are switched on, for a TestToolRegistry (off until set, as the kernel's store). */
export class TestActivations {
  private readonly on = new Set<string>()
  async set(moduleId: string, active: boolean): Promise<void> {
    if (active) this.on.add(moduleId)
    else this.on.delete(moduleId)
  }
  async get(moduleId: string): Promise<boolean> {
    return this.on.has(moduleId)
  }
}

export class TestToolRegistry {
  private readonly tools = new Map<string, SdkToolDescriptor>()
  /** Each successful non-read call's activity sentence, in order (what the kernel's audit event carries). */
  readonly activities: string[] = []
  readonly activations: TestActivations
  constructor(private readonly opts: { gated?: ReadonlySet<string>; activations?: TestActivations } = {}) {
    this.activations = opts.activations ?? new TestActivations()
  }

  register(descriptor: SdkToolDescriptor): void {
    if (this.tools.has(descriptor.name)) throw new Error(`tool ${descriptor.name} is registered twice`)
    this.tools.set(descriptor.name, descriptor)
  }

  async execute(name: string, input: unknown, ctx: ToolContext): Promise<unknown> {
    const d = this.tools.get(name)
    if (!d) throw new TestToolError('unknown_tool', `unknown tool: ${name}`)
    if (!(await this.activations.get(d.module))) throw new TestToolError('module_inactive', `module ${d.module} is not active (tool ${name})`, { module: d.module })
    if (!d.permission.roles.some((r) => ctx.principal.roles.includes(r)))
      throw new TestToolError('permission_denied', `principal ${ctx.principal.id} lacks a role for ${name}`)
    if (d.auditClass !== 'read' && this.opts.gated?.has(name)) throw new TestToolError('approval_required', `tool ${name} requires approval`)
    const parsed = d.inputSchema.safeParse(input)
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))
      throw new TestToolError('invalid_input', `invalid input for tool ${name}: ${issues.map((i) => `${i.path}: ${i.message}`).join('; ')}`, { tool: name, issues })
    }
    let out = await d.handler(ctx, parsed.data)
    if (d.outputSchema) {
      const checked = d.outputSchema.safeParse(out)
      if (!checked.success) throw new TestToolError('invalid_output', `invalid output for tool ${name}: ${checked.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`)
      out = checked.data
    }
    if (d.auditClass !== 'read' && d.activity) this.activities.push(d.activity(parsed.data, out))
    return out
  }
}

// An import in the appended part (append-only file); ES imports are hoisted.
import { bindPageActions, type PageActions } from './pages'

/**
 * Page actions for a module's route specs (pages.ts `pageActions`, `pageRefusal`): `runAsClick` fails
 * loud unless given; `refusalReport` builds the one error shape as the core does for a refusal (the
 * sentence, the agent half with what was attempted, the cause and the spec's next steps).
 */
export function bindTestPageActions(o: Partial<PageActions> = {}): void {
  bindPageActions({
    runAsClick: o.runAsClick ?? missing('pageActions.runAsClick'),
    refusalReport:
      o.refusalReport ??
      ((error, ctx) => ({
        error,
        agent: {
          attempted: ctx.attempted,
          ...(ctx.tool ? { tool: ctx.tool } : {}),
          ...(ctx.input !== undefined ? { input: ctx.input } : {}),
          ...(ctx.cause ? { cause: ctx.cause } : {}),
          nextSteps: [...(ctx.nextSteps ?? [])],
        },
      })),
  })
}

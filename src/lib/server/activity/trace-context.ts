import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'

/**
 * One trace = one unit of work whose model calls belong together (a chat turn, a capture):
 * the gateway tags each cost-log row with the trace's group id (log-call.ts), and adds the
 * tokens each chat completion reported to the trace's running count (in process only — the
 * cost log has no token column), so the caller can say what the work cost.
 *
 * A reply's cost is everything its trace caused (owner, 2026-12-14): the model's own turns,
 * every tool it ran (each row names the tool, `runWithTool`) and the background work it set
 * off, which carries the trace explicitly (job payload, thought / brain_item cause) and runs
 * under it again (`runWithTrace(cause)`); `trackTraceWork` marks in-process work still open.
 */
type TraceStore = { groupId: string; counter: { tokens: number }; tool?: string }

export const traceStorage = new AsyncLocalStorage<TraceStore>()

export function runWithTrace<T>(groupId: string, fn: () => Promise<T>): Promise<T> {
  return traceStorage.run({ groupId, counter: { tokens: 0 } }, fn)
}

export function getCurrentTraceGroupId(): string | undefined {
  return traceStorage.getStore()?.groupId
}

/**
 * Run a tool's body so its model calls name the tool. Only the outermost tool counts — the one
 * the agent (or person) called; tools it calls in turn are part of it. Outside a trace there is
 * nothing to attribute to, so the body just runs.
 */
export function runWithTool<T>(tool: string, fn: () => Promise<T>): Promise<T> {
  const store = traceStorage.getStore()
  if (!store || store.tool !== undefined) return fn()
  return traceStorage.run({ ...store, tool }, fn)
}

/** The outermost tool running in this trace, if any. */
export function getCurrentTool(): string | undefined {
  return traceStorage.getStore()?.tool
}

/** Add a model call's reported tokens to the current trace (no trace: nothing to count into). */
export function addTraceTokens(tokens: number): void {
  if (!Number.isInteger(tokens) || tokens < 0) {
    throw new Error(`A model call's token count must be a non-negative integer, got ${tokens}`)
  }
  const store = traceStorage.getStore()
  if (store) store.counter.tokens += tokens
}

/** The tokens counted into the current trace so far; outside a trace there is none to read. */
export function currentTraceTokens(): number {
  const store = traceStorage.getStore()
  if (!store) throw new Error('currentTraceTokens() was called outside runWithTrace')
  return store.counter.tokens
}

/**
 * A trace captured to be re-entered later from code that does not run in its async context (the
 * durable scheduler drives every conversation from one process-wide loop, so whatever trace
 * happened to start it is ambient there — never the right one to trust). The token counter is the
 * trace's own object, so tokens counted after re-entry add to the same running count. The
 * outermost tool goes with it: work a tool started elsewhere (a module's call back, another
 * agent's turn it dispatched) still names that tool.
 */
export type CapturedTrace = {
  readonly groupId: string
  readonly counter: { tokens: number }
  readonly tool?: string
}

/** The current trace (and its outermost tool), to re-enter with `runInTrace`; outside a trace there is none. */
export function captureTrace(): CapturedTrace | undefined {
  const store = traceStorage.getStore()
  if (!store) return undefined
  return store.tool === undefined
    ? { groupId: store.groupId, counter: store.counter }
    : { groupId: store.groupId, counter: store.counter, tool: store.tool }
}

/** A new trace of its own: work no reply caused (a resumed turn, a background run, a manual compaction). */
export function freshTrace(): CapturedTrace {
  return { groupId: randomUUID(), counter: { tokens: 0 } }
}

/**
 * Run `fn` inside a captured trace, replacing whatever trace (and tool) is ambient. Only the
 * captured tool is carried in; without one, the registry tool that runs inside names itself
 * (`runWithTool`) and the agent's own model call names none.
 */
export function runInTrace<T>(trace: CapturedTrace, fn: () => Promise<T>): Promise<T> {
  const store: TraceStore = { groupId: trace.groupId, counter: trace.counter }
  if (trace.tool !== undefined) store.tool = trace.tool
  return traceStorage.run(store, fn)
}

/** In-process work still running for a trace (title, enrichment, capture judge …): trace id → open count. */
const openWork = new Map<string, number>()

/**
 * Run background work a trace caused, under that trace, and count it as open until it settles —
 * so the reply's cost says "so far" instead of a final number while it runs. The work's own
 * errors stay its own (the returned promise rejects as `fn` does).
 */
export function trackTraceWork<T>(groupId: string, fn: () => Promise<T>): Promise<T> {
  openWork.set(groupId, (openWork.get(groupId) ?? 0) + 1)
  return runWithTrace(groupId, fn).finally(() => {
    const left = (openWork.get(groupId) ?? 1) - 1
    if (left > 0) openWork.set(groupId, left)
    else openWork.delete(groupId)
  })
}

/** How much in-process work the trace still has running. */
export function openTraceWork(groupId: string): number {
  return openWork.get(groupId) ?? 0
}

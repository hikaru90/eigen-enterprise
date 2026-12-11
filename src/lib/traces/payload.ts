import type { z } from 'zod'
import { MAX_SPANS_PER_BATCH } from '../../../contracts/sdk/official/published/trace-hub/wire'
import { traceWire } from '../../../contracts/sdk/official/trace-wire'
import { ERROR_CODES, LOG_CONTEXTS, RUN_KINDS } from './enums'

/**
 * The Tier A wire (plan/traces-phone-home.md §2) with the core's vocabulary: trace-hub's published
 * strict schemas (contracts/sdk/official/trace-wire.ts), built with the core's closed sets — the
 * allowlist on both ends. The box's exporter that turns trace rows into spans is the traces
 * module's own (modules/traces/spans.ts, on the SDK); the core keeps only this re-export, for the
 * mock hub (scripts/mock-hub-core.ts) and the e2e journey's key check (payload.spec.ts).
 */
const wire = traceWire({ runKinds: RUN_KINDS, errorCodes: ERROR_CODES, logContexts: LOG_CONTEXTS })

export const hubSpanV1 = wire.span
export type HubSpanV1 = z.infer<typeof hubSpanV1>
export const HUB_SPAN_KEYS = Object.keys(hubSpanV1.shape) as (keyof HubSpanV1)[]

/** One send: at most this many spans (the hub refuses more). */
export { MAX_SPANS_PER_BATCH }

export const hubTraceBatchV1 = wire.batch
export type HubTraceBatchV1 = z.infer<typeof hubTraceBatchV1>

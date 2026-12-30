/**
 * Typed LLM gateway HTTP failure. Carries the numeric status so callers (ingest retry
 * budget, temporal degradation) classify fatal vs transient WITHOUT message string
 * matching. The message keeps the legacy `LLM HTTP <status>: …` format for log continuity.
 */
export class LlmHttpError extends Error {
  readonly status: number

  constructor(status: number, detail: string) {
    super(`LLM HTTP ${status}: ${detail}`)
    this.name = 'LlmHttpError'
    this.status = status
  }
}

/** Opper's `error.code` when its content check refuses a request, and the stop reason a durable conversation stores. */
export const CONTENT_BLOCKED = 'content_blocked'

/**
 * The provider's own content check refused the request (Opper: 400 with `error.code` content_blocked).
 * Known passwords and keys never get that far (secret-shield.ts); what is refused holds something our
 * formats do not know, or trips another check of the provider's. Sending it again changes nothing.
 */
export class LlmContentBlockedError extends LlmHttpError {
  constructor(status: number, detail: string) {
    super(status, detail)
    this.name = 'LlmContentBlockedError'
  }
}

/** What a person reads when the provider's check refused what they sent. */
export const LLM_CONTENT_BLOCKED_MESSAGE =
  'The AI provider’s safety check refused this. If there is a password or key in it, edit your message and write it as “password: …”: then it is kept sealed on your server and the AI only gets a placeholder. You can also save it first in Settings → Passwords and keys.'

/** A failed gateway response as its typed error, by the body's own `error.code`. `body`: parsed, or the raw text. */
export function gatewayHttpError(status: number, detail: string, body: unknown): LlmHttpError {
  let json = body
  if (typeof body === 'string') {
    try {
      json = JSON.parse(body)
    } catch {
      json = null // not JSON: no code to read
    }
  }
  const code = (json as { error?: { code?: unknown } } | null)?.error?.code
  return code === CONTENT_BLOCKED ? new LlmContentBlockedError(status, detail) : new LlmHttpError(status, detail)
}

export function isLlmHttpError(e: unknown): e is LlmHttpError {
  return e instanceof LlmHttpError
}

/**
 * The upstream provider stopped a reply with finish_reason "length" before the
 * max_tokens we asked for: its own limit (e.g. a small context window on one of
 * the providers a router picked), not our budget. The reply is incomplete, so the
 * gateway client retries it like a failed call instead of handing half an answer on.
 */
export class LlmCutShortError extends Error {
  constructor(completionTokens: number, maxTokens: number) {
    super(
      `LLM provider cut the reply short at ${completionTokens} of ${maxTokens} tokens (finish_reason length below max_tokens)`,
    )
    this.name = 'LlmCutShortError'
  }
}

export function isLlmCutShortError(e: unknown): boolean {
  return inCauseChain(e, LlmCutShortError)
}

/** What a person reads when the provider cut every attempt of a reply short (wish 377f4843). */
export const LLM_CUT_SHORT_MESSAGE =
  'The AI provider stopped my answer partway, on every try, so I have no complete answer. Send the message again in a minute; if it keeps happening, ask for a shorter answer — the team has the details.'

/**
 * Missing/incomplete LLM gateway configuration (no base URL, no API key, no routing
 * rule/model). Thrown typed so user-facing surfaces (chat error terminal payload,
 * onboarding) can offer the provider-setup flow WITHOUT message string matching.
 * The messages stay operator-actionable (name the env var or settings surface).
 */
export class LlmNotConfiguredError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LlmNotConfiguredError'
  }
}

/** Walks the error's cause chain (bounded) looking for an instance of `type`. */
function inCauseChain(e: unknown, type: abstract new (...args: never[]) => Error): boolean {
  let current: unknown = e
  let guard = 0
  while (current && guard < 8) {
    guard += 1
    if (current instanceof type) return true
    if (typeof current === 'object' && 'cause' in current) {
      current = (current as { cause?: unknown }).cause
      continue
    }
    break
  }
  return false
}

/** Walks the error's cause chain (bounded) looking for LlmNotConfiguredError. */
export function isLlmNotConfiguredError(e: unknown): boolean {
  return inCauseChain(e, LlmNotConfiguredError)
}

/** Walks the error's cause chain (bounded) looking for LlmContentBlockedError. */
export function isLlmContentBlockedError(e: unknown): boolean {
  return inCauseChain(e, LlmContentBlockedError)
}

/** What a member over the company's daily AI cap reads (chat and every other surface). */
export const LLM_DAILY_CAP_MESSAGE =
  "You've used today's AI allowance for this company. It resets at midnight UTC."

/** What everyone reads once the company's monthly eigenInference limit is reached. */
export function companyMonthlyLimitMessage(limitEur: number): string {
  return `The company has reached its AI limit of €${limitEur.toFixed(2)} for this month. AI is paused until the 1st (UTC); an owner or admin can raise the limit in Settings → AI.`
}

/** What a login-free demo visitor reads once their network's daily AI calls are spent. */
export function demoGuestAiLimitMessage(limit: number): string {
  if (limit <= 0) {
    return "In the demo company, you won't have access to AI-assisted answers. Please try eigenEnterprise to get the full experience."
  }
  return `You've used your ${limit} demo AI ${limit === 1 ? 'call' : 'calls'} for today. Sign up or self-host eigenEnterprise to keep going.`
}

/**
 * The person's model calls today reached the company's per-person daily AI cap
 * (plan/phase-demo-company.md D2), the company its monthly eigenInference limit
 * (company-monthly-limit.ts), or the demo visitor their per-IP AI call limit:
 * the gateway refuses before any provider call. Typed so chat and features show
 * the plain message without message matching.
 */
export class LlmDailyCapError extends Error {
  readonly capUsd: number
  readonly spentUsd: number

  constructor(input: { capUsd: number; spentUsd: number; message?: string }) {
    super(input.message ?? LLM_DAILY_CAP_MESSAGE)
    this.name = 'LlmDailyCapError'
    this.capUsd = input.capUsd
    this.spentUsd = input.spentUsd
  }
}

/** What everyone reads on a company without AI credit. */
export const AI_CREDIT_EMPTY_MESSAGE =
  'AI is off for this company: it has no AI credit, so nothing can be spent. The owner can buy credit in Settings → AI.'

/**
 * A hosted company pays for eigenInference before it uses it (owner, 2026-12-08). No credit bought yet, or
 * all of it used. A LlmDailyCapError, so every surface that understands a reached limit stops the same way.
 */
export class AiCreditEmptyError extends LlmDailyCapError {
  constructor() {
    super({ capUsd: 0, spentUsd: 0, message: AI_CREDIT_EMPTY_MESSAGE })
    this.name = 'AiCreditEmptyError'
  }
}

export function isAiCreditEmptyError(e: unknown): boolean {
  return inCauseChain(e, AiCreditEmptyError)
}

/** What everyone reads on a hosted company billed by contract whose AI budget nobody has set yet. */
export const AI_BUDGET_NOT_SET_MESSAGE =
  'AI is off for this company: nobody has set a monthly AI budget yet, so it cannot cost anything. An owner or admin can set one in Settings → AI.'

/**
 * A hosted company billed by contract pays for eigenInference by use, so nothing may be spent before an
 * owner or admin said how much (owner, 2026-12-08: "a user has to explicitly state they want to spend money").
 * A LlmDailyCapError, so every surface that understands a reached limit stops the same way.
 */
export class AiBudgetNotSetError extends LlmDailyCapError {
  constructor() {
    super({ capUsd: 0, spentUsd: 0, message: AI_BUDGET_NOT_SET_MESSAGE })
    this.name = 'AiBudgetNotSetError'
  }
}

export function isAiBudgetNotSetError(e: unknown): boolean {
  return inCauseChain(e, AiBudgetNotSetError)
}

/** Walks the error's cause chain (bounded) looking for LlmDailyCapError. */
export function isLlmDailyCapError(e: unknown): boolean {
  return inCauseChain(e, LlmDailyCapError)
}

/** Returns the first LlmDailyCapError's human message in the cause chain, or null. */
export function dailyCapErrorMessage(e: unknown): string | null {
  let current: unknown = e
  let guard = 0
  while (current && guard < 8) {
    guard += 1
    if (current instanceof LlmDailyCapError) return current.message
    if (typeof current === 'object' && 'cause' in current) {
      current = (current as { cause?: unknown }).cause
      continue
    }
    break
  }
  return null
}

/**
 * The provider did not answer within the time a request was given (wish 9c014cdd). Typed so
 * surfaces say so in a sentence and callers never retry by matching the message.
 */
export class LlmTimeoutError extends Error {
  readonly timeoutMs: number

  constructor(timeoutMs: number, what = 'LLM request') {
    super(`${what} timed out after ${timeoutMs}ms`)
    this.name = 'LlmTimeoutError'
    this.timeoutMs = timeoutMs
  }
}

/** Walks the error's cause chain (bounded) looking for LlmTimeoutError. */
export function isLlmTimeoutError(e: unknown): boolean {
  return inCauseChain(e, LlmTimeoutError)
}

/**
 * Whether a failed gateway attempt may succeed when sent again unchanged (owner, 2026-12-10:
 * limit retries, no blind repeats). By status code, never by message text: a timeout, a dropped
 * connection, 408/409/425/429 and 5xx are transient; any other 4xx (bad request, auth, payment,
 * unknown model, prompt too long) fails the same way every time, so it is not sent again. A reply
 * the provider cut short below our budget is a provider glitch and is retried.
 */
export function isTransientLlmFailure(err: unknown): boolean {
  if (err instanceof LlmHttpError) {
    return err.status === 408 || err.status === 409 || err.status === 425 || err.status === 429 || err.status >= 500
  }
  if (err instanceof LlmNotConfiguredError) return false
  return true
}

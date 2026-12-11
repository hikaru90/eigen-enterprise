import type { ErrorReport } from '$lib/errors/agent-report'
import { errorReport } from '$lib/server/errors/report'
import { emptyReplyNextSteps, emptyReplySentence, type EmptyReplyError } from '../../../../contracts/sdk/official/llm'

/**
 * Why a model turn ended without text (wish c37fcfe6): the causes, the error and the sentences moved
 * into the SDK (contracts/sdk/official/llm.ts) so official modules read the same rule; re-exported
 * here (one source). The report builder stays the core's.
 */
export {
  EMPTY_REPLY_CAUSES,
  emptyReplyCause,
  EmptyReplyError,
  emptyReplyNextSteps,
  emptyReplySentence,
  findEmptyReplyError,
  type EmptyReplyCause,
  type FinalMessageStop,
} from '../../../../contracts/sdk/official/llm'

/** The agent report (src/lib/server/errors/report.ts) for an empty reply. */
export function emptyReplyReport(err: EmptyReplyError, attempted: string): ErrorReport {
  return errorReport(err, { attempted, plain: () => emptyReplySentence(err.emptyCause), nextSteps: emptyReplyNextSteps(err.emptyCause) })
}

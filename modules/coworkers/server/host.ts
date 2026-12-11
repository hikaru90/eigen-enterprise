import { agentRuntimeOf, type ModuleAgentRuntimeService } from 'eigen-sdk/official'
import { coworkersContext } from '../context'

/**
 * The core's agent-runtime service of this module's context (contracts/sdk/official/agent-runtime.ts):
 * the identity store, avatars, the model pool, weekly schedules, tasks, the company context. Read when
 * called; unbound = loud failure (specs bind a test context with a double).
 */
export function coworkersHost(): ModuleAgentRuntimeService {
  return agentRuntimeOf(coworkersContext())
}

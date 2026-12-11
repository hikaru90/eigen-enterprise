import type { AccountableHuman, CoworkerDeps, CoworkerView } from './service'
import { coworkersHost } from './host'
import * as service from './service'

/**
 * The live co-workers wiring (plan/phase-ai-coworkers.md). The functions C3 (the
 * co-worker turn), C4 (memory) and C5 (UI) consume:
 *
 * - listEnabledCoworkers(): the co-workers that work right now (runtime registration).
 * - accountableHumanFor(id) / accountableHumansFor(id): the person(s) a co-worker answers to (approvals, "Needs you").
 * - getCoworker(id) / listCoworkers(): role cards (title, accountabilities, lens, model, cap).
 * - orgChart(): everyone's seat, people and co-workers.
 * - coworkerAgentId(id) + coworkerPrincipal (kernel/principals.ts): who a co-worker's calls run as.
 */
export * from './service'
export { COWORKER_TEMPLATES, COWORKER_TEMPLATE_IDS, coworkerTemplate, type CoworkerTemplate, type CoworkerTemplateId } from './templates'

/** The core's identity store (user rows, profiles, the org chart), through the host (agent-runtime.ts). */
const store = () => coworkersHost().identity

export function coworkerDeps(): CoworkerDeps {
  return {
    store: store(),
    avatarExists: (sha256) => coworkersHost().avatars.exists(sha256),
  }
}

export function listEnabledCoworkers(): Promise<CoworkerView[]> {
  return service.listEnabledCoworkers(store())
}

export function listCoworkers(): Promise<CoworkerView[]> {
  return service.listCoworkers(store())
}

export function getCoworker(userId: string): Promise<CoworkerView> {
  return service.getCoworker(store(), userId)
}

export function accountableHumanFor(coworkerUserId: string): Promise<AccountableHuman> {
  return service.accountableHumanFor(store(), coworkerUserId)
}

export function accountableHumansFor(coworkerUserId: string): Promise<AccountableHuman[]> {
  return service.accountableHumansFor(store(), coworkerUserId)
}

export function orgChart(): ReturnType<typeof service.orgChart> {
  return service.orgChart(store())
}

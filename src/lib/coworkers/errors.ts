/**
 * A co-workers service refusal (plan/phase-ai-coworkers.md): its rules (who may change what, no
 * reporting cycles, pool models only). Core-owned, so the co-workers module (an official module) and
 * the core's org pages see one class (`instanceof` holds across the module bundle).
 */
export class CoworkerError extends Error {
  constructor(
    readonly code:
      | 'forbidden'
      | 'not_found'
      | 'invalid_input'
      | 'invalid_model'
      | 'org_cycle'
      | 'removed'
      | 'no_owner'
      | 'not_member',
    message: string,
  ) {
    super(message)
    this.name = 'CoworkerError'
  }
}

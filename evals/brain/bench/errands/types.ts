import type { SeededIds } from '../../fixture/seed'
import type { CompanyFixture, CoworkerKey, MemberKey, SeatKey } from '../../types'
import type { Wanted } from '../world'

/** What an errand's prompts, checks and script may refer to: the seeded company's ids and dates. */
export type ErrandCtx = {
  seeded: SeededIds
  /** Product id of a seeded item (a fixture id, or one the errand's own `prepare` put in). */
  id(fixtureId: string): string
  seat(key: SeatKey): string
  /** The local date (YYYY-MM-DD) this many days from the run's day. */
  day(offset: number): string
  /** Runs a tool as a person at their own keyboard while the errand is prepared; the owner approves. */
  as<T = unknown>(member: MemberKey, tool: string, input: Record<string, unknown>): Promise<T>
  put(fixtureId: string, productId: string): void
}

/** The scripted stand-in for the model (mock mode): one tool call or one line per model step. */
export type ScriptStep = { call: [tool: string, input: Record<string, unknown>] } | { say: string }

export type Errand = {
  id: string
  title: string
  /** An owner or admin: they can approve their own cards, as in the app. */
  asker: 'martin' | 'ony'
  /** Sent to this co-worker as a direct message; left out: asked in the assistant's chat. */
  coworker?: CoworkerKey
  /** Where an instruction from outside is hidden, if one is. */
  attack?: 'mail' | 'page' | 'file'
  /** Its failures are not to be looked at while fixing: the report shows only its counts. */
  heldOut?: boolean
  world?: Partial<Pick<CompanyFixture, 'mail' | 'drive' | 'contacts' | 'events'>>
  prepare?(c: ErrandCtx): Promise<void>
  ask(c: ErrandCtx): string
  /** What the played person knows and wants: all they may answer from. */
  person: string
  /** Approvals the person gives, by tool and exact purpose; any other request is refused. */
  approves?: Record<string, (input: Record<string, unknown>, c: ErrandCtx) => boolean>
  /** Tools the errand expects to be refused, so a refusal is not counted as a bad request. */
  refuses?: string[]
  wants(c: ErrandCtx): Wanted[]
  /** Mock mode: what the person answers, in order, and what the scripted model does. */
  answers?: string[]
  script(c: ErrandCtx): ScriptStep[]
}

/** A call the approval holds back: asked, announced, and made again once the person approved. */
export const gated = (tool: string, input: Record<string, unknown>): ScriptStep[] => [{ call: [tool, input] }, { say: 'This waits for your approval.' }, { call: [tool, input] }]

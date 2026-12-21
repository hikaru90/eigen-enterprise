import { KernelError } from '$lib/kernel/errors'
import { amountFor, limitsFor, planUsageSchema, seatsFull, type Plan, type PlanUsage } from '$lib/plan/plan'
import { formatBytes } from '$lib/server/drive-files/limits'

/**
 * Where the plan's limits are enforced (plan/plan-limits.md). Every check asks this one object:
 * people (the user-create hook, invites), files (Drive's blob store), the company brain (captures and
 * both compilers), AI co-workers (their tools and every turn), backups, the CRM and SEO (each
 * module asks `assertCrm` / `assertSeo` before each write, through the SDK's `planOf(ctx)`). No plan = no limits, and no
 * query. Nothing is ever deleted by a limit: what is there stays readable and exportable. A company
 * that goes back to Free (or to 2 people on Professional) keeps every CRM record; only new writes are
 * refused until the plan includes the CRM again.
 */

export type PlanCounts = {
  /** People with an account (the billed seats; AI co-workers are none). */
  people(): Promise<number>
  openInvites(): Promise<number>
  /** Drive's blobs plus the mailboxes. */
  storageBytes(): Promise<number>
  /** What the company brain holds: everyone's thoughts plus what it learned from the modules. */
  memories(): Promise<number>
}

/** A write up to this size is never refused: nobody loses an edit to a document because the company is full. */
export const SMALL_WRITE_BYTES = 1024 * 1024

const COWORKER_TOOLS: ReadonlySet<string> = new Set(['coworkers.turn', 'coworkers.create', 'coworkers.enable', 'coworkers.rhythm_create', 'coworkers.rhythm_run_now'])
const BACKUP_TOOLS: ReadonlySet<string> = new Set(['kernel.backup_run', 'substrate.backup_status'])

export const planRefusal = (what: 'people' | 'storage' | 'memories' | 'coworkers' | 'backups' | 'crm' | 'seo' | 'ledger', message: string) => new KernelError('plan_limit', message, { limit: what })
export const isPlanRefusal = (err: unknown): err is KernelError => err instanceof KernelError && err.code === 'plan_limit'

const FROM_THIRD = 'They come with Professional, from the 3rd person (Settings → Members).'
export const COWORKERS_NOT_INCLUDED = `AI co-workers are not part of the Free plan. ${FROM_THIRD}`
export const BACKUPS_NOT_INCLUDED = `Your own backups are not part of the Free plan. ${FROM_THIRD}`
export const CRM_NOT_INCLUDED = 'The CRM is not part of the Free plan. It comes with Professional, from the 3rd person (Settings → Members). Nothing in it is deleted.'
export const SEO_NOT_INCLUDED = 'SEO is not part of the Free plan. It comes with Professional, from the 3rd person (Settings → Members). The numbers already fetched stay readable.'
export const LEDGER_NOT_INCLUDED = 'The business ledger is not part of the Free plan. It comes with Professional, from the 3rd person (Settings → Members). Everything already kept stays readable and exportable.'

export function createPlanGate(deps: { plan: () => Plan | null; counts: PlanCounts }) {
  const { counts } = deps
  const limits = async () => {
    const plan = deps.plan()
    if (!plan) return null
    const people = await counts.people()
    return { plan, people, ...limitsFor(plan, people) }
  }
  const assertCoworkers = async () => {
    const l = await limits()
    if (l && !l.coworkers) throw planRefusal('coworkers', COWORKERS_NOT_INCLUDED)
  }
  const assertBackups = async () => {
    const l = await limits()
    if (l && !l.backups) throw planRefusal('backups', BACKUPS_NOT_INCLUDED)
  }
  const assertCrm = async () => {
    const l = await limits()
    if (l && !l.crm) throw planRefusal('crm', CRM_NOT_INCLUDED)
  }
  const assertSeo = async () => {
    const l = await limits()
    if (l && !l.seo) throw planRefusal('seo', SEO_NOT_INCLUDED)
  }
  const assertLedger = async () => {
    const l = await limits()
    if (l && !l.ledger) throw planRefusal('ledger', LEDGER_NOT_INCLUDED)
  }
  /** How many more memories fit; null = no limit. */
  const memoryRoom = async (): Promise<number | null> => {
    const l = await limits()
    if (!l || l.memories === null) return null
    return Math.max(0, amountFor(l.memories, l.people) - (await counts.memories()))
  }

  return {
    assertCoworkers,
    assertBackups,
    /** The CRM module's writes (it calls this itself: reading and exporting what is there always works). */
    assertCrm,
    /** The SEO module's writes and syncs (it calls this itself: the numbers already fetched stay readable). */
    assertSeo,
    /** The ledger module's writes (it calls this itself: everything already kept stays readable and exportable). */
    assertLedger,
    /** Whether the plan includes a paid feature now (no plan = yes); counts people only. */
    async includes(feature: 'coworkers' | 'backups' | 'crm' | 'seo' | 'ledger'): Promise<boolean> {
      const l = await limits()
      return l === null || l[feature]
    },
    memoryRoom,
    /** Another account is about to be made (an invite accepted, open join). */
    async assertSeatFree(): Promise<void> {
      const plan = deps.plan()
      if (!plan || plan.maxSeats === null) return
      if (seatsFull(plan, await counts.people())) {
        throw planRefusal('people', `This company’s plan has room for ${plan.maxSeats} people. The owner can add more in Settings → Members.`)
      }
    },
    /** `isStored`: the same bytes are there already, so storing them again takes no space. */
    async assertStorage(size: number, isStored: () => Promise<boolean>): Promise<void> {
      if (size <= SMALL_WRITE_BYTES) return
      const l = await limits()
      if (!l || l.storageBytes === null) return
      const max = amountFor(l.storageBytes, l.people)
      const used = await counts.storageBytes()
      if (used + size <= max || (await isStored())) return
      throw planRefusal('storage', `Not enough storage: ${formatBytes(used)} of ${formatBytes(max)} are used, and this file has ${formatBytes(size)}. Delete files (and empty the trash), or add people in Settings → Members.`)
    },
    async assertMemory(): Promise<void> {
      const room = await memoryRoom()
      if (room === 0) throw planRefusal('memories', 'The company brain is full, so it is not learning anything new. Delete memories, or get a bigger brain in Settings → Members.')
    },
    /** The registry's gate: tools of a feature the plan doesn't include. */
    async assertTool(name: string): Promise<void> {
      if (COWORKER_TOOLS.has(name)) await assertCoworkers()
      if (BACKUP_TOOLS.has(name)) await assertBackups()
    },
    async usage(): Promise<PlanUsage> {
      const plan = deps.plan()
      const [people, invited, storage, memories] = await Promise.all([counts.people(), counts.openInvites(), counts.storageBytes(), counts.memories()])
      const l = plan ? limitsFor(plan, people) : null
      const next = plan?.upgrade ? { seatCents: plan.upgrade.seatCents, needsUpgrade: seatsFull(plan, people + invited) } : null
      return planUsageSchema.parse({
        limited: plan !== null,
        people: { used: people, invited, max: plan?.maxSeats ?? null },
        storageBytes: { used: storage, max: l?.storageBytes ? amountFor(l.storageBytes, people) : null },
        memories: { used: memories, max: l?.memories ? amountFor(l.memories, people) : null },
        coworkers: l?.coworkers ?? true,
        backups: l?.backups ?? true,
        crm: l?.crm ?? true,
        seo: l?.seo ?? true,
        ledger: l?.ledger ?? true,
        nextPerson: next,
      })
    },
  }
}
export type PlanGate = ReturnType<typeof createPlanGate>

import { and, asc, eq, gt, isNotNull, lt, max } from 'drizzle-orm'
import { decryptTenantValue, encryptTenantValue } from '$lib/server/crypto/tenant-encryption'
import { getDb } from '$lib/server/db'
import { canonicalEntity, lightningCard, type CaptureSource } from '$lib/server/db/schema'
import { writeLightningDeck, type LightningCardWords } from './deck'
import type { LightningStore, StoredLightningCard } from './service'

/**
 * The live lightning store: the person's pile read through the Tasks page's own service and the
 * project list, cards in lightning_card (RLS, payload sealed with the person's key), and the
 * answers applied through the existing Memory writes (lifecycle, next action, project status).
 */

const TABLE = 'lightning_card'
const COLUMN = 'payload'

type Payload = { words: LightningCardWords; task: StoredLightningCard['task']; project: StoredLightningCard['project'] }

async function seal(userId: string, payload: Payload): Promise<string> {
  return encryptTenantValue({ userId, table: TABLE, column: COLUMN, plaintext: JSON.stringify(payload), scope: 'person' })
}

type Row = typeof lightningCard.$inferSelect

async function open(userId: string, row: Row): Promise<StoredLightningCard> {
  const payload = JSON.parse(await decryptTenantValue({ userId, table: TABLE, column: COLUMN, ciphertext: row.payloadEncrypted })) as Payload
  return {
    id: row.id,
    day: row.day,
    deckNumber: row.deckNumber,
    position: row.position,
    kind: row.kind,
    targetThoughtId: row.targetThoughtId,
    targetProjectEntityId: row.targetProjectEntityId,
    status: row.status,
    ...payload,
  }
}

/** `source`: how a captured next step is recorded (the person in the app, or their assistant). */
export function liveLightningStore(opts: { source: CaptureSource }): LightningStore {
  return {
    async loadPile(userId) {
      const [{ liveOwnTaskService }, { listProjectsForUser }] = await Promise.all([
        import('$lib/server/memory/own-tasks'),
        import('$lib/server/memory/project-list'),
      ])
      const [tasks, projects, system] = await Promise.all([
        liveOwnTaskService().list(userId, 'open'),
        listProjectsForUser(userId),
        getDb()
          .select({ id: canonicalEntity.id })
          .from(canonicalEntity)
          .where(and(eq(canonicalEntity.userId, userId), isNotNull(canonicalEntity.systemKey))),
      ])
      const systemIds = new Set(system.map((s) => s.id))
      return {
        tasks: tasks
          .filter((t) => t.kind === 'task' && !(t.project && systemIds.has(t.project.id)))
          .map((t) => ({ thoughtId: t.thoughtId, title: t.title, createdAt: t.createdAt, project: t.project })),
        stuckProjects: projects
          .filter((p) => p.status === 'active' && p.openTaskCount === 0 && !p.nextAction && !systemIds.has(p.entityId))
          .map((p) => ({ id: p.entityId, label: p.label, targetDate: p.targetDate })),
      }
    },

    async hiddenTargets(userId, now) {
      const rows = await getDb()
        .select({ thoughtId: lightningCard.targetThoughtId, projectId: lightningCard.targetProjectEntityId, kind: lightningCard.kind })
        .from(lightningCard)
        .where(and(eq(lightningCard.userId, userId), gt(lightningCard.hiddenUntil, now)))
      return new Set(rows.flatMap((r) => (r.kind === 'unblock' ? (r.projectId ? [r.projectId] : []) : r.thoughtId ? [r.thoughtId] : [])))
    },

    async pendingCards(userId, day) {
      const db = getDb()
      // Pending cards expire at the UTC day change.
      await db
        .update(lightningCard)
        .set({ status: 'expired' })
        .where(and(eq(lightningCard.userId, userId), eq(lightningCard.status, 'pending'), lt(lightningCard.day, day)))
      const rows = await db
        .select()
        .from(lightningCard)
        .where(and(eq(lightningCard.userId, userId), eq(lightningCard.status, 'pending'), eq(lightningCard.day, day)))
        .orderBy(asc(lightningCard.deckNumber), asc(lightningCard.position))
      return Promise.all(rows.map((r) => open(userId, r)))
    },

    async decksWritten(userId, day) {
      const [row] = await getDb()
        .select({ n: max(lightningCard.deckNumber) })
        .from(lightningCard)
        .where(and(eq(lightningCard.userId, userId), eq(lightningCard.day, day)))
      return row?.n ?? 0
    },

    async insertDeck(userId, day, deckNumber, cards) {
      const values = await Promise.all(
        cards.map(async (c) => ({
          userId,
          day,
          deckNumber,
          position: c.position,
          kind: c.kind,
          targetThoughtId: c.targetThoughtId,
          targetProjectEntityId: c.targetProjectEntityId,
          payloadEncrypted: await seal(userId, { words: c.words, task: c.task, project: c.project }),
        })),
      )
      // First writer wins (unique user/day/deck/position): a concurrent tab's deck is kept.
      const inserted = await getDb().insert(lightningCard).values(values).onConflictDoNothing().returning({ id: lightningCard.id })
      return inserted.length > 0
    },

    async getCard(userId, cardId) {
      const [row] = await getDb()
        .select()
        .from(lightningCard)
        .where(and(eq(lightningCard.userId, userId), eq(lightningCard.id, cardId)))
        .limit(1)
      return row ? open(userId, row) : null
    },

    async markSuperseded(userId, cardId) {
      await getDb()
        .update(lightningCard)
        .set({ status: 'superseded' })
        .where(and(eq(lightningCard.userId, userId), eq(lightningCard.id, cardId), eq(lightningCard.status, 'pending')))
    },

    async markAnswered(userId, cardId, answer, hiddenUntil, now) {
      const rows = await getDb()
        .update(lightningCard)
        .set({ status: 'answered', answer, hiddenUntil, answeredAt: now })
        .where(and(eq(lightningCard.userId, userId), eq(lightningCard.id, cardId), eq(lightningCard.status, 'pending')))
        .returning({ id: lightningCard.id })
      return rows.length > 0
    },

    writeDeckWords: writeLightningDeck,

    async setThoughtStatus(userId, thoughtId, status) {
      if (status === 'completed') {
        // The Tasks page's own Mark done (moves a next-action pointer on).
        const [{ liveOwnTaskService }, { taskItemId }] = await Promise.all([
          import('$lib/server/memory/own-tasks'),
          import('$lib/server/memory/temporal-event-list'),
        ])
        await liveOwnTaskService().complete(userId, taskItemId(thoughtId))
        return
      }
      const { archiveThoughtForUser } = await import('$lib/server/memory/lifecycle')
      await archiveThoughtForUser(userId, thoughtId)
    },

    async addNextAction(userId, projectEntityId, text) {
      const [{ queueCapture }, { designateNextAction }] = await Promise.all([
        import('$lib/server/capture/queue-capture'),
        import('$lib/server/memory/project-next-action'),
      ])
      const { thoughtId } = await queueCapture(userId, text, { source: opts.source, category: 'task' })
      await designateNextAction(userId, projectEntityId, thoughtId)
    },

    async setProjectStatus(userId, projectEntityId, status) {
      const { updateProjectStatus } = await import('$lib/server/memory/project-list')
      await updateProjectStatus(userId, projectEntityId, status)
    },
  }
}


import { and, asc, count, desc, eq, inArray, lt, sql } from 'drizzle-orm'
import type { DbHandle } from '$lib/kernel/db-stores'
import type { KernelEvent } from '$lib/kernel/events'
import { dbEventFeed } from '$lib/kernel/module-host/db-stores'
import type { AppDatabase } from '$lib/server/db/context'
import { mailContactLists, mailContacts } from '$lib/server/db/email-contacts.schema'
import {
  mailDomains,
  mailJobs,
  mailMessageEvents,
  mailMessages,
  mailWebhookBusCursor,
  mailWebhookCalls,
  mailWebhookEndpoints,
  mailWebhookOutbox,
  type WebhookCallStatus,
} from '$lib/server/db/email.schema'

/** Persistence of outbound webhooks (tables of migration 0271) and the rows their events point at. */

export type WebhookEndpointRow = typeof mailWebhookEndpoints.$inferSelect
export type NewWebhookEndpoint = typeof mailWebhookEndpoints.$inferInsert
export type WebhookCallRow = typeof mailWebhookCalls.$inferSelect
export type NewWebhookCall = Omit<typeof mailWebhookCalls.$inferInsert, 'id'>
export type WebhookOutboxRow = typeof mailWebhookOutbox.$inferSelect
export type BusPosition = { startedAt: string; lastTs: string | null; lastId: string | null }

/** The mail_jobs kind that delivers one call (registered by EmailPlatform). */
export const WEBHOOK_DISPATCH_JOB = 'webhook_dispatch'

export type WebhookCallFilter = {
  endpointId?: string
  status?: WebhookCallStatus
  limit: number
  /** created_at of the last row of the previous page. */
  before?: Date
}

export interface WebhookStore {
  listEndpoints(): Promise<WebhookEndpointRow[]>
  getEndpoint(id: string): Promise<WebhookEndpointRow | null>
  activeEndpoints(): Promise<WebhookEndpointRow[]>
  insertEndpoint(values: NewWebhookEndpoint): Promise<WebhookEndpointRow>
  updateEndpoint(id: string, patch: Partial<NewWebhookEndpoint>): Promise<WebhookEndpointRow>
  deleteEndpoint(id: string): Promise<void>
  /** Inserts a call; null when this endpoint already has the event (a second slot drained it first). */
  insertCall(values: NewWebhookCall): Promise<WebhookCallRow | null>
  getCall(id: string): Promise<WebhookCallRow | null>
  updateCall(id: string, patch: Partial<NewWebhookCall>): Promise<WebhookCallRow>
  listCalls(f: WebhookCallFilter): Promise<WebhookCallRow[]>
  /** Delivery counts per call status for one endpoint. */
  callCounts(endpointId: string): Promise<Record<string, number>>
  enqueueDispatch(callId: string, maxAttempts: number, runAt: Date): Promise<void>
  cancelDispatch(callId: string): Promise<void>
  /** The oldest outbox rows (the drain deletes each once handled). */
  outbox(limit: number): Promise<WebhookOutboxRow[]>
  deleteOutbox(id: string): Promise<void>
  messageEvent(eventId: string): Promise<{
    event: typeof mailMessageEvents.$inferSelect
    message: typeof mailMessages.$inferSelect
  } | null>
  /** Is there an earlier timeline entry of this status on the message (only the first of each is an event)? */
  earlierEventOfStatus(messageId: string, status: string, eventId: string, createdAt: Date): Promise<boolean>
  contact(id: string): Promise<typeof mailContacts.$inferSelect | null>
  listName(listId: string): Promise<string | null>
  domain(id: string): Promise<typeof mailDomains.$inferSelect | null>
  busPosition(): Promise<BusPosition>
  putBusPosition(p: BusPosition): Promise<void>
  kernelEventsAfter(p: BusPosition, types: readonly string[], limit: number): Promise<KernelEvent[]>
}

async function resolveDb(db: DbHandle): Promise<AppDatabase> {
  return typeof db === 'function' ? await db() : db
}

const BUS_CURSOR_ID = 'kernel'

export class DbWebhookStore implements WebhookStore {
  constructor(private readonly handle: DbHandle) {}

  private db(): Promise<AppDatabase> {
    return resolveDb(this.handle)
  }

  async listEndpoints(): Promise<WebhookEndpointRow[]> {
    return (await this.db()).select().from(mailWebhookEndpoints).orderBy(desc(mailWebhookEndpoints.createdAt))
  }

  async getEndpoint(id: string): Promise<WebhookEndpointRow | null> {
    const [row] = await (await this.db()).select().from(mailWebhookEndpoints).where(eq(mailWebhookEndpoints.id, id)).limit(1)
    return row ?? null
  }

  async activeEndpoints(): Promise<WebhookEndpointRow[]> {
    return (await this.db()).select().from(mailWebhookEndpoints).where(eq(mailWebhookEndpoints.status, 'active'))
  }

  async insertEndpoint(values: NewWebhookEndpoint): Promise<WebhookEndpointRow> {
    const [row] = await (await this.db()).insert(mailWebhookEndpoints).values(values).returning()
    if (!row) throw new Error('mail_webhook_endpoints insert returned no row')
    return row
  }

  async updateEndpoint(id: string, patch: Partial<NewWebhookEndpoint>): Promise<WebhookEndpointRow> {
    const [row] = await (await this.db())
      .update(mailWebhookEndpoints)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(mailWebhookEndpoints.id, id))
      .returning()
    if (!row) throw new Error(`mail_webhook_endpoints row ${id} vanished during update`)
    return row
  }

  async deleteEndpoint(id: string): Promise<void> {
    const db = await this.db()
    // Its pending deliveries go with it (the calls cascade; the jobs would only find no call).
    await db
      .update(mailJobs)
      .set({ status: 'cancelled', updatedAt: new Date() })
      .where(
        and(
          eq(mailJobs.kind, WEBHOOK_DISPATCH_JOB),
          eq(mailJobs.status, 'pending'),
          inArray(
            mailJobs.dedupeKey,
            db
              .select({ k: sql<string>`'webhook:' || ${mailWebhookCalls.id}::text` })
              .from(mailWebhookCalls)
              .where(eq(mailWebhookCalls.endpointId, id)),
          ),
        ),
      )
    await db.delete(mailWebhookEndpoints).where(eq(mailWebhookEndpoints.id, id))
  }

  async insertCall(values: NewWebhookCall): Promise<WebhookCallRow | null> {
    const [row] = await (await this.db())
      .insert(mailWebhookCalls)
      .values(values)
      .onConflictDoNothing({ target: [mailWebhookCalls.endpointId, mailWebhookCalls.eventId] })
      .returning()
    return row ?? null
  }

  async getCall(id: string): Promise<WebhookCallRow | null> {
    const [row] = await (await this.db()).select().from(mailWebhookCalls).where(eq(mailWebhookCalls.id, id)).limit(1)
    return row ?? null
  }

  async updateCall(id: string, patch: Partial<NewWebhookCall>): Promise<WebhookCallRow> {
    const [row] = await (await this.db())
      .update(mailWebhookCalls)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(mailWebhookCalls.id, id))
      .returning()
    if (!row) throw new Error(`mail_webhook_calls row ${id} vanished during update`)
    return row
  }

  async listCalls(f: WebhookCallFilter): Promise<WebhookCallRow[]> {
    const where = [
      ...(f.endpointId ? [eq(mailWebhookCalls.endpointId, f.endpointId)] : []),
      ...(f.status ? [eq(mailWebhookCalls.status, f.status)] : []),
      ...(f.before ? [lt(mailWebhookCalls.createdAt, f.before)] : []),
    ]
    return (await this.db())
      .select()
      .from(mailWebhookCalls)
      .where(where.length > 0 ? and(...where) : undefined)
      .orderBy(desc(mailWebhookCalls.createdAt))
      .limit(f.limit)
  }

  async callCounts(endpointId: string): Promise<Record<string, number>> {
    const rows = await (await this.db())
      .select({ status: mailWebhookCalls.status, n: count() })
      .from(mailWebhookCalls)
      .where(eq(mailWebhookCalls.endpointId, endpointId))
      .groupBy(mailWebhookCalls.status)
    return Object.fromEntries(rows.map((r) => [r.status, r.n]))
  }

  async enqueueDispatch(callId: string, maxAttempts: number, runAt: Date): Promise<void> {
    await (await this.db())
      .insert(mailJobs)
      .values({ kind: WEBHOOK_DISPATCH_JOB, payload: { callId }, runAt, maxAttempts, dedupeKey: `webhook:${callId}` })
      .onConflictDoNothing()
  }

  async cancelDispatch(callId: string): Promise<void> {
    await (await this.db())
      .update(mailJobs)
      .set({ status: 'cancelled', updatedAt: new Date() })
      .where(and(eq(mailJobs.dedupeKey, `webhook:${callId}`), eq(mailJobs.status, 'pending')))
  }

  async outbox(limit: number): Promise<WebhookOutboxRow[]> {
    return (await this.db()).select().from(mailWebhookOutbox).orderBy(asc(mailWebhookOutbox.createdAt)).limit(limit)
  }

  async deleteOutbox(id: string): Promise<void> {
    await (await this.db()).delete(mailWebhookOutbox).where(eq(mailWebhookOutbox.id, id))
  }

  async messageEvent(eventId: string) {
    const [row] = await (await this.db())
      .select({ event: mailMessageEvents, message: mailMessages })
      .from(mailMessageEvents)
      .innerJoin(mailMessages, eq(mailMessageEvents.messageId, mailMessages.id))
      .where(eq(mailMessageEvents.id, eventId))
      .limit(1)
    return row ?? null
  }

  async earlierEventOfStatus(messageId: string, status: string, eventId: string, createdAt: Date): Promise<boolean> {
    const [row] = await (await this.db())
      .select({ id: mailMessageEvents.id })
      .from(mailMessageEvents)
      .where(
        and(
          eq(mailMessageEvents.messageId, messageId),
          eq(mailMessageEvents.status, status),
          sql`(${mailMessageEvents.createdAt}, ${mailMessageEvents.id}) < (${createdAt.toISOString()}::timestamptz, ${eventId}::uuid)`,
        ),
      )
      .limit(1)
    return Boolean(row)
  }

  async contact(id: string) {
    const [row] = await (await this.db()).select().from(mailContacts).where(eq(mailContacts.id, id)).limit(1)
    return row ?? null
  }

  async listName(listId: string): Promise<string | null> {
    const [row] = await (await this.db())
      .select({ name: mailContactLists.name })
      .from(mailContactLists)
      .where(eq(mailContactLists.id, listId))
      .limit(1)
    return row?.name ?? null
  }

  async domain(id: string) {
    const [row] = await (await this.db()).select().from(mailDomains).where(eq(mailDomains.id, id)).limit(1)
    return row ?? null
  }

  /** The bus position; the first read starts it now (webhooks never replay the bus's past). */
  async busPosition(): Promise<BusPosition> {
    const db = await this.db()
    await db.insert(mailWebhookBusCursor).values({ id: BUS_CURSOR_ID }).onConflictDoNothing()
    const [row] = await db.select().from(mailWebhookBusCursor).where(eq(mailWebhookBusCursor.id, BUS_CURSOR_ID)).limit(1)
    if (!row) throw new Error('mail_webhook_bus_cursor row missing after insert')
    return { startedAt: row.startedAt.toISOString(), lastTs: row.lastTs?.toISOString() ?? null, lastId: row.lastId }
  }

  async putBusPosition(p: BusPosition): Promise<void> {
    await (await this.db())
      .update(mailWebhookBusCursor)
      .set({ lastTs: p.lastTs ? new Date(p.lastTs) : null, lastId: p.lastId })
      .where(eq(mailWebhookBusCursor.id, BUS_CURSOR_ID))
  }

  async kernelEventsAfter(p: BusPosition, types: readonly string[], limit: number): Promise<KernelEvent[]> {
    return dbEventFeed(this.handle).after(p, types, limit)
  }
}

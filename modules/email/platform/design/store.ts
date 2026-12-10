import { desc, eq } from 'drizzle-orm'
import type { DbHandle } from '$lib/kernel/db-stores'
import type { AppDatabase } from '$lib/server/db/context'
import {
  mailAssets,
  mailDesign,
  mailSections,
  type MailDesignProposal,
} from '$lib/server/db/email-design.schema'

/**
 * Postgres persistence for marketing mail's design (migration 0270): the asset rows (the bytes
 * live in Drive storage's mail-assets area), the saved sections and the one design row.
 */

export type MailAssetRow = typeof mailAssets.$inferSelect
export type MailSectionRow = typeof mailSections.$inferSelect
export type MailDesignRow = typeof mailDesign.$inferSelect

/** The design store's shape (the service is tested against the in-memory one). */
export type MailDesignStore = {
  listAssets(): Promise<MailAssetRow[]>
  getAsset(id: string): Promise<MailAssetRow | null>
  assetBySha(sha256: string): Promise<MailAssetRow | null>
  insertAsset(row: typeof mailAssets.$inferInsert): Promise<MailAssetRow>
  updateAsset(id: string, patch: Partial<typeof mailAssets.$inferInsert>): Promise<MailAssetRow>
  deleteAsset(id: string): Promise<void>
  listSections(): Promise<MailSectionRow[]>
  getSection(id: string): Promise<MailSectionRow | null>
  insertSection(row: typeof mailSections.$inferInsert): Promise<MailSectionRow>
  updateSection(id: string, patch: Partial<typeof mailSections.$inferInsert>): Promise<MailSectionRow>
  deleteSection(id: string): Promise<void>
  getDesign(): Promise<MailDesignRow | null>
  putDesign(patch: { notes?: string; tokens?: Record<string, string>; proposal?: MailDesignProposal | null; updatedBy: string }): Promise<MailDesignRow>
}

async function resolveDb(handle: DbHandle): Promise<AppDatabase> {
  return typeof handle === 'function' ? await handle() : handle
}

export class PgMailDesignStore implements MailDesignStore {
  constructor(private readonly handle: DbHandle) {}

  private db(): Promise<AppDatabase> {
    return resolveDb(this.handle)
  }

  async listAssets(): Promise<MailAssetRow[]> {
    return (await this.db()).select().from(mailAssets).orderBy(desc(mailAssets.createdAt))
  }

  async getAsset(id: string): Promise<MailAssetRow | null> {
    const [row] = await (await this.db()).select().from(mailAssets).where(eq(mailAssets.id, id)).limit(1)
    return row ?? null
  }

  async assetBySha(sha256: string): Promise<MailAssetRow | null> {
    const [row] = await (await this.db()).select().from(mailAssets).where(eq(mailAssets.sha256, sha256)).limit(1)
    return row ?? null
  }

  async insertAsset(values: typeof mailAssets.$inferInsert): Promise<MailAssetRow> {
    const db = await this.db()
    // The same bytes racing in twice: the first row wins, the second gets it back.
    const [row] = await db.insert(mailAssets).values(values).onConflictDoNothing({ target: mailAssets.sha256 }).returning()
    if (row) return row
    const existing = await this.assetBySha(values.sha256)
    if (!existing) throw new Error(`mail_assets insert of ${values.sha256} returned no row and none exists`)
    return existing
  }

  async updateAsset(id: string, patch: Partial<typeof mailAssets.$inferInsert>): Promise<MailAssetRow> {
    const [row] = await (await this.db())
      .update(mailAssets)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(mailAssets.id, id))
      .returning()
    if (!row) throw new Error(`mail_assets row ${id} vanished during update`)
    return row
  }

  async deleteAsset(id: string): Promise<void> {
    await (await this.db()).delete(mailAssets).where(eq(mailAssets.id, id))
  }

  async listSections(): Promise<MailSectionRow[]> {
    return (await this.db()).select().from(mailSections).orderBy(desc(mailSections.updatedAt))
  }

  async getSection(id: string): Promise<MailSectionRow | null> {
    const [row] = await (await this.db()).select().from(mailSections).where(eq(mailSections.id, id)).limit(1)
    return row ?? null
  }

  async insertSection(values: typeof mailSections.$inferInsert): Promise<MailSectionRow> {
    const [row] = await (await this.db()).insert(mailSections).values(values).returning()
    if (!row) throw new Error('mail_sections insert returned no row')
    return row
  }

  async updateSection(id: string, patch: Partial<typeof mailSections.$inferInsert>): Promise<MailSectionRow> {
    const [row] = await (await this.db())
      .update(mailSections)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(mailSections.id, id))
      .returning()
    if (!row) throw new Error(`mail_sections row ${id} vanished during update`)
    return row
  }

  async deleteSection(id: string): Promise<void> {
    await (await this.db()).delete(mailSections).where(eq(mailSections.id, id))
  }

  async getDesign(): Promise<MailDesignRow | null> {
    const [row] = await (await this.db()).select().from(mailDesign).where(eq(mailDesign.id, 1)).limit(1)
    return row ?? null
  }

  async putDesign(patch: { notes?: string; tokens?: Record<string, string>; proposal?: MailDesignProposal | null; updatedBy: string }): Promise<MailDesignRow> {
    const set = {
      ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
      ...(patch.tokens !== undefined ? { tokens: patch.tokens } : {}),
      ...(patch.proposal !== undefined ? { proposal: patch.proposal } : {}),
      updatedBy: patch.updatedBy,
      updatedAt: new Date(),
    }
    const [row] = await (await this.db())
      .insert(mailDesign)
      .values({ id: 1, notes: patch.notes ?? '', tokens: patch.tokens ?? {}, proposal: patch.proposal ?? null, updatedBy: patch.updatedBy })
      .onConflictDoUpdate({ target: mailDesign.id, set })
      .returning()
    if (!row) throw new Error('mail_design upsert returned no row')
    return row
  }
}

/** The same in memory (service specs). */
export function memoryMailDesignStore(): MailDesignStore {
  const assets = new Map<string, MailAssetRow>()
  const sections = new Map<string, MailSectionRow>()
  let design: MailDesignRow | null = null
  let seq = 0
  const now = () => new Date(Date.UTC(2026, 11, 10, 12, 0, seq++))
  return {
    listAssets: async () => [...assets.values()].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
    getAsset: async (id) => assets.get(id) ?? null,
    assetBySha: async (sha) => [...assets.values()].find((a) => a.sha256 === sha) ?? null,
    insertAsset: async (v) => {
      const existing = [...assets.values()].find((a) => a.sha256 === v.sha256)
      if (existing) return existing
      const t = now()
      const row: MailAssetRow = { ...v, createdAt: t, updatedAt: t } as MailAssetRow
      assets.set(row.id, row)
      return row
    },
    updateAsset: async (id, patch) => {
      const row = assets.get(id)
      if (!row) throw new Error(`mail_assets row ${id} vanished during update`)
      const next = { ...row, ...patch, updatedAt: now() } as MailAssetRow
      assets.set(id, next)
      return next
    },
    deleteAsset: async (id) => void assets.delete(id),
    listSections: async () => [...sections.values()].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()),
    getSection: async (id) => sections.get(id) ?? null,
    insertSection: async (v) => {
      const t = now()
      const row: MailSectionRow = { id: v.id ?? crypto.randomUUID(), name: v.name, description: v.description ?? null, html: v.html, createdBy: v.createdBy, createdAt: t, updatedAt: t }
      sections.set(row.id, row)
      return row
    },
    updateSection: async (id, patch) => {
      const row = sections.get(id)
      if (!row) throw new Error(`mail_sections row ${id} vanished during update`)
      const next = { ...row, ...patch, updatedAt: now() } as MailSectionRow
      sections.set(id, next)
      return next
    },
    deleteSection: async (id) => void sections.delete(id),
    getDesign: async () => design,
    putDesign: async (patch) => {
      design = {
        id: 1,
        notes: patch.notes ?? design?.notes ?? '',
        tokens: patch.tokens ?? design?.tokens ?? {},
        proposal: patch.proposal !== undefined ? patch.proposal : (design?.proposal ?? null),
        updatedBy: patch.updatedBy,
        updatedAt: now(),
      }
      return design
    },
  }
}

export function defaultMailDesignStore(): MailDesignStore {
  return new PgMailDesignStore(async () => {
    const { appDbAsyncLocal, appSql, createScopedDrizzle } = await import('$lib/server/db')
    return appDbAsyncLocal.getStore() ?? createScopedDrizzle(appSql)
  })
}

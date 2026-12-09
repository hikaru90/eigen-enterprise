import type { Answer } from './steps'
import type { GuidePatch } from './types'
import { randomUUID } from 'node:crypto'
import { asc, eq, isNull, sql } from 'drizzle-orm'
import { brandGuideDecisions, brandGuidePictures, brandGuides } from '$lib/server/db/brand.schema'
import type { AppDatabase } from '$lib/server/db/context'
import { emptyGuide, mergeConfirmed, type Decision, type Guide, type Review, type Today } from './progress'
import { upgradeAnswers } from './upgrade'

/**
 * The company's one open brand guideline (migration 0254). Saving merges by field in one statement,
 * so two people writing different fields never undo each other. Who may do what is the tools' rule
 * (guide/tools.ts); the store only keeps it.
 */

export type NewDecision = { stepId: string; answers: Record<string, Answer>; own: string; before: string; tested: boolean; by: string }
export type GuidePicture = { mime: string; bytes: Uint8Array }

export type GuideStore = {
  /** The open guideline, or null when nobody has written anything yet (or it was started over). */
  open(): Promise<Guide | null>
  save(patch: GuidePatch, by: string): Promise<Guide>
  /** Keeps the decision model's answers beside the guideline; what people wrote is untouched. */
  addReviews(guideId: string, reviews: Record<string, Review>): Promise<Guide>
  decide(guideId: string, decision: NewDecision): Promise<Guide>
  /** Puts the open guideline away (kept, readable in the database) so the next save opens a new one. */
  archive(by: string): Promise<void>
  addPicture(picture: GuidePicture, by: string): Promise<string>
  picture(id: string): Promise<GuidePicture | null>
}

export class InMemoryGuideStore implements GuideStore {
  private guide: Guide | null = null
  readonly archived: Guide[] = []
  readonly history: NewDecision[] = []
  private readonly pictures = new Map<string, GuidePicture>()

  private write(change: (g: Guide) => Guide): Guide {
    this.guide = { ...change(this.guide ?? emptyGuide(randomUUID())), updatedAt: new Date().toISOString() }
    return structuredClone(this.guide)
  }
  private mine(guideId: string): void {
    if (this.guide?.id !== guideId) throw new Error(`Brand guideline ${guideId} is not open.`)
  }
  async open(): Promise<Guide | null> {
    const g = structuredClone(this.guide)
    return g && { ...g, answers: upgradeAnswers(g.answers) }
  }
  async save(patch: GuidePatch): Promise<Guide> {
    return this.write((g) => ({
      ...g,
      answers: { ...g.answers, ...patch.answers },
      today: { ...g.today, ...(patch.today as Record<string, Today>) },
      confirmed: mergeConfirmed(g.confirmed, patch.confirmed),
    }))
  }
  async addReviews(guideId: string, reviews: Record<string, Review>): Promise<Guide> {
    this.mine(guideId)
    return this.write((g) => ({ ...g, reviews: { ...g.reviews, ...reviews } }))
  }
  async decide(guideId: string, d: NewDecision): Promise<Guide> {
    this.mine(guideId)
    this.history.push(d)
    return this.write((g) => ({ ...g, decisions: { ...g.decisions, [d.stepId]: { own: d.own, before: d.before, tested: d.tested, by: d.by, at: new Date().toISOString() } } }))
  }
  async archive(): Promise<void> {
    if (this.guide) this.archived.push(this.guide)
    this.guide = null
  }
  async addPicture(picture: GuidePicture): Promise<string> {
    const id = randomUUID()
    this.pictures.set(id, picture)
    return id
  }
  async picture(id: string): Promise<GuidePicture | null> {
    return this.pictures.get(id) ?? null
  }
}

type GuideRow = typeof brandGuides.$inferSelect
const json = (v: unknown) => sql`${JSON.stringify(v)}::jsonb`

export class DbGuideStore implements GuideStore {
  constructor(private readonly db: () => Promise<AppDatabase>) {}

  private async whole(db: AppDatabase, row: GuideRow): Promise<Guide> {
    // Newest last: the last decision of a step is the one that counts.
    const rows = await db.select().from(brandGuideDecisions).where(eq(brandGuideDecisions.guideId, row.id)).orderBy(asc(brandGuideDecisions.decidedAt))
    const decisions: Record<string, Decision> = {}
    for (const d of rows) decisions[d.stepId] = { own: d.ownMark, before: d.beforeMark, tested: d.tested, by: d.decidedBy, at: d.decidedAt.toISOString() }
    return {
      id: row.id,
      answers: upgradeAnswers(row.answers as Record<string, Answer>),
      today: row.today as Record<string, Today>,
      confirmed: Object.keys(row.confirmed).filter((id) => row.confirmed[id]),
      reviews: row.reviews as Record<string, Review>,
      decisions,
      updatedAt: row.updatedAt.toISOString(),
    }
  }

  async open(): Promise<Guide | null> {
    const db = await this.db()
    const [row] = await db.select().from(brandGuides).where(isNull(brandGuides.archivedAt)).limit(1)
    return row ? this.whole(db, row) : null
  }

  async save(patch: GuidePatch, by: string): Promise<Guide> {
    const db = await this.db()
    const merge = () =>
      db
        .update(brandGuides)
        .set({
          answers: sql`${brandGuides.answers} || ${json(patch.answers)}`,
          today: sql`${brandGuides.today} || ${json(patch.today)}`,
          confirmed: sql`${brandGuides.confirmed} || ${json(patch.confirmed)}`,
          updatedAt: sql`now()`,
          updatedBy: by,
        })
        .where(isNull(brandGuides.archivedAt))
        .returning()
    let [row] = await merge()
    if (!row) {
      // The first writing opens the guideline; two at once, and the second merges into the first's (one open row).
      await db.insert(brandGuides).values({ updatedBy: by }).onConflictDoNothing()
      ;[row] = await merge()
    }
    if (!row) throw new Error('The brand guideline could not be opened.')
    return this.whole(db, row)
  }

  async addReviews(guideId: string, reviews: Record<string, Review>): Promise<Guide> {
    const db = await this.db()
    const [row] = await db
      .update(brandGuides)
      .set({ reviews: sql`${brandGuides.reviews} || ${json(reviews)}` })
      .where(eq(brandGuides.id, guideId))
      .returning()
    if (!row) throw new Error(`There is no brand guideline ${guideId}.`)
    return this.whole(db, row)
  }

  async decide(guideId: string, d: NewDecision): Promise<Guide> {
    const db = await this.db()
    await db.insert(brandGuideDecisions).values({ guideId, stepId: d.stepId, answers: d.answers, ownMark: d.own, beforeMark: d.before, tested: d.tested, decidedBy: d.by })
    const [row] = await db.select().from(brandGuides).where(eq(brandGuides.id, guideId)).limit(1)
    return this.whole(db, row!)
  }

  async archive(by: string): Promise<void> {
    const db = await this.db()
    await db.update(brandGuides).set({ archivedAt: sql`now()`, archivedBy: by }).where(isNull(brandGuides.archivedAt))
  }

  async addPicture(picture: GuidePicture, by: string): Promise<string> {
    const db = await this.db()
    const [row] = await db.insert(brandGuidePictures).values({ ...picture, createdBy: by }).returning({ id: brandGuidePictures.id })
    return row!.id
  }

  async picture(id: string): Promise<GuidePicture | null> {
    const db = await this.db()
    const [row] = await db.select({ mime: brandGuidePictures.mime, bytes: brandGuidePictures.bytes }).from(brandGuidePictures).where(eq(brandGuidePictures.id, id)).limit(1)
    return row ?? null
  }
}

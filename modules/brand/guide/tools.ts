import type { GuideStore } from './store'
import { z } from 'zod'
import { KernelError } from '$lib/kernel/errors'
import { isDirectHuman } from '$lib/kernel/principals'
import type { ToolContext, ToolDescriptor } from '$lib/kernel/types'
import { isLlmHttpError, isLlmNotConfiguredError } from '$lib/server/llm/errors'
import { beforeMark, emptyGuide, has, isLocked, isReady, ownMark, statusOf, testHolds, textOf, type Guide, type GuidePerson } from './progress'
import { liveGuideDecide, reviewStep, suggestScales, suggestValues, type GuideDecide } from './review'
import { STEPS, stepById, type Answer } from './steps'
import { liveGuideChat, suggestTexts, type GuideChat } from './suggest'
import { guidelineMarkdown } from './text'
import { GUIDE_FIELD_IDS, GUIDE_PICTURE_MAX_BYTES, GUIDE_PICTURE_TYPES, GuideError, guideSaveSchema, stepIdSchema } from './types'

/**
 * Kernel tools for Brand › Guideline (plan/phase-brand-process.md). Everyone in the company reads
 * it; owner and admins write, and so may the assistant (drafts). Deciding a step is one person's
 * own click: the decider named in the first step. Until there is one, or to name another, an owner
 * or admin decides that first step.
 */

export type BrandGuideToolDeps = {
  guides?: GuideStore
  decide?: GuideDecide
  chat?: GuideChat
  /** Who can be the decider: the owner and the admins. */
  deciders?: () => Promise<GuidePerson[]>
}

export async function liveDeciders(): Promise<GuidePerson[]> {
  const { dbMemberStore } = await import('$lib/server/members/db-store')
  return (await dbMemberStore.listMembers())
    .filter((p) => p.kind === 'human' && (p.role === 'owner' || p.role === 'admin'))
    .map((p) => ({ id: p.id, name: p.name.trim() || p.email }))
}

export async function liveGuideStore(): Promise<GuideStore> {
  const { DbGuideStore } = await import('./store')
  return new DbGuideStore(async () => {
    const { appDbAsyncLocal, appSql, createScopedDrizzle } = await import('$lib/server/db')
    return appDbAsyncLocal.getStore() ?? createScopedDrizzle(appSql)
  })
}

const NO_PROVIDER = 'The company has no AI set up yet, so the guideline can’t be checked or suggested. The owner sets it up under Settings → AI. You can write and decide without it.'

/** What the AI's side refuses, as a sentence for the person; anything else is a real failure. */
function aiFailure(err: unknown): unknown {
  if (isLlmNotConfiguredError(err)) return new GuideError('unavailable', NO_PROVIDER, { cause: err })
  if (isLlmHttpError(err)) return new GuideError('upstream', `The company’s AI provider refused the request (HTTP ${err.status}). Try again later; you can decide without it.`, { cause: err })
  return err
}

const localeSchema = z.enum(['en', 'de']).default('en')
const getInput = z.object({ locale: localeSchema }).strict()
const stepInput = z.object({ step: stepIdSchema }).strict()
const suggestInput = z.object({ step: stepIdSchema, locale: localeSchema }).strict()
const pictureInput = z.object({ mime: z.enum(GUIDE_PICTURE_TYPES), dataB64: z.string().min(1).max(Math.ceil((GUIDE_PICTURE_MAX_BYTES * 4) / 3) + 4) }).strict()
const pictureGetInput = z.object({ pictureId: z.string().uuid() }).strict()
const resetInput = z.object({}).strict()

const MAGIC: Record<(typeof GUIDE_PICTURE_TYPES)[number], (b: Uint8Array) => boolean> = {
  'image/png': (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/webp': (b) => Buffer.from(b.subarray(0, 4)).toString('latin1') === 'RIFF' && Buffer.from(b.subarray(8, 12)).toString('latin1') === 'WEBP',
}

export function createBrandGuideTools(deps: BrandGuideToolDeps = {}): ToolDescriptor[] {
  const guides = async () => deps.guides ?? (await liveGuideStore())
  const decide = deps.decide ?? liveGuideDecide
  const chat = deps.chat ?? liveGuideChat
  const deciders = deps.deciders ?? liveDeciders
  const read = { roles: ['admin', 'member', 'agent'] }
  const write = { roles: ['admin', 'agent'] }

  async function opened(): Promise<Guide> {
    const guide = await (await guides()).open()
    if (!guide) throw new GuideError('invalid', 'Nothing is written in the brand guideline yet. Start with brand.guide_save.')
    return guide
  }

  function requireOwnClick(ctx: ToolContext): void {
    if (!isDirectHuman(ctx.principal)) throw new KernelError('human_decision_required', 'Deciding on the brand is a person’s own click (Company → Brand). An assistant may write drafts with brand.guide_save.')
  }

  async function requireDecider(ctx: ToolContext, guide: Guide, stepId: string): Promise<void> {
    requireOwnClick(ctx)
    if (stepId === 'start') return
    const id = textOf(guide, 'decider')
    if (ctx.principal.id === id) return
    const name = (await deciders()).find((p) => p.id === id)?.name
    throw new KernelError('permission_denied', name ? `${name} decides on the brand. You can write and suggest; the first step says who decides.` : 'Nobody is named to decide on the brand. Choose someone in the first step.')
  }

  return [
    {
      name: 'brand.guide_get',
      module: 'brand',
      summary:
        'Read the company’s brand guideline (Company → Brand): `guideline` is the whole text as Markdown, `steps` the process with each step’s question, status (open, draft, decided, again = something it rests on changed, locked until the canvas is approved) and fields, `answers` what is written by field id, `decider` who decides. locale en|de for the questions and headings. Use it whenever you write for the company.',
      auditClass: 'read',
      inputSchema: getInput,
      permission: read,
      handler: async (_ctx, input) => {
        const { locale } = getInput.parse(input)
        const guide = (await (await guides()).open()) ?? emptyGuide()
        const people = await deciders()
        return {
          guideline: guidelineMarkdown(guide, locale),
          decider: people.find((p) => p.id === textOf(guide, 'decider')) ?? null,
          answers: guide.answers,
          steps: STEPS.map((s) => ({
            id: s.id,
            phase: s.phase,
            title: s.title[locale],
            question: s.question[locale],
            status: statusOf(guide, s),
            assumption: guide.decisions[s.id]?.tested === false,
            fields: s.fields.map((f) => ({ id: f.id, label: f.label[locale], type: f.type })),
          })),
        }
      },
    },
    {
      name: 'brand.guide_save',
      module: 'brand',
      summary: `Write into the brand guideline: answers by field id (${GUIDE_FIELD_IDS.join(', ')}; brand.guide_get lists the fields of each step), today (step id → { text, verdict: keep|sharpen|replace|"" } for what the company had before) and confirmed (step id → true when a person says the step's test holds). Only the given fields change. A text is a string, choices are option ids, lists are arrays of rows. Writing decides nothing: the decider does that on the page.`,
      auditClass: 'mutate',
      activity: () => 'Wrote in the brand guideline',
      inputSchema: guideSaveSchema,
      permission: write,
      handler: async (ctx, input) => {
        const patch = guideSaveSchema.parse(input)
        const decider = patch.answers.decider
        if (typeof decider === 'string' && decider && !(await deciders()).some((p) => p.id === decider)) throw new GuideError('invalid', 'Only the owner or an admin can decide on the brand.')
        return (await guides()).save(patch, ctx.principal.id)
      },
    },
    {
      name: 'brand.guide_review',
      module: 'brand',
      summary:
        'Have the decision model check one step of the brand guideline as it is saved now: is the answer good, or generic, vague, several things at once, about the company instead of the customer, or off the question; which of the written ideas are good; whether to keep, sharpen or replace what the company had; whether a decided answer still holds after a change; and on the canvas step whether the parts fit and whether readers understood. Only questions not answered about this very text are asked. Returns the guideline with `reviews`. It changes nothing that is written and decides nothing.',
      auditClass: 'read',
      inputSchema: stepInput,
      permission: write,
      handler: async (ctx, input) => {
        const step = stepById(stepInput.parse(input).step)
        const guide = await opened()
        try {
          const reviews = await reviewStep(decide, guide, step, ctx.principal.id)
          return Object.keys(reviews).length > 0 ? (await guides()).addReviews(guide.id, reviews) : guide
        } catch (err) {
          throw aiFailure(err)
        }
      },
    },
    {
      name: 'brand.guide_suggest',
      module: 'brand',
      summary:
        'Suggestions for one step of the brand guideline, only from what the company wrote itself. `texts`: three written by the language model, each with the decision model’s verdict, good ones first (purpose, vision, audience, difference, personality, voice, messages, idea). `values`: ids of the values that show in what the company wrote (values step). `scales`: where the voice should sit, 1 to 6 (voice step). locale en|de. Saves nothing: take one with brand.guide_save.',
      auditClass: 'read',
      inputSchema: suggestInput,
      permission: write,
      handler: async (ctx, input) => {
        const { step: stepId, locale } = suggestInput.parse(input)
        const step = stepById(stepId)
        const guide = await opened()
        if (!has(guide, 'what') || !has(guide, 'customer') || !has(guide, 'problem')) throw new GuideError('invalid', 'First say what you do and who your customer is (the steps Us and Customers). Suggestions are only made from what you wrote.')
        const userId = ctx.principal.id
        try {
          if (step.id === 'values') return { values: await suggestValues(decide, guide, userId) }
          if (!step.suggest) throw new GuideError('invalid', `There are no suggestions for "${step.title[locale]}": only you can know this.`)
          const [texts, scales] = await Promise.all([suggestTexts({ chat, decide }, { guide, step, locale, userId }), step.id === 'voice' ? suggestScales(decide, guide, userId) : null])
          return { texts, ...(scales ? { scales } : {}) }
        } catch (err) {
          throw aiFailure(err)
        }
      },
    },
    {
      name: 'brand.guide_decide',
      module: 'brand',
      summary: 'Decide a step of the brand guideline as it is saved now. The decider’s own click; assistants are refused. Without its test passed the step counts as an assumption. Deciding the canvas step approves the brand and opens the steps about the look.',
      auditClass: 'mutate',
      activity: (input: { step: string }) => `Decided “${stepById(input.step).question.en}” in the brand guideline`,
      inputSchema: stepInput,
      permission: { roles: ['admin'] },
      handler: async (ctx, input) => {
        const step = stepById(stepInput.parse(input).step)
        const guide = await opened()
        await requireDecider(ctx, guide, step.id)
        if (isLocked(guide, step)) throw new GuideError('invalid', 'This step opens when the canvas is approved.')
        if (!isReady(guide, step)) throw new GuideError('invalid', 'This step is not filled in yet.')
        const answers: Record<string, Answer> = Object.fromEntries(step.fields.filter((f) => guide.answers[f.id] !== undefined).map((f) => [f.id, guide.answers[f.id]!]))
        return (await guides()).decide(guide.id, { stepId: step.id, answers, own: ownMark(guide, step), before: beforeMark(guide, step), tested: testHolds(guide, step), by: ctx.principal.id })
      },
    },
    {
      name: 'brand.guide_reset',
      module: 'brand',
      summary: 'Start the brand guideline over: the current one is put away (kept in the database) and the next writing opens an empty one. The decider’s own click.',
      auditClass: 'mutate',
      activity: () => 'Started the brand guideline over',
      inputSchema: resetInput,
      permission: { roles: ['admin'] },
      handler: async (ctx) => {
        const guide = await opened()
        // Nobody named yet: whoever may write may also start over.
        if (textOf(guide, 'decider')) await requireDecider(ctx, guide, 'all')
        else requireOwnClick(ctx)
        await (await guides()).archive(ctx.principal.id)
        return emptyGuide()
      },
    },
    {
      name: 'brand.guide_picture_add',
      module: 'brand',
      summary: `Store a picture for the brand guideline (mime ${GUIDE_PICTURE_TYPES.join(', ')}; dataB64, at most ${Math.round(GUIDE_PICTURE_MAX_BYTES / 1_000_000)} MB). Returns { pictureId }: put it into the picture field (logo, or \`image\` of a row in refs or trials) with brand.guide_save.`,
      auditClass: 'mutate',
      activity: () => 'Added a picture to the brand guideline',
      inputSchema: pictureInput,
      permission: write,
      handler: async (ctx, input) => {
        const { mime, dataB64 } = pictureInput.parse(input)
        const bytes = new Uint8Array(Buffer.from(dataB64, 'base64'))
        if (bytes.byteLength === 0 || !MAGIC[mime](bytes)) throw new GuideError('invalid', 'This file is not a picture of the type it says it is.')
        if (bytes.byteLength > GUIDE_PICTURE_MAX_BYTES) throw new GuideError('invalid', 'This picture is too large.')
        return { pictureId: await (await guides()).addPicture({ mime, bytes }, ctx.principal.id) }
      },
    },
    {
      name: 'brand.guide_picture_get',
      module: 'brand',
      summary: 'Read a picture of the brand guideline by its id: { mime, dataB64 }.',
      auditClass: 'read',
      inputSchema: pictureGetInput,
      permission: read,
      handler: async (_ctx, input) => {
        const picture = await (await guides()).picture(pictureGetInput.parse(input).pictureId)
        if (!picture) throw new GuideError('not_found', 'This picture does not exist.')
        return { mime: picture.mime, dataB64: Buffer.from(picture.bytes).toString('base64') }
      },
    },
  ]
}

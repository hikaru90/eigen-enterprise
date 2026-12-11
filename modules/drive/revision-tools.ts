import type { SuggestChat } from './archive-suggest'
import type { Actor, DriveService, ItemView } from './service'
import { z } from 'zod'
import type { ToolDescriptor } from 'eigen-sdk/official'
import { isLlmHttpError, isLlmNotConfiguredError } from '$lib/server/llm/errors'
import { extractChatContent } from '$lib/server/ontology/llm-json'
import { DRIVE_MODULE_ID } from './manifest'
import { diffAsText } from './revision-diff'
import { DriveError } from './service'
import { actorOf } from './tools'

/**
 * Revisions, made usable (Contribute d046cd3f: "revisions should always be switchable on or
 * off; diffs should be visible or made visible by AI summarization"): per file, keeping
 * revisions on or off; the line diff between two revisions (or a revision and now); and, on
 * request, a short summary of that diff written by the model through the gateway (task
 * drive.revision_summary). The model only writes the summary; what changed is the diff.
 */

const DRIVE_ROLES = ['admin', 'member', 'agent']
/** The diff the model reads is clipped to this many characters (it says so when clipped). */
export const SUMMARY_DIFF_MAX_CHARS = 12_000

const keepInput = z
  .object({ file_id: z.string().min(1), keep: z.boolean().describe('true: a revision per editing session (the default); false: saves replace the newest revision.') })
  .strict()
const diffInput = z
  .object({
    file_id: z.string().min(1),
    from_revision_id: z.string().min(1).describe('The older revision (drive.list_revisions).'),
    to_revision_id: z.string().min(1).optional().describe('The newer revision; omit to compare with the current text.'),
  })
  .strict()

const NO_PROVIDER =
  'The company has no AI provider set up yet, so Drive can’t summarise the change. The owner sets one up under Settings → AI provider.'

/** What changed between two revisions (or a revision and now), in a few sentences by the model. */
export async function summarizeRevisionDiff(
  deps: { drive: DriveService; chat: SuggestChat },
  actor: Actor,
  fileId: string,
  fromRevisionId: string,
  toRevisionId: string | null,
): Promise<{ file: ItemView; summary: string | null; unchanged: boolean; added: number; removed: number }> {
  const d = await deps.drive.diffRevisions(actor, fileId, fromRevisionId, toRevisionId)
  if (d.added === 0 && d.removed === 0) return { file: d.file, summary: null, unchanged: true, added: 0, removed: 0 }
  const full = diffAsText(d)
  const clipped = full.length > SUMMARY_DIFF_MAX_CHARS ? `${full.slice(0, SUMMARY_DIFF_MAX_CHARS)}\n…(diff truncated)` : full
  let response: unknown
  try {
    response = await deps.chat({
      userId: actor.kind === 'user' ? actor.userId : actor.id,
      task: 'drive.revision_summary',
      temperature: 0,
      messages: [
        {
          role: 'system',
          content:
            'You summarise the change between two versions of a document for the people who work on it. You get a line diff: "+" lines were added, "-" lines removed, "  " lines are unchanged context. Say in at most three short sentences what changed in substance, in the language of the document. Describe only what the diff shows; no judgement of the change.',
        },
        { role: 'user', content: `Document: ${d.file.name}\n\n${clipped}` },
      ],
    })
  } catch (err) {
    if (isLlmNotConfiguredError(err)) throw new DriveError('unavailable', NO_PROVIDER, undefined, { cause: err })
    if (isLlmHttpError(err)) throw new DriveError('upstream', `The company’s AI provider refused the request (HTTP ${err.status}); try again later.`, undefined, { cause: err })
    throw err
  }
  const summary = extractChatContent(response).trim()
  if (!summary) throw new DriveError('upstream', 'The AI returned an empty summary; try again.')
  return { file: d.file, summary, unchanged: false, added: d.added, removed: d.removed }
}

export function createDriveRevisionTools(deps: { service: () => Promise<DriveService>; chat: SuggestChat }): ToolDescriptor[] {
  const { service, chat } = deps
  const diffOf = async (ctx: Parameters<ToolDescriptor['handler']>[0], i: z.infer<typeof diffInput>) =>
    (await service()).diffRevisions(actorOf(ctx), i.file_id, i.from_revision_id, i.to_revision_id ?? null)
  return [
    {
      name: 'drive.set_keep_revisions',
      module: DRIVE_MODULE_ID,
      summary:
        'Switch keeping revisions on or off for one Drive document (file_id, keep). On (the default): each editing session is kept as a revision that can be compared and restored. Off: saves replace the newest revision; the history from before stays.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      permission: { roles: DRIVE_ROLES },
      activity: (i: z.infer<typeof keepInput>, o: unknown) =>
        `Switched revisions ${i.keep ? 'on' : 'off'} for ${(o as { file?: { name?: string } } | undefined)?.file?.name ?? `file ${i.file_id}`} in Drive`,
      inputSchema: keepInput,
      handler: async (ctx, input) => {
        const i = keepInput.parse(input)
        return (await service()).setKeepRevisions(actorOf(ctx), i.file_id, i.keep)
      },
    },
    {
      name: 'drive.diff_revisions',
      module: DRIVE_MODULE_ID,
      summary:
        'What changed in a Drive text file between two revisions (file_id, from_revision_id, to_revision_id; omit to_revision_id for the current text): lines added and removed, unchanged runs folded. `text` is the diff as +/- lines.',
      auditClass: 'read',
      permission: { roles: DRIVE_ROLES },
      inputSchema: diffInput,
      handler: async (ctx, input) => {
        const d = await diffOf(ctx, diffInput.parse(input))
        return { file: d.file, from: d.from, to: d.to, added: d.added, removed: d.removed, parts: d.parts, text: diffAsText(d) }
      },
    },
    {
      name: 'drive.summarize_revision_diff',
      module: DRIVE_MODULE_ID,
      summary:
        'Summarise in a few sentences what changed in a Drive text file between two revisions (same input as drive.diff_revisions), written by the company’s AI from the diff.',
      auditClass: 'read',
      permission: { roles: DRIVE_ROLES },
      inputSchema: diffInput,
      handler: async (ctx, input) => {
        const i = diffInput.parse(input)
        return summarizeRevisionDiff({ drive: await service(), chat }, actorOf(ctx), i.file_id, i.from_revision_id, i.to_revision_id ?? null)
      },
    },
  ]
}

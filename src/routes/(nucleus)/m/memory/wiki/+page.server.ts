import { m } from '$lib/paraglide/messages.js'
import type { Actions, PageServerLoad } from './$types'
import { error, fail } from '@sveltejs/kit'
import type { WikiSearchHit } from '$lib/server/brain/wiki/search'
import type { WikiIndex, WikiReadPage, WikiRevisionView } from '$lib/server/brain/wiki/types'
import { errorReport, refusalReport } from '$lib/server/errors/report'
import { personRun } from '$lib/server/org/person-run'

/**
 * Company brain › Wiki (owner, 2026-12-10): the LLM-compiled company wiki, read-only, for members.
 * A client of the registry reads brain.wiki_index, brain.wiki_read, brain.wiki_history and
 * brain.wiki_search (run as the signed-in person); the one action, ?/correct, is brain.wiki_correct.
 * URL state: ?page=<slug> (default: the company overview, else the first page), ?history=1, ?q=<search>.
 */
export const load: PageServerLoad = async ({ locals, parent, url }) => {
  await parent()
  if (!locals.user) error(401, m.memory_wiki_sign_in())
  const user = locals.user
  const query = (url.searchParams.get('q') ?? '').trim()
  const showHistory = url.searchParams.get('history') === '1'

  const [index, search] = await Promise.all([
    personRun<WikiIndex>(user, 'brain.wiki_index', {}),
    query ? personRun<{ hits: WikiSearchHit[] }>(user, 'brain.wiki_search', { query: query.slice(0, 500), k: 20 }) : null,
  ])
  const first = index.groups[0]?.entries[0]?.slug ?? null
  const slug = url.searchParams.get('page') ?? first
  const [read, history] = slug
    ? await Promise.all([
        personRun<{ pages: WikiReadPage[] }>(user, 'brain.wiki_read', { slugs: [slug] }),
        showHistory ? personRun<{ revisions: WikiRevisionView[] }>(user, 'brain.wiki_history', { slug }) : null,
      ])
    : [null, null]

  return {
    index,
    query,
    hits: search?.hits ?? null,
    slug,
    page: read?.pages[0] ?? null,
    history: history?.revisions ?? null,
  }
}

export const actions: Actions = {
  /** "Correct this page": the person's statement becomes a company source (brain.wiki_correct). */
  correct: async ({ locals, request }) => {
    const attempted = 'Correcting a company wiki page on /m/memory/wiki (brain.wiki_correct)'
    if (!locals.user) return fail(401, refusalReport('Sign in again.', { attempted }))
    const form = await request.formData()
    const input = { slug: String(form.get('slug') ?? ''), statement: String(form.get('statement') ?? '').trim() }
    try {
      await personRun(locals.user, 'brain.wiki_correct', input)
      return { corrected: input.slug }
    } catch (err) {
      return fail(400, errorReport(err, { attempted, tool: 'brain.wiki_correct', input, plain: (e) => (e instanceof Error ? e.message : String(e)) }))
    }
  },
}

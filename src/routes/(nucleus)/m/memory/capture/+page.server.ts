import type { PageServerLoad } from './$types'
import { redirect } from '@sveltejs/kit'
import { BRAIN_KNOWS_LIMIT } from '$lib/memory/brain-knows'
import { loadRecentCaptureThoughts } from '$lib/server/capture/load-recent-capture-thoughts'
import { getDb } from '$lib/server/db'
import { isGroundingQuestionDue } from '$lib/server/grounding/question-due'
import { listThoughtCategories } from '$lib/server/memory/thought-category'
import { ensureUserOntologySeeded } from '$lib/server/ontology-db'

/**
 * Memory › What the brain knows (plan/concept-memory-one-door.md §2.2): a
 * read-only list of what the brain took in — nothing is typed in here, the Ask
 * bar is the one door. The URL stays /m/memory/capture so check-in pushes
 * (?checkin=1) and bookmarks keep landing; the check-in card lives here as before. The list is memory.list_thoughts.
 */
export const load: PageServerLoad = async (event) => {
  // Layout loads finish inside the request before this load may redirect (round 6 X3b).
  await event.parent()
  if (!event.locals.user) {
    throw redirect(302, '/login')
  }
  const userId = event.locals.user.id
  await ensureUserOntologySeeded(getDb(), userId)

  const [groundingQuestionEligible, recent, thoughtCategories] = await Promise.all([
    isGroundingQuestionDue(userId), // shared check-in cadence (grounding | relevance)
    loadRecentCaptureThoughts(userId, BRAIN_KNOWS_LIMIT),
    // The choices for re-filing a thought (memory.list_thought_categories reads the same).
    listThoughtCategories(userId),
  ])

  return {
    groundingQuestionEligible,
    recentThoughts: recent.recentThoughts,
    recentThoughtDetails: recent.recentThoughtDetails,
    thoughtCategories: thoughtCategories.map((c) => ({ key: c.key, name: c.name })),
  }
}

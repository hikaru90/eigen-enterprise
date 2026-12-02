import type { PageServerLoad } from './$types'
import { redirect } from '@sveltejs/kit'

/**
 * /m/memory is the sidebar's Projects entry (wish b3333130 + 1010d6d6): it
 * lands on Tasks, everything assigned to me. The brain's own front page
 * (What the brain knows) keeps /m/memory/capture and is reached from the Ask
 * bar's brain icon. A temporary redirect, so the bare URL can become a page later.
 */
export const load: PageServerLoad = () => {
  redirect(307, '/m/memory/tasks')
}

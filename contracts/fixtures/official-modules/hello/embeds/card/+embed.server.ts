import { fail } from '@sveltejs/kit'
import type { Actions, PageServerLoad } from '$lib/module-kit/types'
import { greeting } from '../../greeting'

/**
 * The hello.card embed (plan/phase-module-releases.md §11): its load sees the HOST page's URL; its
 * `greet` action counts greetings (in this process), so a host refresh shows the new count.
 */
let greeted = 0

export const load: PageServerLoad = ({ url }) => ({ greeted, hostPath: url.pathname })

export const actions: Actions = {
  greet: async ({ request }) => {
    const name = String((await request.formData()).get('name') ?? '').trim()
    if (!name) return fail(400, { error: 'Name is required' })
    greeted += 1
    return { greeting: greeting(name) }
  },
}

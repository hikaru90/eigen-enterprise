import { fail } from '@sveltejs/kit'
import type { Actions, PageServerLoad } from '$lib/module-kit/types'
import { getDb } from '$lib/server/db/context'
import { greeting } from '../../../greeting'

export const load: PageServerLoad = async () => {
  const rows = await getDb().execute<{ one: number }>('select 1 as one')
  return { dbOk: rows[0]?.one === 1 }
}

export const actions: Actions = {
  greet: async ({ request }) => {
    const name = String((await request.formData()).get('name') ?? '').trim()
    if (!name) return fail(400, { error: 'Name is required' })
    return { greeting: greeting(name) }
  },
}

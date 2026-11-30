import type { PageServerLoad } from './$types'

/**
 * The form-action endpoint of an official module's embed (plan/phase-module-releases.md §11):
 * `/_embed/<id>/<name>?/<action>`. Posts dispatch to the embed's own actions; a GET only says what
 * this address is (an embed has no page of its own).
 */
export { embedActions as actions } from '$lib/module-host/embed'

export const load: PageServerLoad = ({ params }) => ({ embed: `${params.id}.${params.name}` })

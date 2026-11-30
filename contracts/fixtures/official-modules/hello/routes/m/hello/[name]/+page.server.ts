import type { PageServerLoad } from '$lib/module-kit/types'
import { greeting } from '../../../../greeting'

export const load: PageServerLoad<{ name: string }> = ({ params }) => ({
  text: greeting(params.name),
})

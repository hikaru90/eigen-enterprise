import type { PageServerLoad } from '$lib/module-kit/types'

// §13: a call's own tab, shown without the core shell (nav, sidebar).
export const load: PageServerLoad = () => ({ shell: { callTab: true }, room: 'hello room' })

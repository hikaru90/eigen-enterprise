import type { PageLoad } from './$types'
import { withIslandStyles } from '$lib/module-host/island-styles'

/** The module's stylesheets are in before its page shows: no unstyled flash on a first visit ($lib/module-host/island-styles). */
export const load: PageLoad = ({ data }) => withIslandStyles(data)

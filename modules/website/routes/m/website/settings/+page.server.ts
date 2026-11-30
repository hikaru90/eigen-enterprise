import type { PageServerLoad } from '$lib/module-kit/types'
import { loadWebsiteSettings } from './settings-data.server'

export const load = loadWebsiteSettings satisfies PageServerLoad

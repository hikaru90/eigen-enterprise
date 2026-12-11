import type { PageServerLoad } from 'eigen-sdk/official/ui/types'
import { loadWebsiteSettings } from './settings-data.server'

export const load = ((event) => loadWebsiteSettings(event)) satisfies PageServerLoad

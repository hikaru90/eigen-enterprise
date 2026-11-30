/**
 * `$lib/app-update/state.svelte` in a module's SERVER bundle (§13): as the core renders it, nothing
 * is stale during a server render; checking and reloading are browser-only.
 */
import type { CheckUpdated } from '../../../../app-update/detect'
import { browserOnly } from './common'

export const appUpdate = { detected: false, inline: 0 }

export const checkUpdated: CheckUpdated = browserOnly('checkUpdated')

export const reloadPage: () => void = browserOnly('reloadPage')

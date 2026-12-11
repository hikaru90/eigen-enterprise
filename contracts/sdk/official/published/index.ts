import type { DashboardSectionContribution } from '../dashboard'
import { dashboardSections as recapSections } from './recap/dashboard'

/**
 * Everything official modules publish to the core (plan/phase-module-repos.md R5): one directory per
 * module, each a byte copy of that module's `published/` (published.spec checks the copies). Adding
 * a module adds one import here.
 */

/** Every published dashboard section, in module order (the core places each after its `after`). */
export const PUBLISHED_DASHBOARD_SECTIONS = [...recapSections] as const satisfies readonly DashboardSectionContribution[]

// Appended (repos on the SDK): repos publishes the types of its port `repos.connected` (no dashboard section).
export type { ConnectedRepoBrief, ReposConnectedPort } from './repos/ports'

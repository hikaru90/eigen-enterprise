import type { PrivacyReader } from './rule'

/**
 * $lib/server/privacy — the one chokepoint of privacy mode (phase-privacy-mode.md P5): the rule
 * (./rule, no database) and the company setting (./live, loaded when first called so importing the
 * rule touches no database). Every people read that shows people to people goes through it.
 */
export {
  PRIVACY_LABELS,
  PRIVACY_OFF,
  privacyOff,
  privacyView,
  type Presented,
  type PrivacyLabels,
  type PrivacyPerson,
  type PrivacyReader,
  type PrivacySetting,
  type PrivacyView,
} from './rule'
/** The live reader: privacy mode as it stands now, for one viewer. */
export const livePrivacy: PrivacyReader = async (viewerId) => (await import('./live')).privacyFor(viewerId)

/** The live brain reader: privacy mode on the company brain's reads, for one viewer ($lib/server/privacy/brain). */
export const liveBrainPrivacy = async (viewerId: string | null) => (await import('./brain-live')).brainPrivacyFor(viewerId)

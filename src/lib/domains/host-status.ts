/**
 * How a hostname stands, for every page that shows one: the domains module publishes these rules
 * (modules/domains/published/domains.ts, SDK copy contracts/sdk/official/published/domains/). The
 * core and modules not yet on the SDK (website) read them here.
 */
export {
  decodeShows,
  dnsSummary,
  encodeShows,
  hostReadiness,
  recordsToFix,
  showsLabel,
  targetChoices,
  type Address,
  type HostView,
  type ObservedRecord,
  type Shows,
  type ShowsTarget,
  type Tone,
} from '../../../contracts/sdk/official/published/domains/domains'

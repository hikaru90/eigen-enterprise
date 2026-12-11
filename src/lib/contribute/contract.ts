/**
 * The wire contract between an install and the central Contribute board (plan/contribute-phone-home.md
 * §3–§4). Published by contribute-hub (an official module on the SDK): its vocabulary in
 * modules/contribute-hub/published/wire.ts, the strict schemas and the request signature in the SDK
 * (contracts/sdk/official/contribute-wire.ts, hub-signing.ts) — one definition both ends use. The core's install side
 * (Make a wish's sharing, the module hub's publish, the sign-in relay client) imports it from here.
 */
export {
  hubContributionV1,
  hubRegisterV1,
  HUB_CONTRIBUTION_KEYS,
  type HubContributionV1,
  type HubRegisterV1,
} from '../../../contracts/sdk/official/contribute-wire'
export { signHubRequest, verifyHubRequest, type HubVerifyResult } from '../../../contracts/sdk/official/hub-signing'
export { HUB_HEADERS, HUB_MAX_SKEW_MS, HUB_PATHS } from '../../../contracts/sdk/official/published/contribute-hub/wire'

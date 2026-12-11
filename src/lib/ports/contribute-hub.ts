/**
 * Ports of the central Contribute board (modules/contribute-hub, an official module on the SDK): their
 * types are published by the module (modules/contribute-hub/published/wire.ts, the SDK's byte copy).
 *
 * `contribute-hub.board`: what every install shared, for the "All installs" tab on /contribute and
 * `allInstalls` of contribute.list. `contribute-hub.install-auth`: the board's check of an install's
 * signed request (the module hub and the other makers' hubs authenticate with it).
 */
export type { ContributeHubBoard, HubInstallAuth, HubInstallAuthResult, HubInstallRequest } from '../../../contracts/sdk/official/published/contribute-hub/wire'

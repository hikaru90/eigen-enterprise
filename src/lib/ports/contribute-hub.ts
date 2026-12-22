/**
 * Types of the central Contribute board's ports. The board runs on eigenEnterprise Cloud, so no module
 * on a company's server provides them; their types are the SDK's (published/contribute-hub/wire.ts).
 *
 * `contribute-hub.board`: what every install shared, for the "All installs" tab on /contribute and
 * `allInstalls` of contribute.list. `contribute-hub.install-auth`: the board's check of an install's
 * signed request (the module hub and the other makers' hubs authenticate with it).
 */
export type { ContributeHubBoard, HubInstallAuth, HubInstallAuthResult, HubInstallRequest } from '../../../contracts/sdk/official/published/contribute-hub/wire'

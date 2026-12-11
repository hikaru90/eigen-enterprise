// The UUID helper lives in the SDK (contracts/sdk/official/random-uuid.ts) so the office model and
// modules share it; the core's many importers keep this path.
export { isUuidV4, randomUuid } from '../../contracts/sdk/official/random-uuid'

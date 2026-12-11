// The request-body idle deadline is the SDK's (drive on the SDK, contracts/sdk/official/routes.ts);
// the core's callers keep this path.
export {
  REQUEST_BODY_IDLE_TIMEOUT_MS,
  REQUEST_BODY_STALLED_SENTENCE,
  RequestBodyStalledError,
  readBodyWithIdleDeadline,
  requestBodyStalledResponse,
} from '../../../../contracts/sdk/official/routes'

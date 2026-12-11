// The server's headless browser lookup is the SDK's (contracts/sdk/official/browser.ts, drive on
// the SDK); the core's callers keep this path.
export {
  BROWSER_UNAVAILABLE_MESSAGE,
  BrowserUnavailableError,
  defaultBrowserProbe,
  requireBrowserExecutable,
  type BrowserProbe,
} from '../../../../contracts/sdk/official/browser'

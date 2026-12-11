/**
 * The server's headless browser (chrome-headless-shell), shared by every feature that renders or
 * captures with it. The source is the SDK (contracts/sdk/official/browser.ts, brand on the SDK
 * 2026-12-11): Brand reads it as `eigen-sdk/official/browser`, the core through this file.
 */
export {
  BROWSER_UNAVAILABLE_MESSAGE,
  BrowserUnavailableError,
  defaultBrowserProbe,
  requireBrowserExecutable,
  type BrowserProbe,
} from '../../../../contracts/sdk/official/browser'

/** The co-workers' browser (namespace `browser`), owned by the internal orchestrator module. */
export const BROWSER_TOOL_NAMES = [
  'browser.open',
  'browser.read',
  'browser.click',
  'browser.type',
  'browser.choose',
  'browser.commit',
  'browser.upload',
  'browser.download',
  'browser.close',
  'browser.request_sign_in',
  'browser.signed_in_sites',
  'browser.sign_out',
  'browser.take_control',
  'browser.hand_back',
] as const

/** What waits on the approval mode: acting on a website, and saving a file from one into Drive. */
export const BROWSER_GATED_TOOLS = ['browser.click', 'browser.type', 'browser.choose', 'browser.commit', 'browser.upload', 'browser.download'] as const

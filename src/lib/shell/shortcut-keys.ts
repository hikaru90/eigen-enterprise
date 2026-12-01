/**
 * Keyboard shortcut labels per platform (wish 16732ac7): ⌘ on Apple devices,
 * Ctrl elsewhere, named in the UI language (German: Strg). The platform comes
 * from the browser's own platform report (userAgentData, else
 * navigator.platform), never from the full user-agent string.
 */

export type PlatformNavigator = {
  userAgentData?: { platform?: string }
  platform?: string
}

const APPLE = new Set(['macos', 'ios', 'ipados'])
const APPLE_LEGACY = new Set(['iPhone', 'iPad', 'iPod'])

export function isApplePlatform(nav: PlatformNavigator): boolean {
  const reported = nav.userAgentData?.platform
  if (reported) return APPLE.has(reported.toLowerCase())
  const platform = nav.platform ?? ''
  return platform.startsWith('Mac') || APPLE_LEGACY.has(platform)
}

/** The modifier key's label: ⌘ on Apple, else `ctrlLabel` (the localized Ctrl). */
export function modKeyLabel(apple: boolean, ctrlLabel: string): string {
  return apple ? '⌘' : ctrlLabel
}

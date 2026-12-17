/**
 * How to install eigenEnterprise as an app on this device — the "Install app"
 * entry in the settings menu (src/lib/pwa/install-app-dialog.svelte).
 *
 * Only Chromium browsers offer a dialog a page can open (beforeinstallprompt,
 * captured in src/app.html before the app boots). Everywhere else installing
 * is a browser menu action, so the guide names the exact taps for this
 * browser. Telling browsers apart needs the user agent: Safari, iOS and the
 * Android browsers expose no feature that says which install menu they have.
 * This is platform detection for instructions only, never meaning.
 *
 * - installed: running as the installed app already
 * - just-installed: the browser reported the install in this tab
 * - insecure: not https — no browser installs from here
 * - native: the browser's own install dialog is ready
 * - steps: the menu path for this browser
 * - unsupported: this browser cannot install web apps; which ones can
 */

import { m } from '$lib/paraglide/messages.js'

export type InstallPlatform = 'ios' | 'android' | 'desktop'
export type InstallBrowser = 'safari' | 'chrome' | 'edge' | 'firefox' | 'samsung' | 'other'

export type InstallEnvironment = {
  /** Running as the installed app (display-mode standalone / iOS navigator.standalone). */
  standalone: boolean
  secureContext: boolean
  /** A captured beforeinstallprompt is waiting to be shown. */
  nativePrompt: boolean
  /** appinstalled fired in this tab. */
  installedThisSession: boolean
  userAgent: string
  maxTouchPoints: number
}

export type InstallGuide =
  | { kind: 'installed' }
  | { kind: 'just-installed' }
  | { kind: 'insecure' }
  | { kind: 'native' }
  | { kind: 'steps'; steps: string[]; note?: string }
  | { kind: 'unsupported'; message: string }

export function detectBrowser(
  userAgent: string,
  maxTouchPoints: number,
): { platform: InstallPlatform; browser: InstallBrowser } {
  const ua = userAgent
  // iPadOS Safari reports itself as a Mac; a Mac has no multi-touch screen.
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1)
  if (ios) {
    if (/CriOS\//.test(ua)) return { platform: 'ios', browser: 'chrome' }
    if (/FxiOS\//.test(ua)) return { platform: 'ios', browser: 'firefox' }
    if (/EdgiOS\//.test(ua)) return { platform: 'ios', browser: 'edge' }
    return { platform: 'ios', browser: 'safari' }
  }
  const platform: InstallPlatform = /Android/.test(ua) ? 'android' : 'desktop'
  if (/SamsungBrowser\//.test(ua)) return { platform, browser: 'samsung' }
  if (/Firefox\//.test(ua)) return { platform, browser: 'firefox' }
  if (/Edg(A)?\//.test(ua)) return { platform, browser: 'edge' }
  if (/Chrome\/|Chromium\//.test(ua)) return { platform, browser: 'chrome' }
  if (/Safari\//.test(ua) && /Macintosh/.test(ua)) return { platform, browser: 'safari' }
  return { platform, browser: 'other' }
}

const OPEN_FROM_HOME = () => m.pwa_install_open_from_home()
const ALREADY_INSTALLED_CHROMIUM = () => m.pwa_install_already_installed_chromium()

export function installGuide(env: InstallEnvironment): InstallGuide {
  if (env.standalone) return { kind: 'installed' }
  if (env.installedThisSession) return { kind: 'just-installed' }
  if (!env.secureContext) return { kind: 'insecure' }
  if (env.nativePrompt) return { kind: 'native' }

  const { platform, browser } = detectBrowser(env.userAgent, env.maxTouchPoints)

  if (platform === 'ios') {
    const finish = [m.pwa_install_ios_finish(), OPEN_FROM_HOME()]
    switch (browser) {
      case 'safari':
        return {
          kind: 'steps',
          steps: [
            m.pwa_install_ios_safari_share(),
            m.pwa_install_ios_safari_scroll(),
            ...finish,
          ],
          note: m.pwa_install_ios_safari_note(),
        }
      case 'chrome':
        return {
          kind: 'steps',
          steps: [m.pwa_install_ios_chrome_share(), m.pwa_install_ios_add_home(), ...finish],
        }
      case 'firefox':
      case 'edge':
        return {
          kind: 'steps',
          steps: [m.pwa_install_ios_menu_share(), m.pwa_install_ios_add_home(), ...finish],
        }
      default:
        return {
          kind: 'steps',
          steps: [m.pwa_install_ios_open_safari(), m.pwa_install_ios_share_add_home(), ...finish],
        }
    }
  }

  if (platform === 'android') {
    const done = m.pwa_install_android_done()
    switch (browser) {
      case 'chrome':
        return {
          kind: 'steps',
          steps: [m.pwa_install_android_chrome_menu(), m.pwa_install_android_chrome_add(), done],
          note: ALREADY_INSTALLED_CHROMIUM(),
        }
      case 'edge':
        return {
          kind: 'steps',
          steps: [m.pwa_install_android_edge_menu(), m.pwa_install_android_edge_add(), done],
        }
      case 'samsung':
        return {
          kind: 'steps',
          steps: [m.pwa_install_android_samsung_menu(), m.pwa_install_android_samsung_add(), m.pwa_install_android_tap_add(), done],
        }
      case 'firefox':
        return {
          kind: 'steps',
          steps: [m.pwa_install_android_firefox_menu(), m.pwa_install_android_firefox_add(), m.pwa_install_android_tap_add(), done],
        }
      default:
        return {
          kind: 'unsupported',
          message: m.pwa_install_android_unsupported(),
        }
    }
  }

  switch (browser) {
    case 'safari':
      return {
        kind: 'steps',
        steps: [
          m.pwa_install_mac_safari_menu(),
          m.pwa_install_mac_safari_add(),
          m.pwa_install_mac_safari_open(),
        ],
        note: m.pwa_install_mac_safari_note(),
      }
    case 'chrome':
      return {
        kind: 'steps',
        steps: [
          m.pwa_install_desktop_chrome_icon(),
          m.pwa_install_desktop_chrome_menu(),
          m.pwa_install_desktop_click_install(),
        ],
        note: ALREADY_INSTALLED_CHROMIUM(),
      }
    case 'edge':
      return {
        kind: 'steps',
        steps: [
          m.pwa_install_desktop_edge_icon(),
          m.pwa_install_desktop_edge_menu(),
          m.pwa_install_desktop_click_install(),
        ],
        note: ALREADY_INSTALLED_CHROMIUM(),
      }
    case 'firefox':
      return {
        kind: 'unsupported',
        message: m.pwa_install_desktop_firefox_unsupported(),
      }
    default:
      return {
        kind: 'unsupported',
        message: m.pwa_install_desktop_unsupported(),
      }
  }
}

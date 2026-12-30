import type { Component } from 'svelte'
import AppWindow from '@lucide/svelte/icons/app-window'
import Archive from '@lucide/svelte/icons/archive'
import BookOpenText from '@lucide/svelte/icons/book-open-text'
import CircleUser from '@lucide/svelte/icons/circle-user'
import Cloud from '@lucide/svelte/icons/cloud'
import CodeXml from '@lucide/svelte/icons/code-xml'
import Download from '@lucide/svelte/icons/download'
import Gauge from '@lucide/svelte/icons/gauge'
import Globe from '@lucide/svelte/icons/globe'
import HardDrive from '@lucide/svelte/icons/hard-drive'
import KeyRound from '@lucide/svelte/icons/key-round'
import KeySquare from '@lucide/svelte/icons/key-square'
import Lock from '@lucide/svelte/icons/lock'
import LogIn from '@lucide/svelte/icons/log-in'
import Puzzle from '@lucide/svelte/icons/puzzle'
import RefreshCw from '@lucide/svelte/icons/refresh-cw'
import ShieldCheck from '@lucide/svelte/icons/shield-check'
import Sparkles from '@lucide/svelte/icons/sparkles'

/** Presentation only: each section's icon. */
export const SETTINGS_ICONS: Record<string, Component> = {
  account: CircleUser,
  passkeys: KeyRound,
  secrets: KeySquare,
  skills: BookOpenText,
  domains: Globe,
  llm: Sparkles,
  'ai-usage': Gauge,
  'api-keys': CodeXml,
  modules: Puzzle,
  'drive-storage': HardDrive,
  browser: AppWindow,
  'sign-in-apps': LogIn,
  security: ShieldCheck,
  updates: RefreshCw,
  'cloud-report': Cloud,
  backups: Archive,
  encryption: Lock,
  export: Download,
}

import type { Component } from 'svelte'
import Box from '@lucide/svelte/icons/box'
import Brain from '@lucide/svelte/icons/brain'
import Building2 from '@lucide/svelte/icons/building-2'
import CalendarDays from '@lucide/svelte/icons/calendar-days'
import Contact from '@lucide/svelte/icons/contact'
import FolderKanban from '@lucide/svelte/icons/folder-kanban'
import Globe from '@lucide/svelte/icons/globe'
import HardDrive from '@lucide/svelte/icons/hard-drive'
import Mail from '@lucide/svelte/icons/mail'
import MessagesSquare from '@lucide/svelte/icons/messages-square'
import Palette from '@lucide/svelte/icons/palette'
import Search from '@lucide/svelte/icons/search'
import Settings from '@lucide/svelte/icons/settings'
import ShieldCheck from '@lucide/svelte/icons/shield-check'
import Sparkles from '@lucide/svelte/icons/sparkles'
import Sunrise from '@lucide/svelte/icons/sunrise'
import UsersRound from '@lucide/svelte/icons/users-round'
import Video from '@lucide/svelte/icons/video'
import WandSparkles from '@lucide/svelte/icons/wand-sparkles'

/** Presentation only: an icon per known module id; any other module gets the generic box. */
const ICONS: Record<string, Component> = {
  messages: MessagesSquare,
  coworkers: UsersRound,
  company: Building2,
  settings: Settings,
  website: Globe,
  email: Mail,
  brand: Palette,
  // The Memory module's entry is Projects (wish b3333130); the brain mark stays the Ask bar's.
  memory: FolderKanban,
  brain: Brain,
  drive: HardDrive,
  calendar: CalendarDays,
  recap: Sunrise,
  'search-console': Search,
  calls: Video,
  contacts: Contact,
  // Not modules, but areas with a page header (their mark).
  assistant: Sparkles,
  contribute: WandSparkles,
  security: ShieldCheck,
}

export function iconFor(id: string): Component {
  return ICONS[id] ?? Box
}

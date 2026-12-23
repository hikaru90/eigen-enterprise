import type { Component } from 'svelte'
import AtSign from '@lucide/svelte/icons/at-sign'
import Ban from '@lucide/svelte/icons/ban'
import ChartColumn from '@lucide/svelte/icons/chart-column'
import CodeXml from '@lucide/svelte/icons/code-xml'
import Contact from '@lucide/svelte/icons/contact'
import LayoutTemplate from '@lucide/svelte/icons/layout-template'
import List from '@lucide/svelte/icons/list'
import Mails from '@lucide/svelte/icons/mails'
import Megaphone from '@lucide/svelte/icons/megaphone'
import Palette from '@lucide/svelte/icons/palette'
import PanelsTopLeft from '@lucide/svelte/icons/panels-top-left'
import Receipt from '@lucide/svelte/icons/receipt'
import ScrollText from '@lucide/svelte/icons/scroll-text'
import Send from '@lucide/svelte/icons/send'
import Settings from '@lucide/svelte/icons/settings'
import Webhook from '@lucide/svelte/icons/webhook'
import Workflow from '@lucide/svelte/icons/workflow'

/** Presentation only: the icon of each Email Studio section (emailStudioGroups in the routes' tabs.ts). */
export const STUDIO_ICONS: Record<string, Component> = {
  emails: Mails,
  campaigns: Megaphone,
  design: Palette,
  lists: List,
  flows: Workflow,
  sent: Send,
  overview: ChartColumn,
  transactional: Receipt,
  people: Contact,
  account: Settings,
  senders: AtSign,
  templates: LayoutTemplate,
  layouts: PanelsTopLeft,
  logs: ScrollText,
  suppression: Ban,
  api: CodeXml,
  webhooks: Webhook,
}

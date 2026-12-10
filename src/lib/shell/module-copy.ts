/**
 * Owner-facing one-line blurbs for the module cards and pages (C3b). The
 * manifests' own `description` is written for the agent and for developers
 * ("kernel", "hybrid retrieval", "GTD"); the owner reads these instead. A
 * module without an entry shows its manifest description.
 */
const BLURBS: Record<string, string> = {
  website:
    'Your apps and company site: connect code from GitHub, publish it and manage its addresses.',
  email: "Your company's email: the address you send from and the mail the agent sends for you.",
  brand: 'How your company looks and sounds: the chosen style and everything it shapes.',
  memory: 'Tasks, projects and notes you and the agent keep, and a place to capture a thought.',
  members: 'The people in your company, their roles and invites.',
  calendar: 'Your appointments by day, week and month, and when colleagues are free.',
  drive: 'Folders and files for the whole company: upload, share with people, preview documents and tables.',
  assistant: 'Ask your company brain from every page, in the top bar and the side panel, and find your conversations.',
  recap: 'A short daily summary of what happened, sent to you.',
  'search-console': 'Your numbers from Google and Bing search: clicks, impressions, CTR and position per page and query.',
  'chat-gateway': 'Talk to the agent from your messaging apps.',
}

export function ownerModuleBlurb(moduleId: string, fallback: string): string {
  return BLURBS[moduleId] ?? fallback
}

import { readdirSync, statSync } from 'node:fs'
import path from 'node:path'

/**
 * The Svelte files that must stay fully translated (no hard-coded person-visible
 * text; see hardcoded-text.ts and its spec). Extend this list as more areas move
 * to Paraglide: a directory (recursive unless `shallow`), or a single file.
 */
export type TranslatedScope = {
  /** Repo-relative directory or `.svelte` file. */
  path: string
  /** Directory only: just its own files, not subdirectories. */
  shallow?: boolean
  /** Repo-relative paths or file-name prefixes (ending in `-` or `*`) left to another area. */
  exclude?: readonly string[]
}

export const TRANSLATED_SCOPES: readonly TranslatedScope[] = [
  // Wish 42cd9784, round-4 stream S7.
  { path: 'src/lib/components/ui' },
  {
    path: 'src/lib/components',
    shallow: true,
    exclude: [
      'app-shell.svelte',
      'home-settings-menu.svelte',
      'notification-bell.svelte',
      'dashboard-questions-card.svelte',
      'capture-*',
      'chat-*',
      'memory-*',
      'tell-the-brain*',
    ],
  },
  { path: 'src/routes/login' },
  { path: 'src/routes/signup' },
  { path: 'src/routes/join' },
  { path: 'src/routes/invite' },
  { path: 'src/routes/claim' },
  { path: 'src/routes/welcome' },
  { path: 'src/routes/owner-link' },
  { path: 'src/routes/s' },
  { path: 'src/routes/+error.svelte' },
  { path: 'src/routes/+layout.svelte' },
  { path: 'src/routes/(nucleus)/m/[moduleId]' },
  { path: 'src/routes/(nucleus)/[...missing=page]' },
  { path: 'modules/repos' },
  { path: 'modules/module-hub' },
]

function excluded(name: string, exclude: readonly string[]): boolean {
  return exclude.some((rule) =>
    rule.endsWith('-') || rule.endsWith('*') ? name.startsWith(rule.replace(/\*$/, '')) : name === rule,
  )
}

function walk(dir: string, shallow: boolean, exclude: readonly string[], out: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (excluded(entry.name, exclude)) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (!shallow && entry.name !== 'node_modules') walk(full, shallow, exclude, out)
    } else if (entry.name.endsWith('.svelte')) {
      out.push(full)
    }
  }
}

/** Every `.svelte` file the scopes cover, repo-relative and sorted. Missing paths fail loud. */
export function translatedFiles(root: string, scopes: readonly TranslatedScope[] = TRANSLATED_SCOPES): string[] {
  const out: string[] = []
  for (const scope of scopes) {
    const full = path.join(root, scope.path)
    if (statSync(full).isDirectory()) walk(full, scope.shallow ?? false, scope.exclude ?? [], out)
    else out.push(full)
  }
  return [...new Set(out.map((f) => path.relative(root, f)))].sort()
}

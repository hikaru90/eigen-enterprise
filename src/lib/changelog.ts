/**
 * What changed in each eigenEnterprise release, in plain words for the people who use it
 * (owner, 2026-12-17: boxes are upgraded behind the scenes, so people should see that it
 * happened and what is new). Shown in the bell after an upgrade, on What's new (/whats-new)
 * and through kernel.whats_new.
 *
 * Every release adds its entry in the release commit, newest first: changelog.spec.ts fails
 * the release gate when package.json's version has none. Write for a person using the app,
 * not for a developer: what they can now do or will notice, one line each, no tool names,
 * file paths or internals. Module updates shipped with the release belong here too.
 */

export type ChangelogEntry = {
  /** x.y.z, as package.json. */
  version: string
  /** YYYY-MM-DD, the day the release was tagged. */
  date: string
  changes: readonly string[]
}

export const CHANGELOG: readonly ChangelogEntry[] = [
  {
    version: '0.6.4',
    date: '2026-12-17',
    changes: [
      'All AI now runs in the EU: models that only run in the US are gone, and the "Sign in to OpenRouter" step was removed from onboarding.',
      'Calls: bold titles in summaries, the agenda countdown is shown to everyone, and the call moves to picture-in-picture when you switch tabs.',
      'Drive: a word count for documents, and image and PDF revisions can be compared side by side.',
      'Messages: pasted code keeps its indentation.',
      'Brand: social posts can carry links.',
      'Search Console: see how your keywords progress over time.',
      'Dashboard: the recap button now says what it does ("Write today\'s recap now").',
      'A microphone that will not open now says so clearly ("no microphone connected").',
      'The assistant shows a step it corrected itself as "Retried" instead of a red failure.',
      'Co-worker pictures can be uploaded from Safari.',
    ],
  },
]

/** -1, 0 or 1 for x.y.z versions; fails loud on anything else. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  if (pa.length !== 3 || pb.length !== 3 || [...pa, ...pb].some((n) => !Number.isInteger(n) || n < 0)) {
    throw new Error(`release versions must be x.y.z: "${a}", "${b}"`)
  }
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i]! > pb[i]! ? 1 : -1
  return 0
}

/**
 * The entries an upgrade from `from` to `to` brought, newest first: every release after `from`
 * up to and including `to` (only `to` when `from` is unknown). Versions without an entry (from
 * before this changelog) are simply not in it.
 */
export function changesBetween(from: string | null, to: string, log: readonly ChangelogEntry[] = CHANGELOG): ChangelogEntry[] {
  return log
    .filter((e) => compareVersions(e.version, to) <= 0 && (from === null ? e.version === to : compareVersions(e.version, from) > 0))
    .sort((a, b) => compareVersions(b.version, a.version))
}

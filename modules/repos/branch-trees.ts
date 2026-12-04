import type { RepoSnapshot, TreeSnap } from './snapshot-types'
import { isDriveName, treeFolderName } from './names'

/**
 * Which branches get a folder of their own next to the default branch's
 * (plan/github-drive-branches.md): every non-default branch with a commit in
 * the last MIRROR_DAYS, the most recently committed first, at most
 * MAX_BRANCH_TREES. Plain bookkeeping over dates and names; no meaning.
 */

export const MAX_BRANCH_TREES = 10
/** The same line Branches.md draws between lively and quiet branches. */
export const MIRROR_DAYS = 90

/** Names the repo folder already holds besides the branch folders (render.ts GENERATED_FILES). */
const PAGE_NAMES = ['Overview.md', 'Branches.md', 'Pull requests.md', 'Activity.md']

export type MirroredBranch = { branch: string; headSha: string; key: string; folderName: string }

/** A branch tree's folder key: the branch name URL-encoded, so `feat` and `feat/x` never share a key prefix. */
export const branchTreeKey = (repoId: number, branch: string) => `repo:${repoId}/branch/${encodeURIComponent(branch)}`

/** The branch trees a stored snapshot carries (none before branch folders existed). */
export function branchTreesOf(s: RepoSnapshot | null): Record<string, TreeSnap> {
  return s?.branchTrees ?? {}
}

export function mirroredBranches(s: Pick<RepoSnapshot, 'takenAt' | 'repo' | 'branches'>): MirroredBranch[] {
  const since = new Date(new Date(s.takenAt).getTime() - MIRROR_DAYS * 86_400_000).toISOString()
  const picked = s.branches
    .filter((b) => b.name !== s.repo.defaultBranch && b.lastCommit !== null && b.lastCommit.date >= since)
    .sort((a, b) => b.lastCommit!.date.localeCompare(a.lastCommit!.date) || a.name.localeCompare(b.name))
    .slice(0, MAX_BRANCH_TREES)
  // Folder names are settled in name order, so which of two clashing branches keeps its folder never flips with activity.
  const taken = new Set([treeFolderName(s.repo.defaultBranch), ...PAGE_NAMES])
  const named = new Map<string, string>()
  for (const b of [...picked].sort((x, y) => x.name.localeCompare(y.name))) {
    const name = b.name.replaceAll('/', '-')
    if (!isDriveName(name) || taken.has(name)) continue
    taken.add(name)
    named.set(b.name, name)
  }
  return picked
    .filter((b) => named.has(b.name))
    .map((b) => ({ branch: b.name, headSha: b.headSha, key: branchTreeKey(s.repo.id, b.name), folderName: named.get(b.name)! }))
}

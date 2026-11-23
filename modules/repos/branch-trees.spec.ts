import type { BranchSnap, RepoSnapshot } from './snapshot-types'
import { describe, expect, it } from 'vitest'
import { branchTreeKey, MAX_BRANCH_TREES, mirroredBranches } from './branch-trees'

const takenAt = '2026-11-12T14:00:00.000Z'
const repo = { id: 7, defaultBranch: 'main' } as RepoSnapshot['repo']
const branch = (name: string, date: string | null): BranchSnap => ({
  name,
  headSha: name.padEnd(40, '0'),
  lastCommit: date === null ? null : { sha: 'x', subject: 's', authorName: 'a', authorLogin: null, date, htmlUrl: 'u' },
  recent: [],
  aheadBy: null,
  behindBy: null,
})
const names = (bs: BranchSnap[]) => mirroredBranches({ takenAt, repo, branches: bs }).map((m) => m.branch)

describe('mirroredBranches (plan/github-drive-branches.md)', () => {
  it('every non-default branch with a commit in the last 90 days, never the default or a quiet one', () => {
    expect(
      names([branch('main', '2026-11-12T00:00:00Z'), branch('feature/cart', '2026-11-10T00:00:00Z'), branch('old/spike', '2026-05-01T00:00:00Z'), branch('empty', null)]),
    ).toEqual(['feature/cart'])
  })

  it(`at most ${MAX_BRANCH_TREES}, the most recently committed first`, () => {
    const bs = Array.from({ length: 14 }, (_, i) => branch(`b${String(i).padStart(2, '0')}`, `2026-11-${String(i + 1).padStart(2, '0')}T00:00:00Z`))
    expect(names(bs)).toEqual(['b13', 'b12', 'b11', 'b10', 'b09', 'b08', 'b07', 'b06', 'b05', 'b04'])
  })

  it('folder names: / becomes -, and a name that clashes with main/, a page or an earlier branch (by name), or one Drive refuses, gets no folder', () => {
    const out = mirroredBranches({
      takenAt,
      repo,
      branches: [
        branch('main', '2026-11-12T00:00:00Z'),
        branch('release/2.x', '2026-11-11T00:00:00Z'),
        branch('release-2.x', '2026-11-11T00:00:00Z'),
        branch('Overview.md', '2026-11-11T00:00:00Z'),
        branch(' padded', '2026-11-11T00:00:00Z'),
      ],
    })
    expect(out.map((m) => [m.branch, m.folderName])).toEqual([['release-2.x', 'release-2.x']])
  })

  it('keys never put a / inside the branch part, so feat and feat/x never share a prefix', () => {
    expect(branchTreeKey(7, 'feat')).toBe('repo:7/branch/feat')
    expect(branchTreeKey(7, 'feat/x')).toBe('repo:7/branch/feat%2Fx')
    expect(branchTreeKey(7, 'feat/x').startsWith(`${branchTreeKey(7, 'feat')}/`)).toBe(false)
  })
})

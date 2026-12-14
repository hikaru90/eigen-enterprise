import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PATHS } from './paths.ts'
import { checkSourceWrite, commitSource, fetchSource, grepSource, SOURCE_PROBLEM, SourceWriteError } from './sources.ts'
import { RealSystem } from './system.ts'

/**
 * The write side of a source against real git: a bare "GitHub" origin on disk, reached through an
 * https url that git rewrites to it (insteadOf), ee's mirror, scratch dir and node runtime under a temp root.
 */
const URL = 'https://github.com/t/site'
const AUTHOR = { name: 'eigenEnterprise', email: 'ee@os.example.com' }
const PERSON = { name: 'Ada Lovelace', email: 'ada@example.com' }
const saved = { company: PATHS.company, sourcesTmp: PATHS.sourcesTmp, runtimes: PATHS.runtimes }
const savedEnv = { count: process.env.GIT_CONFIG_COUNT, key: process.env.GIT_CONFIG_KEY_0, value: process.env.GIT_CONFIG_VALUE_0 }

let dir: string
let origin: string
let work: string
const sys = new RealSystem()
const gitEnv = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { env: gitEnv, encoding: 'utf8' }).trim()

function seed(files: Record<string, string>, message: string, executable: string[] = []) {
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(join(work, p, '..'), { recursive: true })
    writeFileSync(join(work, p), c)
  }
  git(work, 'add', '-A')
  for (const p of executable) git(work, 'update-index', '--chmod=+x', p)
  git(work, 'commit', '-q', '-m', message)
  git(work, 'push', '-q', origin, 'HEAD:refs/heads/main')
}

const input = { name: 'gh-site', url: URL, ref: 'main' }
const ROOT_FILES = {
  'package.json': JSON.stringify({ name: 'site', type: 'module' }),
  'src/lib/content/features.js': "export const features = [{ title: 'Fast search', body: 'Find anything' }]\n",
  'src/lib/content/search.js': "export const search = { title: 'Fast search' }\n",
  'src/data.json': '{"title":"Fast search"}\n',
  'scripts/run.sh': '#!/bin/sh\necho Fast search\n',
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ee-src-write-'))
  origin = join(dir, 'origin.git')
  work = join(dir, 'work')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin])
  execFileSync('git', ['init', '-q', '-b', 'main', work])
  Object.assign(PATHS as Record<string, string>, {
    company: join(dir, 'company'),
    sourcesTmp: join(dir, 'sources-tmp'),
    runtimes: join(dir, 'runtimes'),
  })
  mkdirSync(join(dir, 'company', 'sources'), { recursive: true })
  mkdirSync(join(dir, 'runtimes', 'node-22', 'bin'), { recursive: true })
  symlinkSync(process.execPath, join(dir, 'runtimes', 'node-22', 'bin', 'node'))
  process.env.GIT_CONFIG_COUNT = '1'
  process.env.GIT_CONFIG_KEY_0 = `url.${origin}.insteadOf`
  process.env.GIT_CONFIG_VALUE_0 = URL
  seed(ROOT_FILES, 'one', ['scripts/run.sh'])
})

afterEach(() => {
  Object.assign(PATHS as Record<string, string>, saved)
  for (const [k, v] of [['GIT_CONFIG_COUNT', savedEnv.count], ['GIT_CONFIG_KEY_0', savedEnv.key], ['GIT_CONFIG_VALUE_0', savedEnv.value]] as const) {
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
  rmSync(dir, { recursive: true, force: true })
})

const refused = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as SourceWriteError)

describe('grepSource against real git', () => {
  it('finds each exact text in the tree at the rev, most matches first, case-sensitive', async () => {
    const rev = await fetchSource(sys, input)
    const out = await grepSource(sys, 'gh-site', rev, ['Fast search', 'Find anything', 'fast search', 'not there'])
    expect(out.files).toEqual([
      { path: 'src/lib/content/features.js', matches: ['Fast search', 'Find anything'] },
      { path: 'scripts/run.sh', matches: ['Fast search'] },
      { path: 'src/data.json', matches: ['Fast search'] },
      { path: 'src/lib/content/search.js', matches: ['Fast search'] },
    ])
  })
})

describe('commitSource against real git', () => {
  it('commits onto the base without a working tree, pushes it, moves the mirror; author + co-author trailer, modes kept', async () => {
    const base = await fetchSource(sys, input)
    const { commit } = await commitSource(sys, {
      ...input,
      base,
      files: [
        { path: 'src/lib/content/features.js', content: "export const features = [{ title: 'Faster search', body: 'Find anything' }]\n" },
        { path: 'scripts/run.sh', content: '#!/bin/sh\necho Faster search\n' },
        { path: 'docs/new.md', content: '# New\n' },
      ],
      message: 'SEO: retitle the search feature',
      author: AUTHOR,
      coAuthor: PERSON,
    })
    expect(commit).toMatch(/^[0-9a-f]{40}$/)
    expect(git(origin, 'rev-parse', 'refs/heads/main')).toBe(commit)
    expect(git(origin, 'rev-parse', `${commit}^`)).toBe(base)
    expect(git(origin, 'log', '-1', '--format=%an <%ae>|%cn <%ce>', commit)).toBe('eigenEnterprise <ee@os.example.com>|eigenEnterprise <ee@os.example.com>')
    expect(git(origin, 'log', '-1', '--format=%B', commit)).toBe('SEO: retitle the search feature\n\nCo-authored-by: Ada Lovelace <ada@example.com>')
    expect(git(origin, 'show', `${commit}:src/lib/content/features.js`)).toContain('Faster search')
    expect(git(origin, 'show', `${commit}:docs/new.md`)).toBe('# New')
    expect(git(origin, 'ls-tree', commit, '--', 'scripts/run.sh').split(/\s/)[0]).toBe('100755')
    expect(git(origin, 'ls-tree', commit, '--', 'docs/new.md').split(/\s/)[0]).toBe('100644')
    // Only the three files changed.
    expect(git(origin, 'diff', '--name-only', base, commit).split('\n').sort()).toEqual(['docs/new.md', 'scripts/run.sh', 'src/lib/content/features.js'])
    expect(git(join(PATHS.company, 'sources', 'gh-site.git'), 'rev-parse', 'refs/remotes/origin/main')).toBe(commit)
    // The scratch dir (temp index, syntax copies) is gone.
    expect(execFileSync('ls', [PATHS.sourcesTmp], { encoding: 'utf8' }).trim()).toBe('')
  })

  it('refuses a base that is not the mirror’s branch any more (stale): nothing is pushed', async () => {
    const base = await fetchSource(sys, input)
    seed({ 'other.txt': 'x' }, 'two')
    const moved = await fetchSource(sys, input)
    const err = await refused(commitSource(sys, { ...input, base, files: [{ path: 'a.txt', content: 'a' }], message: 'm', author: AUTHOR }))
    expect(err).toBeInstanceOf(SourceWriteError)
    expect(err).toMatchObject({ status: 409, type: SOURCE_PROBLEM.stale })
    expect(git(origin, 'rev-parse', 'refs/heads/main')).toBe(moved)
  })

  it('a push that is not a fast-forward (the branch moved on GitHub since the fetch) is rejected, never forced; the mirror stays', async () => {
    const base = await fetchSource(sys, input)
    seed({ 'other.txt': 'x' }, 'someone else')
    const theirs = git(origin, 'rev-parse', 'refs/heads/main')
    const err = await refused(commitSource(sys, { ...input, base, files: [{ path: 'a.txt', content: 'a' }], message: 'm', author: AUTHOR }))
    expect(err).toMatchObject({ status: 409, type: SOURCE_PROBLEM.pushRejected })
    expect(git(origin, 'rev-parse', 'refs/heads/main')).toBe(theirs)
    expect(git(join(PATHS.company, 'sources', 'gh-site.git'), 'rev-parse', 'refs/remotes/origin/main')).toBe(base)
  })

  it('checks syntax first: a .js under "type": "module" parses as ESM, a broken one or bad JSON refuses 422 and nothing is pushed', async () => {
    const base = await fetchSource(sys, input)
    const broken = await refused(
      commitSource(sys, { ...input, base, files: [{ path: 'src/lib/content/features.js', content: 'export const features = [{ title: "x" }\n' }], message: 'm', author: AUTHOR }),
    )
    expect(broken).toMatchObject({ status: 422, type: SOURCE_PROBLEM.syntax })
    expect(broken!.message).toContain('src/lib/content/features.js')
    expect(broken!.message).not.toContain(PATHS.sourcesTmp)
    const json = await refused(commitSource(sys, { ...input, base, files: [{ path: 'src/data.json', content: '{"title":' }], message: 'm', author: AUTHOR }))
    expect(json).toMatchObject({ status: 422, type: SOURCE_PROBLEM.syntax })
    // A .js file with ESM syntax but no "type": "module" above it is CommonJS to node: it does not parse.
    const cjs = await refused(
      commitSource(sys, { ...input, base, files: [{ path: 'src/data.json', content: '{}' }, { path: 'package.json', content: '{"name":"site"}' }, { path: 'src/x.js', content: 'export const x = 1\n' }], message: 'm', author: AUTHOR }),
    )
    expect(cjs).toMatchObject({ status: 422, type: SOURCE_PROBLEM.syntax })
    expect(git(origin, 'rev-parse', 'refs/heads/main')).toBe(base)
  })

  it('refuses a change that changes nothing, a path twice, and a path outside the repo', async () => {
    const base = await fetchSource(sys, input)
    const same = await refused(commitSource(sys, { ...input, base, files: [{ path: 'src/data.json', content: '{"title":"Fast search"}\n' }], message: 'm', author: AUTHOR }))
    expect(same).toMatchObject({ status: 400, type: SOURCE_PROBLEM.invalid })
    const twice = await refused(commitSource(sys, { ...input, base, files: [{ path: 'a.txt', content: 'a' }, { path: 'a.txt', content: 'b' }], message: 'm', author: AUTHOR }))
    expect(twice).toMatchObject({ status: 400, type: SOURCE_PROBLEM.invalid })
    await expect(commitSource(sys, { ...input, base, files: [{ path: '../x', content: 'a' }], message: 'm', author: AUTHOR })).rejects.toThrow(/plain path inside the repo/)
    expect(git(origin, 'rev-parse', 'refs/heads/main')).toBe(base)
  })
})

describe('checkSourceWrite against real git', () => {
  it('a dry-run push of the head to the branch succeeds where ee may write, and changes nothing', async () => {
    const base = await fetchSource(sys, input)
    expect(await checkSourceWrite(sys, input)).toEqual({ ok: true, message: null, denied: false })
    expect(git(origin, 'rev-parse', 'refs/heads/main')).toBe(base)
  })
})

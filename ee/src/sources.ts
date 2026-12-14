import { randomBytes } from 'node:crypto'
import { loadDeployKey, withDeployKey } from './deploy-keys.ts'
import { PATHS } from './paths.ts'
import type { SecretStore } from './secret-store.ts'
import { mustRun, type RunResult, type System } from './system.ts'

/**
 * Local git mirrors (D12): ee builds only from local git. A source provider
 * (the GitHub module) asks ee to fetch, either over https (public, or with a
 * short-lived token used for that one fetch via an http.extraHeader, never
 * written to disk) or over ssh with a deploy key ee holds sealed (written to a
 * 0600 temp file for that one fetch, pinned GitHub host keys).
 */
export type FetchInput = { name: string; url: string; ref: string; token?: string; deployKeyId?: string }

/** How ee reaches the remote: the url plus at most one credential (a short-lived token or a deploy key id). */
export type RemoteInput = { url: string; token?: string; deployKeyId?: string }

const SSH_URL = /^git@github\.com:([A-Za-z0-9-]+\/[A-Za-z0-9_.-]+)\.git$/

/** One git call against the remote, authenticated as the input says; `env` is added for that call. */
type RemoteGit = (args: string[], opts: { timeoutMs: number; env?: Record<string, string> }) => Promise<RunResult>

/**
 * The remote side of a fetch or a push, authenticated exactly one way: a deploy key ee holds (ssh,
 * pinned host keys, the key in a 0600 temp file for that one call), a token (https, an
 * http.extraHeader for that one call, never written to disk), or nothing (public https).
 */
function remoteGit(sys: System, i: RemoteInput, keys?: Pick<SecretStore, 'all'>): RemoteGit {
  if (i.deployKeyId !== undefined) {
    if (i.token !== undefined) throw new Error('a remote call uses either a token or a deploy key, not both')
    const m = SSH_URL.exec(i.url)
    if (!m) throw new Error(`a deploy-key call needs git@github.com:owner/repo.git, got ${i.url}`)
    if (!keys) throw new Error('a deploy-key call needs the secret store')
    const key = loadDeployKey(keys, i.deployKeyId, m[1]!)
    return (args, opts) => withDeployKey(sys, key, (env) => sys.run('git', args, { env: { ...opts.env, ...env }, timeoutMs: opts.timeoutMs }))
  }
  if (!i.url.startsWith('https://')) throw new Error(`an https call needs an https:// url, got ${i.url}`)
  const auth = i.token
    ? ['-c', `http.extraHeader=Authorization: Basic ${Buffer.from(`x-access-token:${i.token}`).toString('base64')}`]
    : []
  return (args, opts) => sys.run('git', [...auth, ...args], { timeoutMs: opts.timeoutMs, ...(opts.env ? { env: opts.env } : {}) })
}

/** Never echo an auth header back. */
const redactAuth = (text: string) => text.replace(/Authorization: Basic [A-Za-z0-9+/=]+/g, 'Authorization: [redacted]')

export async function fetchSource(sys: System, i: FetchInput, keys?: Pick<SecretStore, 'all'>): Promise<string> {
  const mirror = `${PATHS.company}/sources/${i.name}.git`
  // No --prune: with one explicit refspec and a URL (not a named remote), git
  // prunes the very ref it fetches on every second run, leaving the mirror
  // without the branch (deploys failed "unknown revision" every other time).
  const fetchArgs = ['-C', mirror, 'fetch', '--quiet', '--no-tags', i.url, `+${i.ref}:refs/remotes/origin/${i.ref}`]
  const remote = remoteGit(sys, i, keys)

  if (!(await sys.exists(mirror))) {
    await mustRun(sys, 'git', ['init', '-q', '--bare', mirror])
  }
  const r = await remote(fetchArgs, { timeoutMs: 300_000 })
  if (r.code !== 0) {
    const detail = redactAuth(r.stderr || r.stdout)
    throw new Error(`git fetch ${i.url} ${i.ref} failed: ${detail.trim().slice(-1000)}`)
  }
  return (await mustRun(sys, 'git', ['-C', mirror, 'rev-parse', `refs/remotes/origin/${i.ref}`])).trim()
}

/**
 * Bounded reads of a mirror at a pinned rev (for the dashboard's build-form
 * suggestion): a file list and single text files. Private repos are only
 * readable here, since the deploy keys live in ee. Never the network.
 */
export class SourceReadError extends Error {
  constructor(
    readonly status: 400 | 404 | 413 | 415,
    message: string,
  ) {
    super(message)
  }
}

export const TREE_MAX_DEPTH = 4
export const TREE_MAX_ENTRIES = 2000
export const FILE_MAX_BYTES = 64 * 1024
/** The most a caller may ask GET /v1/sources/file for (`max`), and the most one committed file may hold. */
export const FILE_READ_MAX_BYTES = 512 * 1024

export type TreeEntry = { path: string; type: 'blob' | 'tree'; size: number | null }

async function mirrorPath(sys: System, name: string): Promise<string> {
  const mirror = `${PATHS.company}/sources/${name}.git`
  if (!(await sys.exists(mirror))) throw new SourceReadError(404, `no mirror ${name}`)
  return mirror
}

/** One `ls-tree --long` line: "<mode> <type> <sha> <size>\t<path>". */
function parseLong(line: string): { mode: string; type: string; size: number | null; path: string } | null {
  const tab = line.indexOf('\t')
  if (tab < 0) return null
  const [mode, type, , size] = line.slice(0, tab).trim().split(/\s+/)
  if (!mode || !type) return null
  return { mode, type, size: size === undefined || size === '-' ? null : Number(size), path: line.slice(tab + 1) }
}

export async function readTree(sys: System, name: string, rev: string, depth: number): Promise<{ entries: TreeEntry[]; truncated: boolean }> {
  const mirror = await mirrorPath(sys, name)
  const out = await mustRun(sys, 'git', ['-C', mirror, 'ls-tree', '-r', '-t', '--long', '--full-tree', rev])
  const entries: TreeEntry[] = []
  let truncated = false
  for (const line of out.split('\n')) {
    const e = parseLong(line)
    if (!e || (e.type !== 'blob' && e.type !== 'tree')) continue
    if (e.path.split('/').length > depth) continue
    if (entries.length >= TREE_MAX_ENTRIES) {
      truncated = true
      break
    }
    entries.push({ path: e.path, type: e.type, size: e.type === 'blob' ? e.size : null })
  }
  return { entries, truncated }
}

/** Repo-relative, no traversal, no .git, no absolute or backslash paths. */
export function safeRepoPath(path: string): string {
  const segments = path.split('/')
  const bad =
    path.length === 0 ||
    path.length > 400 ||
    path.includes('\\') ||
    path.includes('\0') ||
    segments.some((s) => s === '' || s === '.' || s === '..' || s === '.git')
  if (bad) throw new SourceReadError(400, `path must be a plain path inside the repo, got ${JSON.stringify(path)}`)
  return path
}

export async function readRepoFile(
  sys: System,
  name: string,
  rev: string,
  rawPath: string,
  max: number = FILE_MAX_BYTES,
): Promise<{ path: string; size: number; content: string }> {
  if (!Number.isInteger(max) || max < 1 || max > FILE_READ_MAX_BYTES) throw new SourceReadError(400, `max must be 1..${FILE_READ_MAX_BYTES} bytes, got ${max}`)
  const path = safeRepoPath(rawPath)
  const mirror = await mirrorPath(sys, name)
  const e = parseLong((await mustRun(sys, 'git', ['-C', mirror, 'ls-tree', '--long', rev, '--', path])).split('\n')[0] ?? '')
  if (!e || e.path !== path) throw new SourceReadError(404, `no file ${path} at ${rev.slice(0, 12)}`)
  if (e.type !== 'blob' || e.mode === '120000') throw new SourceReadError(415, `${path} is not a regular file`)
  if (e.size === null || e.size > max) throw new SourceReadError(413, `${path} is larger than ${max} bytes`)
  const content = await mustRun(sys, 'git', ['-C', mirror, 'cat-file', 'blob', `${rev}:${path}`])
  if (content.includes('\0')) throw new SourceReadError(415, `${path} is not a text file`)
  return { path, size: e.size, content }
}

// ── Writing to a source (plan: SEO "Apply"): grep, commit + push, write check ──────────────────────

/**
 * ee's problem types for a source write, so the caller tells the classes apart structurally
 * (the core's ee client and the SDK name the same strings: SOURCE_PROBLEM).
 */
export const SOURCE_PROBLEM = {
  /** The mirror's branch is not the `base` the change was made against (someone pushed meanwhile): 409. */
  stale: 'urn:ee:source_stale',
  /** A changed file does not parse (node --check, JSON.parse): 422. */
  syntax: 'urn:ee:source_syntax',
  /** The remote refused the credential write access (read-only deploy key, App without contents:write): 403. */
  pushDenied: 'urn:ee:push_denied',
  /** The remote's own rules refused the push (e.g. a protected branch): 403. */
  pushRefused: 'urn:ee:push_refused',
  /** Not a fast-forward: the branch moved on the remote since the fetch: 409. */
  pushRejected: 'urn:ee:push_rejected',
  /** The push failed for another reason (network, remote down): 502. */
  pushFailed: 'urn:ee:push_failed',
  /** The change is malformed (duplicate path, nothing changes, a path that is not a regular file): 400. */
  invalid: 'urn:ee:source_invalid',
} as const

export class SourceWriteError extends Error {
  constructor(
    readonly status: 400 | 403 | 409 | 413 | 415 | 422 | 502,
    readonly type: (typeof SOURCE_PROBLEM)[keyof typeof SOURCE_PROBLEM],
    message: string,
  ) {
    super(message)
  }
}

export const GREP_MAX_TEXTS = 10
export const GREP_TEXT_MAX = 300
export const GREP_MAX_FILES = 20
export type GrepFile = { path: string; matches: string[] }

/**
 * Exact, case-sensitive fixed-string search of the whole tree at `rev` (git grep -F on the bare
 * mirror, text files only): the files holding at least one of `texts`, with which ones, most matches
 * first, at most GREP_MAX_FILES. Never the network.
 */
export async function grepSource(sys: System, name: string, rev: string, texts: string[]): Promise<{ files: GrepFile[] }> {
  if (texts.length < 1 || texts.length > GREP_MAX_TEXTS) throw new SourceReadError(400, `give 1..${GREP_MAX_TEXTS} texts, got ${texts.length}`)
  for (const t of texts) {
    // git grep is line-based and splits a pattern at newlines into several patterns.
    if (t.length < 1 || t.length > GREP_TEXT_MAX || /[\n\r\0]/.test(t)) {
      throw new SourceReadError(400, `each text is one line of 1..${GREP_TEXT_MAX} characters, got ${JSON.stringify(t.slice(0, 40))}`)
    }
  }
  const mirror = await mirrorPath(sys, name)
  const byPath = new Map<string, string[]>()
  for (const text of new Set(texts)) {
    const r = await sys.run('git', ['-C', mirror, 'grep', '-F', '-I', '-l', '-z', '-e', text, rev])
    if (r.code === 1) continue // no file holds it
    if (r.code !== 0) throw new Error(`git grep in ${name} at ${rev.slice(0, 12)} failed (exit ${r.code}): ${(r.stderr || r.stdout).trim().slice(-500)}`)
    for (const entry of r.stdout.split('\0')) {
      if (!entry) continue
      // With a rev, git names each file "<rev>:<path>".
      const path = entry.startsWith(`${rev}:`) ? entry.slice(rev.length + 1) : entry
      byPath.set(path, [...(byPath.get(path) ?? []), text])
    }
  }
  const files = [...byPath.entries()]
    .map(([path, matches]) => ({ path, matches }))
    .sort((a, b) => b.matches.length - a.matches.length || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .slice(0, GREP_MAX_FILES)
  return { files }
}

export type GitPerson = { name: string; email: string }
export type CommitInput = RemoteInput & {
  name: string
  ref: string
  /** The rev the change was made against: the mirror's branch must still be exactly this. */
  base: string
  files: Array<{ path: string; content: string }>
  message: string
  author: GitPerson
  /** The person who asked for it: a `Co-authored-by:` trailer. */
  coAuthor?: GitPerson
}

export const COMMIT_MAX_FILES = 10

type PushOutcome = { kind: 'ok' } | { kind: 'denied' | 'refused' | 'rejected' | 'failed'; message: string }

/**
 * Error classes of a push, from git's exit status, its --porcelain ref line and the remote's stderr
 * (an error-class mapping, never meaning): GitHub answers a read-only deploy key with "The key you
 * are authenticating with has been marked as read only", an App token without contents:write with
 * HTTP 403, and a push without any credential cannot read a username.
 */
const NO_WRITE_ACCESS = [
  /marked as read only/i,
  /The requested URL returned error: 403/,
  /Permission to \S+ denied/,
  /Permission denied \(publickey\)/,
  /Write access to repository not granted/i,
  /could not read Username/i,
]

function pushOutcome(r: RunResult): PushOutcome {
  const message = redactAuth(`${r.stderr}\n${r.stdout}`).trim().slice(-1000)
  // --porcelain: "<flag>\t<from>:<to>\t<summary>" per ref; flag "!" = this ref was not updated.
  const refLine = r.stdout.split('\n').find((l) => /^[ +\-*=!]\t/.test(l))
  if (refLine?.startsWith('!')) {
    const summary = refLine.split('\t')[2] ?? ''
    if (summary.startsWith('[rejected]')) return { kind: 'rejected', message }
    return { kind: 'refused', message }
  }
  if (r.code === 0) return { kind: 'ok' }
  if (NO_WRITE_ACCESS.some((re) => re.test(r.stderr))) return { kind: 'denied', message }
  return { kind: 'failed', message }
}

async function mirrorHead(sys: System, mirror: string, ref: string): Promise<string | null> {
  const r = await sys.run('git', ['-C', mirror, 'rev-parse', '--verify', '--quiet', `refs/remotes/origin/${ref}^{commit}`])
  return r.code === 0 ? r.stdout.trim() : null
}

/** The node ee itself runs on (the box's node-22 runtime): `node --check` parses, never runs, a file. */
const syntaxNode = () => `${PATHS.runtimes}/node-22/bin/node`

/** A file's content at `rev`, or null when the path holds no file there. */
async function blobAt(sys: System, mirror: string, rev: string, path: string): Promise<string | null> {
  const e = parseLong((await mustRun(sys, 'git', ['-C', mirror, 'ls-tree', '--long', rev, '--', path])).split('\n')[0] ?? '')
  if (!e || e.path !== path || e.type !== 'blob') return null
  return mustRun(sys, 'git', ['-C', mirror, 'cat-file', 'blob', `${rev}:${path}`])
}

/**
 * Node's own rule for a .js file: the "type" of the nearest package.json above it (as the commit
 * would leave it), "commonjs" when there is none.
 */
async function moduleTypeOf(sys: System, mirror: string, base: string, path: string, changed: Map<string, string>): Promise<'module' | 'commonjs'> {
  const parts = path.split('/').slice(0, -1)
  for (let n = parts.length; n >= 0; n--) {
    const pj = [...parts.slice(0, n), 'package.json'].join('/')
    const raw = changed.get(pj) ?? (await blobAt(sys, mirror, base, pj))
    if (raw === null) continue
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch (err) {
      throw new SourceWriteError(422, SOURCE_PROBLEM.syntax, `${pj} is not valid JSON (${(err as Error).message}), so ${path} cannot be checked`)
    }
    return (parsed as { type?: unknown } | null)?.type === 'module' ? 'module' : 'commonjs'
  }
  return 'commonjs'
}

/** .js/.mjs/.cjs through `node --check` (a copy in ee's scratch dir), .json through JSON.parse; other files unchecked. */
async function checkSyntax(sys: System, mirror: string, i: CommitInput, tmp: string): Promise<void> {
  const changed = new Map(i.files.map((f) => [f.path, f.content]))
  for (const [n, f] of i.files.entries()) {
    const ext = /\.([A-Za-z0-9]+)$/.exec(f.path)?.[1]?.toLowerCase()
    if (ext === 'json') {
      try {
        JSON.parse(f.content)
      } catch (err) {
        throw new SourceWriteError(422, SOURCE_PROBLEM.syntax, `${f.path} is not valid JSON: ${(err as Error).message}`)
      }
      continue
    }
    if (ext !== 'js' && ext !== 'mjs' && ext !== 'cjs') continue
    const as = ext === 'js' ? ((await moduleTypeOf(sys, mirror, i.base, f.path, changed)) === 'module' ? 'mjs' : 'cjs') : ext
    const copy = `${tmp}/check-${n}.${as}`
    await sys.writeFile(copy, f.content, 0o600)
    const r = await sys.run(syntaxNode(), ['--check', copy], { timeoutMs: 60_000 })
    if (r.code !== 0) {
      const detail = r.stderr
        .split('\n')
        .filter((l) => !/^\s+at /.test(l) && !/^Node\.js v/.test(l))
        .join('\n')
        .split(copy)
        .join(f.path)
        .trim()
        .slice(0, 1000)
      throw new SourceWriteError(422, SOURCE_PROBLEM.syntax, `${f.path} does not parse: ${detail}`)
    }
  }
}

/**
 * Commit files onto `base` in the bare mirror, with no working tree (a temp GIT_INDEX_FILE:
 * read-tree, hash-object -w, update-index --cacheinfo, write-tree, commit-tree), then push it to the
 * branch (never forced, authenticated exactly as fetchSource is) and move the mirror's branch to it.
 * Nothing is pushed when the base moved, a path is not a plain file in the repo, or a file does not parse.
 * The caller holds ee.exclusive (a fetch can't move the mirror in between).
 */
export async function commitSource(sys: System, i: CommitInput, keys?: Pick<SecretStore, 'all'>): Promise<{ commit: string }> {
  if (i.files.length < 1 || i.files.length > COMMIT_MAX_FILES) {
    throw new SourceWriteError(400, SOURCE_PROBLEM.invalid, `a commit changes 1..${COMMIT_MAX_FILES} files, got ${i.files.length}`)
  }
  const paths = i.files.map((f) => safeRepoPath(f.path))
  const dup = paths.find((p, n) => paths.indexOf(p) !== n)
  if (dup) throw new SourceWriteError(400, SOURCE_PROBLEM.invalid, `${dup} is changed twice in one commit`)
  for (const f of i.files) {
    if (Buffer.byteLength(f.content) > FILE_READ_MAX_BYTES) throw new SourceWriteError(413, SOURCE_PROBLEM.invalid, `${f.path} is larger than ${FILE_READ_MAX_BYTES} bytes`)
  }
  const remote = remoteGit(sys, i, keys)
  const mirror = await mirrorPath(sys, i.name)
  const head = await mirrorHead(sys, mirror, i.ref)
  if (head !== i.base) {
    throw new SourceWriteError(409, SOURCE_PROBLEM.stale, `${i.ref} is at ${head?.slice(0, 12) ?? 'nothing'} in the mirror, not ${i.base.slice(0, 12)}; fetch it and make the change again`)
  }
  // A changed file keeps its mode; a new one is a plain 100644 file. Symlinks, submodules, folders: refused.
  const modes: string[] = []
  for (const path of paths) {
    const e = parseLong((await mustRun(sys, 'git', ['-C', mirror, 'ls-tree', '--long', i.base, '--', path])).split('\n')[0] ?? '')
    if (!e || e.path !== path) {
      modes.push('100644')
      continue
    }
    if (e.type !== 'blob' || (e.mode !== '100644' && e.mode !== '100755')) {
      throw new SourceWriteError(415, SOURCE_PROBLEM.invalid, `${path} is not a regular file in the repo`)
    }
    modes.push(e.mode)
  }

  const tmp = `${PATHS.sourcesTmp}/commit-${randomBytes(8).toString('hex')}`
  await sys.mkdirp(tmp, 0o700)
  try {
    await checkSyntax(sys, mirror, i, tmp)
    const index = { GIT_INDEX_FILE: `${tmp}/index` }
    await mustRun(sys, 'git', ['-C', mirror, 'read-tree', i.base], { env: index })
    for (const [n, f] of i.files.entries()) {
      const sha = (await mustRun(sys, 'git', ['-C', mirror, 'hash-object', '-w', '--no-filters', '--stdin'], { input: f.content })).trim()
      await mustRun(sys, 'git', ['-C', mirror, 'update-index', '--add', '--cacheinfo', `${modes[n]},${sha},${paths[n]}`], { env: index })
    }
    const tree = (await mustRun(sys, 'git', ['-C', mirror, 'write-tree'], { env: index })).trim()
    const baseTree = (await mustRun(sys, 'git', ['-C', mirror, 'rev-parse', `${i.base}^{tree}`])).trim()
    if (tree === baseTree) throw new SourceWriteError(400, SOURCE_PROBLEM.invalid, 'the change leaves every file as it is; there is nothing to commit')
    const message = i.coAuthor ? `${i.message.trim()}\n\nCo-authored-by: ${i.coAuthor.name} <${i.coAuthor.email}>\n` : `${i.message.trim()}\n`
    const who = {
      GIT_AUTHOR_NAME: i.author.name,
      GIT_AUTHOR_EMAIL: i.author.email,
      GIT_COMMITTER_NAME: i.author.name,
      GIT_COMMITTER_EMAIL: i.author.email,
    }
    const commit = (await mustRun(sys, 'git', ['-C', mirror, 'commit-tree', tree, '-p', i.base, '-F', '-'], { input: message, env: who })).trim()

    const pushed = pushOutcome(
      await remote(['-C', mirror, 'push', '--porcelain', i.url, `${commit}:refs/heads/${i.ref}`], { timeoutMs: 300_000, env: { GIT_TERMINAL_PROMPT: '0' } }),
    )
    if (pushed.kind === 'denied') throw new SourceWriteError(403, SOURCE_PROBLEM.pushDenied, `the remote refused write access to ${i.ref}: ${pushed.message}`)
    if (pushed.kind === 'refused') throw new SourceWriteError(403, SOURCE_PROBLEM.pushRefused, `the remote refused the push to ${i.ref}: ${pushed.message}`)
    if (pushed.kind === 'rejected') throw new SourceWriteError(409, SOURCE_PROBLEM.pushRejected, `${i.ref} moved on the remote since the fetch: ${pushed.message}`)
    if (pushed.kind === 'failed') throw new SourceWriteError(502, SOURCE_PROBLEM.pushFailed, `git push to ${i.ref} failed: ${pushed.message}`)
    // The mirror follows the remote (only from the base it was at).
    await mustRun(sys, 'git', ['-C', mirror, 'update-ref', `refs/remotes/origin/${i.ref}`, commit, i.base])
    return { commit }
  } finally {
    await sys.remove(tmp)
  }
}

export type WriteCheck = { ok: boolean; message: string | null; denied: boolean }

/**
 * Can ee write to the branch? A no-op dry-run push of the mirror's head of the branch to the branch
 * (git push --dry-run, authenticated as a push is). `denied` = the credential lacks write access.
 */
export async function checkSourceWrite(sys: System, i: RemoteInput & { name: string; ref: string }, keys?: Pick<SecretStore, 'all'>): Promise<WriteCheck> {
  const remote = remoteGit(sys, i, keys)
  const mirror = await mirrorPath(sys, i.name)
  const head = await mirrorHead(sys, mirror, i.ref)
  if (head === null) throw new SourceWriteError(409, SOURCE_PROBLEM.stale, `the mirror ${i.name} has no ${i.ref}; fetch it first`)
  const out = pushOutcome(
    await remote(['-C', mirror, 'push', '--dry-run', '--porcelain', i.url, `${head}:refs/heads/${i.ref}`], { timeoutMs: 120_000, env: { GIT_TERMINAL_PROMPT: '0' } }),
  )
  if (out.kind === 'ok') return { ok: true, message: null, denied: false }
  return { ok: false, message: out.message, denied: out.kind === 'denied' }
}

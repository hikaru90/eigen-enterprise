#!/usr/bin/env node
// The Make a wish board for coding agents: the defined interface of a contribution round.
//
// Every eigenEnterprise install shares its wishes (without names) with the central board on
// eigenEnterprise Cloud. A coding agent reads that board and sets the makers' status with a
// wishes-only token — never the ops token. Installs pull the status back (at most every 30 minutes),
// so the company that wished for something sees "In progress", then "Shipped in v0.5.90".
//
// A contribution round:
//   1. node scripts/wishes.mjs list                                  what is open (requested + in progress)
//   2. integrate the wish in this repo (the usual TDD, guardrails, AGENTS.md)
//   3. node scripts/wishes.mjs set <installId>/<remoteId> in_progress [--note "…"]   (picked up)
//   4. once the change is pushed to origin/main:
//      node scripts/wishes.mjs set <installId>/<remoteId> in_progress --commit <sha|HEAD> [--note "…"]
//      = landed. Cloud watches the published releases and sets Shipped with the first release that
//      contains the commit, so nobody comes back after the owner releases. (Setting
//      `shipped --version vX.Y.Z` by hand still works.)
//   (declined: node scripts/wishes.mjs set <installId>/<remoteId> declined --note "why")
//
// Commands:
//   list [--status open|requested|in_progress|shipped|declined|all] [--json]
//   get <installId>/<remoteId> [--json]
//   set <installId>/<remoteId> <requested|in_progress|shipped|declined> [--version vX.Y.Z] [--commit <sha|ref>] [--note "…"] [--json]
//
// --commit is resolved with git in this checkout to a full sha and must already be on origin/main
// (git fetch first); anything else is refused before Cloud is called.
//
// Auth: Authorization: Bearer <token>, the token read from ~/.config/eigenenterprise/wishes-token
// (minted in Cloud Ops → Wishes → Agent access; chmod 600). The token is never printed.
// Plain Node ≥ 20, no dependencies.

import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const ORIGIN = 'https://cloud.eigenenterprise.app'
const TOKEN_FILE = join(homedir(), '.config', 'eigenenterprise', 'wishes-token')
const LIST_STATUSES = ['open', 'requested', 'in_progress', 'shipped', 'declined', 'all']
const SET_STATUSES = ['requested', 'in_progress', 'shipped', 'declined']
const TIMEOUT_MS = 20_000

const USAGE = `usage:
  node scripts/wishes.mjs list [--status ${LIST_STATUSES.join('|')}] [--json]
  node scripts/wishes.mjs get <installId>/<remoteId> [--json]
  node scripts/wishes.mjs set <installId>/<remoteId> <${SET_STATUSES.join('|')}> [--version vX.Y.Z] [--commit <sha|ref>] [--note "…"] [--json]`

function fail(message, code = 1) {
  process.stderr.write(`${message}\n`)
  process.exit(code)
}

function usage(problem) {
  fail(`${problem}\n${USAGE}`, 2)
}

/** Positional arguments and --flags (`--json` alone, the others take the next argument). */
function parseArgs(argv) {
  const positional = []
  const flags = {}
  const valued = new Set(['status', 'version', 'note', 'commit'])
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) {
      positional.push(a)
      continue
    }
    const name = a.slice(2)
    if (name === 'json') {
      flags.json = true
    } else if (valued.has(name)) {
      const value = argv[++i]
      if (value === undefined) usage(`--${name} needs a value`)
      flags[name] = value
    } else if (name === 'help') {
      process.stdout.write(`${USAGE}\n`)
      process.exit(0)
    } else {
      usage(`unknown option --${name}`)
    }
  }
  return { positional, flags }
}

function readToken() {
  let raw
  try {
    raw = readFileSync(TOKEN_FILE, 'utf8')
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      fail(
        `No wishes token at ${TOKEN_FILE}.\n` +
          'Mint one in eigenEnterprise Cloud (Ops → Wishes → Agent access), save it in that file, then:\n' +
          `  chmod 600 ${TOKEN_FILE}`,
      )
    }
    fail(`Cannot read the wishes token at ${TOKEN_FILE}: ${err instanceof Error ? err.message : String(err)}`)
  }
  const token = raw.trim()
  if (!token) fail(`The wishes token file ${TOKEN_FILE} is empty. Mint a token in Cloud Ops → Wishes → Agent access and save it there (chmod 600).`)
  return token
}

function git(args) {
  try {
    return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  } catch (err) {
    const stderr = err && err.stderr ? String(err.stderr).trim() : ''
    throw new Error(stderr || (err instanceof Error ? err.message : String(err)), { cause: err })
  }
}

/** A commit ref → its full sha, refused unless it is already on origin/main (what releases are cut from). */
function landedCommit(ref) {
  let sha
  try {
    sha = git(['rev-parse', '--verify', `${ref}^{commit}`])
  } catch (err) {
    fail(`--commit ${JSON.stringify(ref)} is not a commit in this checkout: ${err.message}`)
  }
  try {
    git(['merge-base', '--is-ancestor', sha, 'origin/main'])
  } catch {
    fail(`--commit ${sha} is not on origin/main yet (push it, then git fetch origin): a release can only contain what main has.`)
  }
  return sha
}

/** "<installId>/<remoteId>" → the two ids (the server checks they are UUIDs). */
function wishRef(ref) {
  if (!ref) usage('missing <installId>/<remoteId>')
  const parts = ref.split('/')
  if (parts.length !== 2 || !parts[0] || !parts[1]) usage(`expected <installId>/<remoteId>, got ${JSON.stringify(ref)}`)
  return { installId: parts[0], remoteId: parts[1] }
}

async function call(token, method, path, body) {
  let res
  try {
    res = await fetch(`${ORIGIN}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/json',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'error',
    })
  } catch (err) {
    fail(`${method} ${ORIGIN}${path} failed: ${err instanceof Error ? err.message : String(err)}`)
  }
  const text = await res.text()
  if (!res.ok) fail(`${method} ${path} → HTTP ${res.status}${text ? `\n${text}` : ''}`)
  try {
    return JSON.parse(text)
  } catch {
    fail(`${method} ${path} → HTTP ${res.status}, but the body is not JSON:\n${text.slice(0, 500)}`)
  }
}

/** One line per wish: installId/remoteId  [status]  kind/area  summary */
function line(w) {
  const status = w.awaiting_release ? `landed ${String(w.maker_commit).slice(0, 12)}, waiting for a release` : w.status
  return `${w.install_id}/${w.remote_id}  [${status}]  ${w.kind}/${w.area}  ${w.summary}`
}

function print(flags, data, human) {
  if (flags.json) process.stdout.write(`${JSON.stringify(data, null, 2)}\n`)
  else process.stdout.write(human)
}

async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2))
  const [command, ...rest] = positional

  if (command === 'list') {
    if (rest.length > 0) usage(`list takes no arguments (got ${rest.join(' ')})`)
    const status = flags.status ?? 'open'
    if (!LIST_STATUSES.includes(status)) usage(`--status must be one of ${LIST_STATUSES.join(', ')}`)
    if (flags.version !== undefined || flags.note !== undefined || flags.commit !== undefined) usage('--version, --commit and --note go with set')
    const data = await call(readToken(), 'GET', `/api/wishes?status=${encodeURIComponent(status)}`)
    if (!data || !Array.isArray(data.wishes)) fail(`GET /api/wishes answered without a wishes list:\n${JSON.stringify(data).slice(0, 500)}`)
    print(flags, data, data.wishes.length === 0 ? `No ${status} wishes.\n` : `${data.wishes.map(line).join('\n')}\n`)
    return
  }

  if (command === 'get') {
    if (rest.length !== 1) usage('get takes one <installId>/<remoteId>')
    if (flags.status !== undefined || flags.version !== undefined || flags.note !== undefined || flags.commit !== undefined) usage('get takes only --json')
    const { installId, remoteId } = wishRef(rest[0])
    const data = await call(readToken(), 'GET', `/api/wishes/${encodeURIComponent(installId)}/${encodeURIComponent(remoteId)}`)
    if (!data || !data.wish) fail(`the answer has no wish:\n${JSON.stringify(data).slice(0, 500)}`)
    print(flags, data, `${line(data.wish)}\n`)
    return
  }

  if (command === 'set') {
    if (rest.length !== 2) usage('set takes <installId>/<remoteId> <status>')
    if (flags.status !== undefined) usage('set takes the status as an argument, not --status')
    const { installId, remoteId } = wishRef(rest[0])
    const status = rest[1]
    if (!SET_STATUSES.includes(status)) usage(`status must be one of ${SET_STATUSES.join(', ')}`)
    const body = {
      status,
      ...(flags.version !== undefined ? { version: flags.version } : {}),
      ...(flags.commit !== undefined ? { commit: landedCommit(flags.commit) } : {}),
      ...(flags.note !== undefined ? { note: flags.note } : {}),
    }
    const data = await call(readToken(), 'POST', `/api/wishes/${encodeURIComponent(installId)}/${encodeURIComponent(remoteId)}/status`, body)
    if (!data || !data.wish) fail(`the answer has no wish:\n${JSON.stringify(data).slice(0, 500)}`)
    print(flags, data, `${line(data.wish)}\n`)
    return
  }

  usage(command ? `unknown command ${JSON.stringify(command)}` : 'missing command')
}

await main()

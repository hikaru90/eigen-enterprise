import { CORE_SCHEMA, load } from 'js-yaml'
import { WebFetchError, type fetchPublicUrl } from '$lib/server/web/fetch-page'
import { SKILL_LIMITS, type SkillFile } from '$lib/skills/skill'

/**
 * Reading a skill somebody else wrote: a SKILL.md (name and description in its frontmatter, instructions
 * below), given as text or as a link. A GitHub link (repository, folder or file) brings the text files next
 * to the SKILL.md along as references. Links go through the guarded fetch (public addresses only).
 * What is left out is named, never dropped silently; nothing in a skill is ever run.
 */

export type SkillImportProblem = 'header' | 'not_there' | 'refused' | 'no_skill' | 'many' | 'web_page' | 'too_large' | 'other'

export class SkillImportError extends Error {
  constructor(
    /** For the page's own sentence; the message is for the AI. */
    readonly problem: SkillImportProblem,
    message: string,
  ) {
    super(message)
    this.name = 'SkillImportError'
  }
}

export type ReadSkill = {
  /** From the frontmatter; null when it has none. */
  name: string | null
  whenToUse: string | null
  instructions: string
  files: SkillFile[]
  license: string | null
  sourceUrl: string | null
  leftOut: { path: string; why: string }[]
}

const FRONTMATTER = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/

const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null)

/** The parts of one SKILL.md. */
export function parseSkillMd(text: string): Pick<ReadSkill, 'name' | 'whenToUse' | 'instructions' | 'license'> {
  const m = FRONTMATTER.exec(text)
  if (!m) return { name: null, whenToUse: null, instructions: text.trim(), license: null }
  let meta: unknown
  try {
    meta = load(m[1]!, { schema: CORE_SCHEMA })
  } catch (err) {
    throw new SkillImportError('header', `The header of this SKILL.md is not valid YAML: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`)
  }
  const record = meta !== null && typeof meta === 'object' && !Array.isArray(meta) ? (meta as Record<string, unknown>) : {}
  return { name: textOf(record.name), whenToUse: textOf(record.description), instructions: m[2]!.trim(), license: textOf(record.license)?.slice(0, SKILL_LIMITS.license) ?? null }
}

type GithubPlace = { owner: string; repo: string; ref: string; dir: string }

/** The place a github.com link names; null for any other link. */
export function githubPlace(raw: string): GithubPlace | null {
  if (!URL.canParse(raw)) return null
  const url = new URL(raw)
  if (url.hostname !== 'github.com' && url.hostname !== 'www.github.com') return null
  const [owner, repo, kind, ref, ...rest] = url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
  if (!owner || !repo) return null
  const base = { owner, repo: repo.replace(/\.git$/, '') }
  if (kind === undefined) return { ...base, ref: 'HEAD', dir: '' }
  if ((kind !== 'tree' && kind !== 'blob') || !ref) return null
  if (kind === 'blob') {
    if (rest.at(-1) !== 'SKILL.md') return null
    rest.pop()
  }
  return { ...base, ref, dir: rest.join('/') }
}

const TEXT_FILE = /\.(?:md|markdown|txt|json|ya?ml|csv|tsv|toml|xml|html|css|js|mjs|ts|py|sh|sql)$/i
/** Files about the repository, not about the work. */
const ABOUT_THE_REPO = /^(?:readme|changelog|contributing|code_of_conduct|security|license|licence|notice)(?:\.\w+)?$/i

type Fetch = typeof fetchPublicUrl

async function getText(fetch: Fetch, url: string, maxBytes?: number): Promise<{ text: string; html: boolean }> {
  let page: Awaited<ReturnType<Fetch>>
  try {
    page = await fetch(url, maxBytes === undefined ? {} : { maxBytes })
  } catch (err) {
    if (err instanceof WebFetchError) throw new SkillImportError('other', err.message)
    throw err
  }
  if (page.status === 404) throw new SkillImportError('not_there', `Nothing is there, or it is not public: ${url}`)
  if (page.status === 403 || page.status === 429) throw new SkillImportError('refused', `${new URL(url).hostname} refuses more requests right now (${page.status}). Try again in an hour, or paste the text of the SKILL.md.`)
  if (page.status !== 200) throw new SkillImportError('other', `${url} answered ${page.status}.`)
  if (page.truncated) throw new SkillImportError('too_large', `${url} is too large to read as a skill.`)
  return { text: page.body.toString('utf8'), html: page.contentType.includes('html') }
}

const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/')

async function fromGithub(fetch: Fetch, place: GithubPlace): Promise<ReadSkill> {
  const { owner, repo, ref } = place
  const at = `${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
  const listing = JSON.parse((await getText(fetch, `https://api.github.com/repos/${at}/git/trees/${encodeURIComponent(ref)}?recursive=1`)).text) as {
    tree?: { path: string; type: string; size?: number }[]
    truncated?: boolean
  }
  if (!Array.isArray(listing.tree)) throw new SkillImportError('other', `GitHub gave no file list for ${owner}/${repo}.`)
  if (listing.truncated) throw new SkillImportError('too_large', `${owner}/${repo} is too large to list. Paste the text of the SKILL.md instead.`)
  const blobs = listing.tree.filter((e) => e.type === 'blob')
  const under = place.dir ? `${place.dir}/` : ''
  const skills = blobs.filter((e) => e.path.startsWith(under) && (e.path === 'SKILL.md' || e.path.endsWith('/SKILL.md')))
  const main = skills.find((e) => e.path === `${under}SKILL.md`) ?? (skills.length === 1 ? skills[0]! : null)
  const link = (kind: 'tree' | 'blob', path: string) => `https://github.com/${at}${ref === 'HEAD' && !path ? '' : `/${kind}/${encodeURIComponent(ref)}${path ? `/${encodePath(path)}` : ''}`}`
  if (!main) {
    if (skills.length === 0) throw new SkillImportError('no_skill', `There is no SKILL.md in ${owner}/${repo}${place.dir ? `/${place.dir}` : ''}.`)
    const shown = skills.slice(0, 20).map((s) => link('tree', s.path.slice(0, -'/SKILL.md'.length)))
    throw new SkillImportError('many', `There are ${skills.length} skills there. Import one by its own link: ${shown.join(' , ')}${skills.length > shown.length ? ' …' : ''}`)
  }
  const dir = main.path.slice(0, -'SKILL.md'.length)
  const read = (path: string) => getText(fetch, `https://raw.githubusercontent.com/${at}/${encodeURIComponent(ref)}/${encodePath(path)}`).then((r) => r.text)

  const leftOut: ReadSkill['leftOut'] = []
  const wanted: string[] = []
  let total = 0
  for (const e of blobs) {
    if (!e.path.startsWith(dir) || e === main) continue
    const path = e.path.slice(dir.length)
    const parts = path.split('/')
    if (parts.some((p) => p.startsWith('.')) || ABOUT_THE_REPO.test(parts.at(-1)!)) continue
    const size = e.size ?? 0
    if (!TEXT_FILE.test(path)) leftOut.push({ path, why: 'not a text file' })
    else if (path.length > SKILL_LIMITS.filePath || size > SKILL_LIMITS.fileText || total + size > SKILL_LIMITS.filesText) leftOut.push({ path, why: 'too large' })
    else if (wanted.length === SKILL_LIMITS.files) leftOut.push({ path, why: `more than ${SKILL_LIMITS.files} files` })
    else {
      wanted.push(path)
      total += size
    }
  }
  const licenseFile = blobs.find((e) => e.path === `${dir}LICENSE`) ?? blobs.find((e) => e.path === 'LICENSE')
  const [text, licenseText, ...texts] = await Promise.all([read(main.path), licenseFile ? read(licenseFile.path) : null, ...wanted.map((p) => read(dir + p))])
  const parsed = parseSkillMd(text!)
  return {
    ...parsed,
    license: parsed.license ?? licenseText?.split('\n').find((l) => l.trim())?.trim().slice(0, SKILL_LIMITS.license) ?? null,
    files: wanted.map((path, i) => ({ path, text: texts[i]! })).filter((f) => f.text.trim()),
    sourceUrl: link('tree', dir.replace(/\/$/, '')),
    leftOut,
  }
}

export async function readSkillFrom(input: { url: string } | { text: string }, fetch?: Fetch): Promise<ReadSkill> {
  if ('text' in input) return { ...parseSkillMd(input.text), files: [], sourceUrl: null, leftOut: [] }
  const get = fetch ?? (await import('$lib/server/web/fetch-page')).fetchPublicUrl
  const place = githubPlace(input.url)
  if (place) return fromGithub(get, place)
  const page = await getText(get, input.url)
  if (page.html) throw new SkillImportError('web_page', 'This link opens a web page, not a SKILL.md. Give the link to the file itself or to its GitHub folder, or paste the text.')
  return { ...parseSkillMd(page.text), files: [], sourceUrl: input.url, leftOut: [] }
}

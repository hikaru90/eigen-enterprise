import { describe, expect, it } from 'vitest'
import type { fetchPublicUrl } from '$lib/server/web/fetch-page'
import { showUnseen } from '$lib/skills/skill'
import { githubPlace, parseSkillMd, readSkillFrom } from './import'

const MD = '---\nname: stop-slop\ndescription: Remove AI writing patterns from prose.\n---\n\n# Stop Slop\n\nCut filler.\n'

/** Answers by address; anything else is a 404. */
const web = (pages: Record<string, string | { status?: number; type?: string; body?: string }>) =>
  (async (url: string) => {
    const page = pages[url]
    const { status = 200, type = 'text/plain', body = '' } = page === undefined ? { status: 404 } : typeof page === 'string' ? { body: page } : page
    return { url, status, contentType: type, body: Buffer.from(body), truncated: false }
  }) as unknown as typeof fetchPublicUrl

const tree = (at: string, files: Record<string, number>, ref = 'HEAD') => ({
  [`https://api.github.com/repos/${at}/git/trees/${ref}?recursive=1`]: JSON.stringify({ tree: Object.entries(files).map(([path, size]) => ({ path, type: 'blob', size })) }),
})

describe('a SKILL.md', () => {
  it('its header gives name and use, the rest is the instructions', () => {
    expect(parseSkillMd(MD)).toEqual({ name: 'stop-slop', whenToUse: 'Remove AI writing patterns from prose.', instructions: '# Stop Slop\n\nCut filler.', license: null })
  })

  it('without a header it is all instructions; a broken header is said', () => {
    expect(parseSkillMd('Short sentences.')).toMatchObject({ name: null, whenToUse: null, instructions: 'Short sentences.' })
    expect(() => parseSkillMd('---\nname: [\n---\nx')).toThrow(expect.objectContaining({ problem: 'header' }))
  })

  it('nothing in it stays invisible to its reader', () => {
    expect(showUnseen('a\u200Bb\u{E0041}')).toBe('a[U+200B]b[U+E0041]')
  })
})

describe('a link', () => {
  it('names a place on GitHub', () => {
    expect(githubPlace('https://github.com/a/b')).toEqual({ owner: 'a', repo: 'b', ref: 'HEAD', dir: '' })
    expect(githubPlace('https://github.com/a/b/tree/main/skills/x')).toEqual({ owner: 'a', repo: 'b', ref: 'main', dir: 'skills/x' })
    expect(githubPlace('https://github.com/a/b/blob/main/x/SKILL.md')).toEqual({ owner: 'a', repo: 'b', ref: 'main', dir: 'x' })
    expect(githubPlace('https://example.com/a/b')).toBeNull()
  })

  it('a repository brings its text files along, and says what it left out', async () => {
    const raw = 'https://raw.githubusercontent.com/a/stop-slop/HEAD'
    const read = await readSkillFrom(
      { url: 'https://github.com/a/stop-slop' },
      web({
        ...tree('a/stop-slop', { 'SKILL.md': 90, 'README.md': 9, LICENSE: 9, '.github/x.yml': 1, 'references/phrases.md': 7, 'logo.png': 5, 'big.md': 9_999_999 }),
        [`${raw}/SKILL.md`]: MD,
        [`${raw}/references/phrases.md`]: 'phrases',
        [`${raw}/LICENSE`]: 'MIT License\n\nCopyright',
      }),
    )
    expect(read).toMatchObject({ name: 'stop-slop', license: 'MIT License', sourceUrl: 'https://github.com/a/stop-slop', files: [{ path: 'references/phrases.md', text: 'phrases' }] })
    expect(read.leftOut).toEqual([{ path: 'logo.png', why: 'not a text file' }, { path: 'big.md', why: 'too large' }])
  })

  it('several skills: asks for one of them; its folder’s link takes only that one', async () => {
    const pages = { ...tree('a/b', { 'x/SKILL.md': 9, 'x/more.md': 4, 'y/SKILL.md': 9 }), ...tree('a/b', { 'x/SKILL.md': 9, 'x/more.md': 4, 'y/SKILL.md': 9 }, 'main'), 'https://raw.githubusercontent.com/a/b/main/x/SKILL.md': MD, 'https://raw.githubusercontent.com/a/b/main/x/more.md': 'more' }
    await expect(readSkillFrom({ url: 'https://github.com/a/b' }, web(pages))).rejects.toMatchObject({ problem: 'many', message: expect.stringContaining('/x') })
    expect((await readSkillFrom({ url: 'https://github.com/a/b/tree/main/x' }, web(pages))).files).toEqual([{ path: 'more.md', text: 'more' }])
  })

  it('says what is wrong with one that holds no skill', async () => {
    const at = 'https://example.com/x'
    await expect(readSkillFrom({ url: at }, web({}))).rejects.toMatchObject({ problem: 'not_there' })
    await expect(readSkillFrom({ url: at }, web({ [at]: { status: 429 } }))).rejects.toMatchObject({ problem: 'refused' })
    await expect(readSkillFrom({ url: at }, web({ [at]: { type: 'text/html', body: '<p>' } }))).rejects.toMatchObject({ problem: 'web_page' })
    await expect(readSkillFrom({ url: 'https://github.com/a/b' }, web(tree('a/b', { 'main.ts': 1 })))).rejects.toMatchObject({ problem: 'no_skill' })
    expect(await readSkillFrom({ url: at }, web({ [at]: MD }))).toMatchObject({ name: 'stop-slop', sourceUrl: at })
  })
})

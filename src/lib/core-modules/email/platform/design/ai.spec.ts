import { describe, expect, it } from 'vitest'
import type { AnyDecisionKind } from '$lib/server/decisions/kind'
import { COMPOSE_NONE } from '../../decision-kinds'
import { owlLibrary } from '../templates/owl/library'
import type { OwlDoc } from '../templates/owl/studio'
import {
  applyCopyToDoc,
  buildCopyMessages,
  copyKeys,
  htmlEffectivelyUnchanged,
  looksLikeHtml,
  OwlAi,
  owlSectionContexts,
  parseCopyJson,
  standingWords,
  stripFences,
  type OwlAiDeps,
  type OwlAiEvent,
} from './ai'

// Ported from Owlery's ai-owl-service.test.ts and pi-service.test.ts (looksLikeHtml, htmlEffectivelyUnchanged),
// for the gateway-based builder AI.

const CTA = `<table role="presentation" data-owl-component="cta-button" data-owl-role="section" width="100%"><tbody><tr><td style="padding:16px 24px;"><a href="https://example.com" data-owl-id="w2" data-owl-slot="cta_url" data-owl-slot-type="url" data-owl-slot-label="Button link">Get started</a></td></tr></tbody></table>`
const TEXT = `<table role="presentation" data-owl-component="text" data-owl-role="section" width="100%"><tbody><tr><td style="padding:16px 24px;"><p data-owl-id="w4" data-owl-slot="body_text" data-owl-slot-type="text" data-owl-slot-label="Body text">Hello</p></td></tr></tbody></table>`
const SHELL = '<!DOCTYPE html><html><head></head><body data-owl-id="w90"><table data-owl-role="shell"><tbody><tr><td><!--owl:sections--></td></tr></tbody></table></body></html>'
const LOGO = 'L'.repeat(43)

function makeDoc(sections: Array<{ id: string; key: string; label: string; html: string }>): OwlDoc {
  return { owl: 'v1', shell: SHELL, sections, preheader: 'Preview', slotValues: {} }
}

function fakeDeps(answers: { write?: string[]; pick?: string[] } = {}) {
  const writes = [...(answers.write ?? [])]
  const picks = [...(answers.pick ?? [])]
  const calls: { write: Array<{ task: string; json?: boolean; messages: Array<{ role: string; content: string }> }>; pick: Array<{ kind: string; input: unknown }> } = { write: [], pick: [] }
  const deps: OwlAiDeps = {
    write: async (input) => {
      calls.write.push({ task: input.task, json: input.json, messages: input.messages })
      const text = writes.shift()
      if (text === undefined) throw new Error('unexpected write')
      for (const part of text.match(/.{1,7}/gs) ?? []) input.onDelta(part)
      return text
    },
    pick: async <I>(kind: AnyDecisionKind, input: I) => {
      calls.pick.push({ kind: kind.id, input })
      const choice = picks.shift()
      if (choice === undefined) throw new Error('unexpected pick')
      return choice
    },
    pickMany: async () => {
      throw new Error('unexpected pickMany')
    },
    design: async () => ({ notes: 'Warm and short.', tokens: { primary: '#0a2540' }, assets: [{ id: LOGO, kind: 'logo', name: 'Logo' }], savedSections: [] }),
  }
  return { deps, calls }
}

describe('owlSectionContexts', () => {
  it('extracts declared slots with types from each section', () => {
    const contexts = owlSectionContexts(makeDoc([{ id: 'a', key: 'cta-button', label: 'CTA', html: CTA }, { id: 'b', key: 'text', label: 'Text', html: TEXT }]))
    expect(contexts[0]!.slots).toEqual([{ name: 'cta_url', type: 'url', label: 'Button link', owlId: 'w2' }])
    expect(contexts[1]!.slots).toEqual([{ name: 'body_text', type: 'text', label: 'Body text', owlId: 'w4' }])
  })
})

describe('buildCopyMessages', () => {
  it('names the allowed slots, the target and the email design', () => {
    const contexts = owlSectionContexts(makeDoc([{ id: 'a', key: 'cta-button', label: 'CTA', html: CTA }]))
    const [system, user] = buildCopyMessages({
      templateName: 'Welcome',
      subject: 'Welcome to Acme',
      contexts,
      target: contexts[0]!,
      allowed: [{ name: 'cta_url', type: 'url' }],
      prompt: 'Friendly, short.',
      design: { notes: 'Navy and white.', tokens: { primary: '#0a2540' }, assets: [], savedSections: [] },
    })
    expect(system!.content).toContain('"slots"')
    expect(user!.content).toContain('# Allowed slots\ncta_url (url)')
    expect(user!.content).toContain('The section “CTA” only.')
    expect(user!.content).toContain('Welcome to Acme')
    expect(user!.content).toContain('primary: #0a2540')
  })
})

describe('parseCopyJson', () => {
  const types = new Map([
    ['body_text', 'text'],
    ['cta_url', 'url'],
    ['hero', 'image'],
  ])
  const assets = new Set([`/api/mail/assets/${LOGO}`])

  it('keeps slots of the email whose values fit; lists the rest', () => {
    const out = parseCopyJson(
      '```json\n' +
        JSON.stringify({ subject: 'Hi!', preheader: 'Glad you joined', slots: { body_text: '**Welcome**', cta_url: 'javascript:alert(1)', hero: `https://os.acme.com/api/mail/assets/${LOGO}`, unknown: 'x' } }) +
        '\n```',
      types,
      assets,
    )
    expect(out).toEqual({ subject: 'Hi!', preheader: 'Glad you joined', slots: { body_text: '**Welcome**', hero: `/api/mail/assets/${LOGO}` }, ignored: ['cta_url (not an https link)', 'unknown'] })
  })

  it('reads flat top-level slot keys and JSON with stray text around it', () => {
    expect(parseCopyJson('Here you go: {"body_text": "Hello"} — enjoy', types, assets).slots).toEqual({ body_text: 'Hello' })
  })

  it('refuses an answer that is not JSON', () => {
    expect(() => parseCopyJson('no json here', types, assets)).toThrow(/JSON/)
  })
})

describe('applyCopyToDoc', () => {
  it('sets each value on its element (per id) and the preheader', () => {
    const doc = makeDoc([{ id: 'a', key: 'cta-button', label: 'CTA', html: CTA }, { id: 'b', key: 'text', label: 'Text', html: TEXT }])
    const out = applyCopyToDoc(doc, { preheader: 'New', slots: { body_text: 'Hi', cta_url: 'https://acme.com' }, ignored: [] })
    expect(out.slotValues).toEqual({ w4: 'Hi', w2: 'https://acme.com' })
    expect(out.preheader).toBe('New')
    expect(applyCopyToDoc(doc, { slots: { body_text: 'Hi', cta_url: 'https://acme.com' }, ignored: [] }, 'b').slotValues).toEqual({ w4: 'Hi' })
  })
})

describe('copyKeys', () => {
  it('names a slot by its section where two sections have one of that name', () => {
    const doc = makeDoc([{ id: 'a', key: 'text', label: 'Text', html: TEXT }, { id: 'b', key: 'text', label: 'Text', html: TEXT.replace('w4', 'w5') }, { id: 'c', key: 'cta-button', label: 'CTA', html: CTA }])
    expect([...copyKeys(owlSectionContexts(doc))]).toEqual([['w4', 's1.body_text'], ['w5', 's2.body_text'], ['w2', 'cta_url']])
    expect(applyCopyToDoc(doc, { slots: { 's1.body_text': 'One', 's2.body_text': 'Two' }, ignored: [] }).slotValues).toEqual({ w4: 'One', w5: 'Two' })
  })
})

describe('looksLikeHtml / htmlEffectivelyUnchanged / stripFences', () => {
  it('accepts real HTML and rejects plain text', () => {
    expect(looksLikeHtml('<table><tr><td>Hi</td></tr></table>')).toBe(true)
    expect(looksLikeHtml('<!doctype html><html><body></body></html>')).toBe(true)
    expect(looksLikeHtml('ts find: email templates OR header component in project')).toBe(false)
  })
  it('flags whitespace-only differences as unchanged', () => {
    expect(htmlEffectivelyUnchanged('<a href="x">\n  <span>Go</span>\n</a>', '<a href="x"> <span>Go</span> </a>')).toBe(true)
    expect(htmlEffectivelyUnchanged('<a href="x" style="border-radius:6px">Go</a>', '<a href="x" style="border-radius:0">Go</a>')).toBe(false)
  })
  it('takes the inside of one fence', () => {
    expect(stripFences('```html\n<p>x</p>\n```')).toBe('<p>x</p>')
  })
})

describe('OwlAi', () => {
  it('writeCopy streams the text, applies it and does not save', async () => {
    const { deps, calls } = fakeDeps({ write: [JSON.stringify({ slots: { body_text: 'Hello **you**' } })] })
    const events: OwlAiEvent[] = []
    const doc = makeDoc([{ id: 'b', key: 'text', label: 'Text', html: TEXT }])
    const out = await new OwlAi(deps).writeCopy({ doc, templateName: 'W', subject: 'S', prompt: '' }, { userId: 'u1', emit: (e) => events.push(e) })
    expect(out.doc.slotValues).toEqual({ w4: 'Hello **you**' })
    expect(calls.write[0]).toMatchObject({ task: 'email.owl_copy', json: true })
    expect(events.filter((e) => e.type === 'text').map((e) => (e as { delta: string }).delta).join('')).toBe(JSON.stringify({ slots: { body_text: 'Hello **you**' } }))
  })

  /** The library as the studio has it, with the answers of the decision model by what is asked. */
  const composing = (answers: { kind: string; language?: string; stated?: string[]; own?: string }, write: (allowed: string[]) => Record<string, unknown>) => {
    const { deps, calls } = fakeDeps()
    deps.pick = async <I>(kind: AnyDecisionKind, input: I) => {
      calls.pick.push({ kind: kind.id, input })
      if (kind.id === 'email.compose_kind') return answers.kind
      if (kind.id === 'email.compose_language') return answers.language ?? 'en'
      if (kind.id === 'email.compose_section') return answers.own ?? COMPOSE_NONE
      throw new Error(`unexpected pick ${kind.id}`)
    }
    deps.pickMany = async <I>(kind: AnyDecisionKind, inputs: I[]) => {
      calls.pick.push({ kind: kind.id, input: inputs })
      return inputs.map((i) => (answers.stated?.includes((i as { about: string }).about) ? 'stated' : 'missing'))
    }
    deps.write = async (input) => {
      calls.write.push({ task: input.task, json: input.json, messages: input.messages })
      const allowed = /# Allowed slots\n(.*)/.exec(input.messages[1]!.content)![1]!.split(', ').map((x) => x.split(' ')[0]!)
      return JSON.stringify(write(allowed))
    }
    return { deps, calls }
  }
  const lib = owlLibrary({}, null, null)
  const ask = { description: 'Every call now gets a summary', templateName: 'N', subject: 'S', shell: SHELL, library: lib.sections }

  it('compose: closed questions about the request, a laid-out email, the chat model writes its copy', async () => {
    const { deps, calls } = composing({ kind: 'news', stated: ['action'] }, () => ({ subject: 'Summaries', preheader: 'After every call', slots: { headline: 'Your calls write themselves up' } }))
    const out = await new OwlAi(deps).compose(ask, { userId: 'u1' })
    expect(calls.pick.map((p) => p.kind)).toEqual(['email.compose_kind', 'email.compose_language', 'email.compose_stated'])
    expect(out.doc.sections.map((s) => s.key)).toEqual(['masthead', 'opener-colour', 'body-text', 'button', 'footer'])
    expect(out).toMatchObject({ subject: 'Summaries', preheader: 'After every call' })
    expect(Object.values(out.doc.slotValues)).toEqual(['Your calls write themselves up'])
    // Element ids are fresh and never collide with the shell's.
    expect(out.doc.sections.map((s) => s.html).join('')).not.toContain('data-owl-id="w90"')
  })

  it('compose: the logo, the company’s name and its address are not written anew; the footer’s words follow the language, never empty', async () => {
    const { deps, calls } = composing({ kind: 'news' }, (allowed) => {
      expect(allowed).toEqual(expect.arrayContaining(['why', 'unsubscribe', 'headline']))
      for (const name of ['logo', 'wordmark', 'address']) expect(allowed).not.toContain(name)
      return { slots: { why: 'Du hast dich angemeldet.', unsubscribe: '' } }
    })
    const out = await new OwlAi(deps).compose(ask, { userId: 'u1' })
    expect(calls.write[0]!.messages[1]!.content).toContain('# Standing words')
    expect(Object.values(out.doc.slotValues)).toEqual(['Du hast dich angemeldet.'])
  })

  it('compose: one of the company’s own sections joins when the request calls for it; a picture given is shown', async () => {
    const picture = `/api/mail/assets/${LOGO}`
    const { deps, calls } = composing({ kind: 'news', stated: ['action'], own: 'saved-1' }, () => ({ slots: { picture } }))
    const out = await new OwlAi(deps).compose({ ...ask, library: [{ key: 'saved-1', name: 'Our hours', description: 'When we are open', html: TEXT }, ...lib.sections], pictures: [picture] }, { userId: 'u1' })
    expect(out.doc.sections.map((s) => s.key)).toEqual(['masthead', 'opener-picture', 'body-text', 'saved-1', 'button', 'footer'])
    expect(Object.values(out.doc.slotValues)).toEqual([picture])
    expect(calls.write[0]!.messages.at(-1)!.content).toContain(`- ${picture}`)
  })

  it('compose: the writer is told the language; one it has no name for follows the request', async () => {
    const told = async (language: string) => {
      const { deps, calls } = composing({ kind: 'news', language }, () => ({ slots: {} }))
      await new OwlAi(deps).compose(ask, { userId: 'u1' })
      return calls.write[0]!.messages[0]!.content
    }
    expect(await told('de')).toContain('Write every word of the email in German')
    expect(await told('other')).toContain('Write in the language of what the person asks for.')
  })

  it('edit: changes the words typed so far, not the example under them, and what it writes is what shows', async () => {
    const { deps, calls } = fakeDeps({ write: [TEXT.replace('Hello', 'Hi {{ firstName | "there" }}')] })
    const doc = { ...makeDoc([{ id: 'b', key: 'text', label: 'Text', html: TEXT }]), slotValues: { w4: 'A **long** hello {{ firstName | "there" }}' } }
    const out = await new OwlAi(deps).edit({ doc, instruction: 'Shorter', templateName: 'W', subject: 'S', sectionId: 'b' }, { userId: 'u1' })
    expect(calls.write[0]!.messages[1]!.content).toContain('<strong')
    expect(calls.write[0]!.messages[1]!.content).toContain('{{ firstName | "there" }}')
    expect(out.doc.slotValues).toEqual({})
    expect(out.doc.sections[0]!.html).toContain('>Hi {{ firstName')
  })

  it('compose: an address in the request always gets its button', async () => {
    const { deps } = composing({ kind: 'news' }, () => ({ slots: {} }))
    const out = await new OwlAi(deps).compose({ ...ask, description: 'We are open again. https://acme.com' }, { userId: 'u1' })
    expect(out.doc.sections.map((s) => s.key)).toContain('button')
  })

  it('a footer whose unsubscribe link has fixed words keeps all its words', () => {
    const footer = (link: string) => `<table><tbody><tr><td><p data-owl-id="w1" data-owl-slot="footer" data-owl-slot-type="text">Weil du dich angemeldet hast.</p><p><a href="{{ unsubscribe_url }}">${link}</a></p></td></tr></tbody></table>`
    expect(standingWords(footer('Abmelden'))).toEqual([])
    expect(standingWords(footer('<span data-owl-id="w2" data-owl-slot="unsubscribe" data-owl-slot-type="text">Abmelden</span>'))).toEqual([
      { owlId: 'w1', text: 'Weil du dich angemeldet hast.' },
      { owlId: 'w2', text: 'Abmelden' },
    ])
  })

  it('subjects: three ideas from what the email says; anything else is refused', async () => {
    const doc = makeDoc([{ id: 'b', key: 'text', label: 'Text', html: TEXT }])
    const idea = (n: number) => ({ subject: `Idea ${n}`, preheader: 'More' })
    const { deps, calls } = fakeDeps({ write: [JSON.stringify({ ideas: [1, 2, 3, 4].map(idea) })] })
    await expect(new OwlAi(deps).subjects({ doc, templateName: 'N', subject: 'S' }, { userId: 'u1' })).resolves.toEqual([1, 2, 3].map(idea))
    expect(calls.write[0]!.messages[1]!.content).toContain('Hello')
    await expect(new OwlAi(fakeDeps({ write: ['Sure!'] }).deps).subjects({ doc, templateName: 'N', subject: 'S' }, { userId: 'u1' })).rejects.toThrow(/subject lines/)
  })

  it('edit: a section is rewritten by the model and patched back; a follow-up continues the conversation', async () => {
    const edited = TEXT.replace('style="padding:16px 24px;"', 'style="padding:32px 24px;"')
    const again = edited.replace('Hello', 'Hello there')
    const { deps, calls } = fakeDeps({ write: ['```html\n' + edited + '\n```', again] })
    const doc = makeDoc([{ id: 'b', key: 'text', label: 'Text', html: TEXT }])
    const ai = new OwlAi(deps)
    const first = await ai.edit({ doc, instruction: 'More space', templateName: 'W', subject: 'S', sectionId: 'b' }, { userId: 'u1' })
    expect(first.part).toBe('section')
    expect(first.doc.sections[0]!.html).toContain('padding:32px 24px')
    const second = await ai.edit({ doc: first.doc, instruction: 'Say hello there', templateName: 'W', subject: 'S', sectionId: 'b', sessionId: first.sessionId }, { userId: 'u1' })
    expect(second.sessionId).toBe(first.sessionId)
    expect(second.doc.sections[0]!.html).toContain('Hello there')
    expect(calls.write[1]!.messages.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user'])
  })

  it('edit refuses an answer that is not HTML or changes nothing', async () => {
    const doc = makeDoc([{ id: 'b', key: 'text', label: 'Text', html: TEXT }])
    await expect(new OwlAi(fakeDeps({ write: ['I made it nicer.'] }).deps).edit({ doc, instruction: 'x', templateName: 'W', subject: 'S', sectionId: 'b' }, { userId: 'u1' })).rejects.toThrow(/did not answer with HTML/)
    await expect(new OwlAi(fakeDeps({ write: [TEXT] }).deps).edit({ doc, instruction: 'x', templateName: 'W', subject: 'S', sectionId: 'b' }, { userId: 'u1' })).rejects.toThrow(/without changing anything/)
    await expect(new OwlAi(fakeDeps().deps).edit({ doc, instruction: 'x', templateName: 'W', subject: 'S', sectionId: 'b', sessionId: 'gone' }, { userId: 'u1' })).rejects.toThrow(/has ended/)
  })
})

import { describe, expect, it } from 'vitest'
import { foldHtmlQuote, foldTextQuote, printedTexts } from './thread-quotes'

const first = { number: 1, texts: printedTexts('Hello Ana,\nplease find our invoice attached.\n\nMara', null) }
const quote = '> Hello Ana,\n> please find our\n> invoice attached.\n>\n> Mara'
const note = (n: number) => `see ${n}`

describe('foldTextQuote', () => {
  it('points to the earlier mail when the closing quote is that mail', () => {
    expect(foldTextQuote(`Thanks!\n\nOn Monday, Mara wrote:\n${quote}\n`, [first])).toEqual({ text: 'Thanks!\n\nOn Monday, Mara wrote:', shownIn: 1 })
  })

  it('keeps a quote that is changed, unknown to the thread, or answered below', () => {
    for (const text of [
      `Thanks!\n${quote.replace('invoice', 'offer')}`,
      'Thanks!\n> Something else entirely',
      `${quote}\n\nPaid today.`,
      'No quote at all',
    ])
      expect(foldTextQuote(text, [first])).toEqual({ text, shownIn: null })
    expect(foldTextQuote(`Thanks!\n${quote}`, [])).toEqual({ text: `Thanks!\n${quote}`, shownIn: null })
  })

  it('folds nested history into the newest mail that shows all of it', () => {
    const second = { number: 2, texts: printedTexts(`Thanks!\n${quote}`, null) }
    const nested = `Bye\n> Thanks!\n${quote.replace(/^/gm, '> ')}`
    expect(foldTextQuote(nested, [first, second])).toEqual({ text: 'Bye', shownIn: 2 })
  })
})

describe('foldHtmlQuote', () => {
  const q = '<blockquote><p>Hello Ana,</p><p>please find our invoice attached.</p><div>Mara</div></blockquote>'

  it('replaces the closing blockquote an earlier mail shows with the note', () => {
    const out = foldHtmlQuote(`<div><p>Thanks!</p>${q}</div>`, [first], note)
    expect(out).toContain('Thanks!')
    expect(out).toContain('see 1')
    expect(out).not.toContain('invoice')
  })

  it('keeps it when text follows, when it differs, or when it holds a picture', () => {
    for (const html of [`${q}<p>Paid.</p>`, q.replace('invoice', 'offer'), q.replace('Mara', 'Mara<img src="data:image/png;base64,AA==">')])
      expect(foldHtmlQuote(html, [first], note)).toBe(html)
  })
})

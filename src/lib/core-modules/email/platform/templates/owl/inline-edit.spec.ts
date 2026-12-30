/**
 * @vitest-environment jsdom
 */
import { describe, expect, it } from 'vitest'
import { editableSource, htmlOf, markdownOf, textHostOf } from './inline-edit'
import { renderOwlMarkdown } from './markdown'

function el(html: string): HTMLElement {
  const root = document.createElement('div')
  root.innerHTML = html
  return root.firstElementChild as HTMLElement
}

describe('typing in the email: what stands there, as Markdown', () => {
  it('keeps paragraphs, bold, italic, links and lists', () => {
    expect(markdownOf(el('<div><p>One <b>bold</b> and <i>quiet</i></p><p><a href="https://a.co">here</a></p><ul><li>x</li><li>y</li></ul></div>'))).toBe('One **bold** and *quiet*\n\n[here](https://a.co)\n\n- x\n- y')
  })

  it('keeps typed signs as typed and a variable whole', () => {
    expect(markdownOf(el('<p>5 * 3 [x] {{ first_name | "you_there" }}</p>'))).toBe('5 \\* 3 \\[x\\] {{ first_name | "you_there" }}')
    expect(markdownOf(el('<p>1. of May</p>'))).toBe('1\\. of May')
    expect(markdownOf(el('<p># not a heading</p>'))).toBe('\\# not a heading')
  })

  it('sets marks tight around the words', () => {
    expect(markdownOf(el('<p><b>bold </b>next</p>'))).toBe('**bold** next')
    expect(markdownOf(el('<p>a<b> </b>b</p>'))).toBe('a b')
  })

  it('makes two line breaks a paragraph, one a line', () => {
    expect(markdownOf(el('<p>One<br>two<br><br>Three</p>'))).toBe('One  \ntwo\n\nThree')
    expect(markdownOf(el('<h1>One<br><br>two</h1>'))).not.toContain('\n\n')
  })

  it('drops the spans a browser leaves behind', () => {
    expect(markdownOf(el('<p>a <span style="font-size:12px">b</span></p>'))).toBe('a b')
    expect(htmlOf(el('<p>a <span style="font-size:12px">b</span><br></p>'))).toBe('a b')
  })

  it('reads back what it wrote', () => {
    for (const text of ['Hello **you**, see [this](https://a.co/b?c=d)', 'One\n\nTwo *three*', '- a\n- b', '{{ firstName | "there" }}, hi']) {
      const host = document.createElement('div')
      host.innerHTML = editableSource('P', 'old', text)
      expect(markdownOf(host)).toBe(text)
      expect(renderOwlMarkdown(markdownOf(host), 'P')).toBe(renderOwlMarkdown(text, 'P'))
    }
    expect(editableSource('P', 'old', undefined)).toBe('old')
  })
})

describe('textHostOf: which text a click means', () => {
  const html = `<table data-owl-id="w1"><tbody><tr><td data-owl-id="w2"><p data-owl-id="w3" data-owl-slot="text" data-owl-slot-type="text">Hi <b data-owl-id="w4">you</b></p><a data-owl-id="w5" data-owl-slot="button_link" data-owl-slot-type="url" href="#"><i data-owl-id="w8"></i><span data-owl-id="w6" data-owl-slot="button" data-owl-slot-type="text">Go</span></a><p data-owl-id="w9">Plain <b data-owl-id="w10">text</b></p><img data-owl-id="w7"></td></tr></tbody></table>`
  const at = (id: string) => textHostOf(el(html).querySelector(`[data-owl-id="${id}"]`)!)?.getAttribute('data-owl-id') ?? null

  it('the slot around it, a button’s words, a text without a slot, or none', () => {
    expect(at('w4')).toBe('w3')
    expect(at('w5')).toBe('w6')
    expect(at('w10')).toBe('w9')
    expect(at('w7')).toBeNull()
    expect(at('w2')).toBeNull()
  })
})

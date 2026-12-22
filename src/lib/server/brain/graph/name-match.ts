/**
 * Which names are worth comparing at all (the background dedupe's first step, dedupe.ts).
 *
 *   identical  the same letters and digits: they differ only in case, spaces, punctuation, accents
 *              (ü = ue = u), a web address's https:// and www., or a title before a person's full name
 *              → one entry, no model needed
 *   possible   one name can be a spelling of the other: a typo, a short form, an initial, an
 *              abbreviation, the same name with words added → Clef decides (brain.entity_duplicate)
 *   none       two different names → never a pair; no model and no person ever sees it
 *
 * Owner, 2026-12-08: pairs used to come from the vectors of bare names, and those put unrelated names
 * side by side (half of all pairs of people were "near"). This compares spelling only. What a name
 * means ("The World Bank" = "Weltbank") is not decided here: dedupe.ts lets very near organisation
 * vectors through to Clef as well. Only an entry's own name counts, never its known names: one wrong
 * alias would pair it with everything that alias resembles.
 */

export type NameMatch = 'identical' | 'possible' | 'none'
export type NamedKind = 'person' | 'organisation'

const set = (words: string) => new Set(words.split(' '))
/** Legal forms: every company has one, so sharing one says nothing. Not as a first word ("AG Kiel" is a court). */
const LEGAL_FORMS = set(
  'gmbh ggmbh mbh mbb ag ug haftungsbeschrankt kg kgaa ohg gbr ev eg se sa sas sarl srl spa bv nv ab as aps oy ltd limited llc llp lp inc corp corporation plc co cie aisbl aktiengesellschaft',
)
/** Forms of address and titles: not part of a person's name. */
const TITLES = set('dr prof professor herr frau mr mrs ms dipl ing med phd msc bsc')
/** Words a name is said with or without, and an abbreviation leaves out. */
const SMALL_WORDS = set(
  'der die das des dem den fur und im in zu zur zum von vom am an of the for and de la le du et di',
)

/** Case, accents and compatibility forms folded; ü, ue and u are one letter (likewise ö, ä). */
function fold(name: string): string {
  return name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/ø/g, 'o')
    .replace(/æ/g, 'a')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .normalize('NFC')
    .replace(/([aou])e/g, '$1')
    .trim()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
}

/** "S.R.L.", "S. A.", "e.V." written as one word. */
const joinLetters = (s: string) =>
  s.replace(/(?<![\p{L}\p{N}])\p{L}\.(?:\s?\p{L}\.)+/gu, (m) => ` ${m.replace(/[.\s]/g, '')} `)

const split = (s: string) => s.split(/[^\p{L}\p{N}+#]+/u).filter(Boolean)

function wordsOf(kind: NamedKind, folded: string): string[] {
  if (kind === 'person') return split(folded.replace(/@.*$/, '')).filter((w) => !TITLES.has(w))
  return split(joinLetters(folded)).filter(
    (w, i) => !SMALL_WORDS.has(w) && (i === 0 || !LEGAL_FORMS.has(w)),
  )
}

/** Edits between two words (insert, delete, replace, swap of neighbours), or `max + 1` when more. */
function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  let before: number[] = []
  let last = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) {
      let d = Math.min(
        last[j]! + 1,
        row[j - 1]! + 1,
        last[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      )
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        d = Math.min(d, before[j - 2]! + 1)
      row.push(d)
    }
    if (Math.min(...row) > max) return max + 1
    before = last
    last = row
  }
  return Math.min(last[b.length]!, max + 1)
}

/** One typo in a word of 4 to 6 letters, two in a longer one, none in a shorter one. */
function typo(a: string, b: string): boolean {
  const shorter = Math.min(a.length, b.length)
  if (shorter < 4) return false
  const max = shorter < 7 ? 1 : 2
  return editDistance(a, b, max) <= max
}

/** How one word stands for another: `word` carries the name, `initial` only fits beside such a word. */
function wordMatch(kind: NamedKind, a: string, b: string): 'word' | 'initial' | null {
  if (a === b) return a.length > 1 ? 'word' : 'initial'
  if (kind === 'person' && (a.startsWith(b) || b.startsWith(a)))
    return Math.min(a.length, b.length) >= 3 ? 'word' : 'initial'
  return typo(a, b) ? 'word' : null
}

/** `short` is the first letters of `long`, in order ("esa" for european space agency). */
const abbreviates = (short: string, long: string[]) =>
  short.length >= 2 && short.length === long.length && long.every((w, i) => w[0] === short[i])

/** Every word of the shorter name stands for its own word of the longer one. */
function covers(kind: NamedKind, short: string[], long: string[]): boolean {
  // One word of a longer organisation name is that organisation only as its first word: "Qonto Bank"
  // is Qonto; "Sparkasse zu Lübeck" is not Lübeck.
  if (kind === 'organisation' && short.length === 1 && long.length > 1)
    return wordMatch(kind, short[0]!, long[0]!) === 'word' || abbreviates(short[0]!, long)
  const free = [...long]
  const left: string[] = []
  let carried = false
  for (const w of short) {
    const found = free.map((f) => wordMatch(kind, w, f))
    const i = found.includes('word') ? found.indexOf('word') : found.indexOf('initial')
    if (i < 0) {
      left.push(w)
      continue
    }
    if (found[i] === 'word') carried = true
    free.splice(i, 1)
  }
  if (left.length === 0) return carried
  return kind === 'organisation' && left.length === 1 && abbreviates(left[0]!, free)
}

/** A name read once, so that comparing it with many others is cheap. */
export type ReadName = { kind: NamedKind; letters: string; forms: string[][] }

const lettersOf = (folded: string) => folded.replace(/[\s\p{P}\p{Cf}]+/gu, '')

export function readName(kind: NamedKind, name: string): ReadName {
  const folded = fold(name)
  // "German Aerospace Center (DLR)" is known by the whole, by what is outside and by what is inside.
  const brackets = kind === 'organisation' ? /^(.+?)\s*\(([^()]+)\)\s*$/u.exec(folded) : null
  const forms = [folded, ...(brackets ? [brackets[1]!, brackets[2]!] : [])]
    .map((f) => wordsOf(kind, f))
    .filter((w) => w.length > 0 && !w.every((x) => LEGAL_FORMS.has(x)))
  // "Dr. Ada Lovelace" is Ada Lovelace; "Frau Holz" may be any Holz, so one word alone keeps its title.
  const untitled = kind === 'person' && !folded.includes('@') && forms[0] && forms[0].length > 1
  return { kind, letters: untitled ? forms[0]!.join('') : lettersOf(folded), forms }
}

export function compareRead(a: ReadName, b: ReadName): NameMatch {
  if (a.kind !== b.kind || !a.letters || !b.letters) return 'none'
  if (a.letters === b.letters) return 'identical'
  for (const x of a.forms)
    for (const y of b.forms) {
      const [jx, jy] = [x.join(''), y.join('')]
      if (jx === jy || (a.kind === 'organisation' && typo(jx, jy))) return 'possible'
      if (x.length <= y.length ? covers(a.kind, x, y) : covers(a.kind, y, x)) return 'possible'
    }
  return 'none'
}

export const compareNames = (kind: NamedKind, a: string, b: string): NameMatch =>
  compareRead(readName(kind, a), readName(kind, b))

export type NamedEntity = { id: string; kind: NamedKind; label: string; member: boolean }
export type IdPair = { a: string; b: string }

const breathe = () => new Promise<void>((resolve) => setImmediate(resolve))

/**
 * All pairs (a < b, one kind, never two members) whose names match. Kept between passes, so only new
 * and renamed entries are compared with the rest; a restart compares everything once. Yields to the
 * event loop after every entry.
 */
export class NamePairs {
  #read = new Map<string, NamedEntity & { name: ReadName }>()
  #pairs = new Map<string, IdPair>()

  async update(entities: NamedEntity[]): Promise<IdPair[]> {
    const now = new Map(entities.map((e) => [e.id, e]))
    for (const [id, old] of this.#read) {
      const e = now.get(id)
      if (e && e.label === old.label && e.kind === old.kind && e.member === old.member) continue
      this.#read.delete(id)
      for (const [key, p] of this.#pairs) if (p.a === id || p.b === id) this.#pairs.delete(key)
    }
    for (const e of entities) {
      if (this.#read.has(e.id)) continue
      const name = readName(e.kind, e.label)
      for (const o of this.#read.values()) {
        if ((e.member && o.member) || compareRead(name, o.name) === 'none') continue
        const pair = e.id < o.id ? { a: e.id, b: o.id } : { a: o.id, b: e.id }
        this.#pairs.set(`${pair.a}|${pair.b}`, pair)
      }
      this.#read.set(e.id, { ...e, name })
      await breathe()
    }
    return [...this.#pairs.values()]
  }
}

/**
 * The shape of the brand process (plan/phase-brand-process.md §1–§3): pillars, the nine parts of
 * the framework, steps and their fields. Content lives in steps.ts and content/*.ts; this file
 * holds only types and the small helpers the content is written with, so content files can import
 * it without importing each other.
 */

export type Locale = 'en' | 'de'
export type L = Readonly<Record<Locale, string>>
export type Kind = 'software' | 'trade' | 'service'
export const KINDS: readonly Kind[] = ['software', 'trade', 'service']
export type Row = Record<string, string>
export type Answer = string | string[] | Row[]
/** One example per kind of company. */
export type Examples = Readonly<Record<Kind, L>>
/** A list of example lines per kind of company (fields with several lines). */
export type ExampleLines = Readonly<Record<Kind, readonly L[]>>
/** The options a kind of company would circle (option ids). */
export type ExamplePicks = Readonly<Record<Kind, readonly string[]>>

export const l = (en: string, de: string): L => ({ en, de })
export const ex = (software: L, trade: L, service: L): Examples => ({ software, trade, service })
export const exLines = (software: L[], trade: L[], service: L[]): ExampleLines => ({ software, trade, service })
export const exPicks = (software: string[], trade: string[], service: string[]): ExamplePicks => ({ software, trade, service })

/**
 * A placeholder says what belongs in a field and in which shape (plan §2). Tokens: {ex} is the
 * field's example for the chosen kind of company, {fieldId} an earlier answer, {row:column} a cell
 * of the same row. With several, the first whose tokens are all filled is shown.
 */
export type Placeholder = L | readonly L[]

export type Option = {
  id: string
  label: L
  text?: L
  /** Column or group on the page (action verbs). */
  group?: string
  /** An option of an earlier version of the list: shown only while it is circled, so nothing saved is lost. */
  legacy?: boolean
}
export type Column = {
  id: string
  label: L
  ex?: Examples[]
  type?: 'text' | 'select' | 'image' | 'color'
  options?: Option[]
  placeholder?: Placeholder
  optional?: boolean
}

/** A sentence frame: blanks are {fieldId}; the statement field joins it. */
export type Frame = { id: string; label: L; text: L }

type FieldBase = { id: string; label: L; hint?: L; placeholder?: Placeholder }

export type Field = FieldBase &
  (
    | {
        type: 'line' | 'text'
        ex?: Examples
        /** A sentence joined from other answers: {field id}. */
        join?: L
        result?: boolean
        /** Statement frames to choose from; `frameField` holds the chosen frame's id. */
        frames?: Frame[]
        frameField?: string
      }
    | { type: 'cards'; options: (Option & { text: L })[] }
    | { type: 'chips'; options: Option[]; max?: number; /** Thinking aid: not part of the decision. */ aid?: boolean }
    | {
        /** Options circled on the page, like on paper. */
        type: 'circle'
        options: Option[]
        groups?: { id: string; label: L }[]
        max?: number
        /** A `lines` field that holds the person's own additions to the list. */
        own?: string
        aid?: boolean
        ex?: ExamplePicks
      }
    | { /** Short lines written one under the other (ruled lines on paper). */ type: 'lines'; max: number; ex?: ExampleLines }
    | { type: 'scales'; options: { id: string; a: L; b: L }[] }
    | { type: 'rows'; columns: Column[]; min: number; max: number; add?: L; result?: boolean; /** Filled rows needed before it can be decided. */ minToDecide?: number }
    | { type: 'pick'; from: string; column: string }
    | { type: 'image' }
    | { type: 'map' }
    | { type: 'member' }
  )

/** The pillars, in order. Start comes before the framework; Show and Use after it. */
export type PillarId = 'start' | 'core' | 'positioning' | 'persona' | 'show' | 'use'
/** The nine parts of the framework (the workbook's page 1). */
export type PartId = 'purpose' | 'vision' | 'values' | 'audience' | 'market' | 'goals' | 'personality' | 'voice' | 'tagline'
/** What the decision model can say is wrong with an answer. */
export type Flaw = 'generic' | 'vague' | 'several' | 'inward' | 'off_question'
/** A typical answer people write in this step, and our tip for it. */
export type Mistake = { typical: L; tip: L }
/** Which page component draws the step (modules/brand/ui/guide/pages/). Without one, the fields are drawn one under the other. */
export type Diagram = 'golden' | 'causes' | 'verbs' | 'purpose' | 'horizon' | 'vision' | 'feelings' | 'valueList' | 'topValues'

export type Step = {
  id: string
  pillar: PillarId
  /** The framework part it belongs to. */
  part?: PartId
  /** The step number shown on the page (1.1 … 9.2). */
  number?: string
  /** The workbook page it follows. */
  page?: number
  /** Time hint, in minutes. */
  minutes?: number
  /** A thinking page (○): its answers feed a statement and are kept, but it is not decided on its own. */
  thinking?: boolean
  /** The statement step this thinking page feeds. */
  feeds?: string
  diagram?: Diagram
  title: L
  question: L
  help: L
  /** Why this part matters: two or three sentences. */
  why?: L
  /** Questions that make people think before they write. */
  think?: L[]
  /** What people typically write here, and where it goes wrong. */
  mistakes?: Mistake[]
  /** The tip shown when the decision model finds this flaw in the answer. */
  verdicts?: Partial<Record<Flaw, L>>
  fields: Field[]
  /** The step can be decided once these are filled (a thinking page counts as done). */
  needs: string[]
  /** The test of a good answer. */
  good?: L
  /** Only the person can know whether the test holds; they tick it. Otherwise the decision model judges the text. */
  fact?: boolean
  /** What the decision model reads: the fields that are the answer, and what a good one does. */
  judge?: { fields: string[]; criterion: string }
  /** The language model may suggest this field (a text, or rows of one column); `needs` are the answers it builds on. */
  suggest?: { field: string; column?: string; task: string; needs?: string[] }
  weak?: L
  better?: Examples
  /** A change in these steps asks for another look at this one. */
  after?: string[]
  /** Companies with a history say first what they have: the field it can become. */
  today?: string
  check?: 'canvas' | 'look'
}

export const PILLARS: { id: PillarId; title: L; question: L }[] = [
  { id: 'start', title: l('Start', 'Start'), question: l('What do you already have?', 'Was habt ihr schon?') },
  { id: 'core', title: l('Brand Core', 'Markenkern'), question: l('Why do we exist, where are we going, what do we stand for?', 'Warum gibt es uns, wohin wollen wir, wofür stehen wir?') },
  { id: 'positioning', title: l('Brand Positioning', 'Positionierung'), question: l('Who is it for, and why us?', 'Für wen ist es, und warum wir?') },
  { id: 'persona', title: l('Brand Persona', 'Persönlichkeit'), question: l('Who are we as a person, and how do we sound?', 'Wer sind wir als Mensch, und wie klingen wir?') },
  { id: 'show', title: l('Show', 'Zeigen'), question: l('How do we look?', 'Wie sehen wir aus?') },
  { id: 'use', title: l('Use', 'Anwenden'), question: l('How does everyone apply it?', 'Wie wenden es alle an?') },
]

/** The framework: three pillars × three parts, in the workbook's order. `statement` is the step whose answer fills the box. */
export const PARTS: { id: PartId; pillar: 'core' | 'positioning' | 'persona'; number: number; title: L; question: L; statement: string | null }[] = [
  { id: 'purpose', pillar: 'core', number: 1, title: l('Purpose', 'Zweck'), question: l('Why do we exist?', 'Warum gibt es uns?'), statement: 'purpose' },
  { id: 'vision', pillar: 'core', number: 2, title: l('Vision', 'Vision'), question: l('Where are we going?', 'Wohin wollen wir?'), statement: 'vision' },
  { id: 'values', pillar: 'core', number: 3, title: l('Values', 'Werte'), question: l('What do we stand for?', 'Wofür stehen wir?'), statement: 'values' },
  { id: 'audience', pillar: 'positioning', number: 4, title: l('Audience', 'Zielgruppe'), question: l('Who is it for?', 'Für wen ist es?'), statement: 'audience' },
  { id: 'market', pillar: 'positioning', number: 5, title: l('Market', 'Markt'), question: l('Why us and not the others?', 'Warum wir und nicht die anderen?'), statement: 'difference' },
  { id: 'goals', pillar: 'positioning', number: 6, title: l('Goals', 'Ziele'), question: l('How do people hear of us?', 'Wie erfährt man von uns?'), statement: null },
  { id: 'personality', pillar: 'persona', number: 7, title: l('Personality', 'Charakter'), question: l('Who are we as a person?', 'Wer sind wir als Mensch?'), statement: 'personality' },
  { id: 'voice', pillar: 'persona', number: 8, title: l('Voice', 'Stimme'), question: l('How do we sound?', 'Wie klingen wir?'), statement: 'voice' },
  { id: 'tagline', pillar: 'persona', number: 9, title: l('Tagline', 'Slogan'), question: l('What do we always say?', 'Was sagen wir immer?'), statement: 'messages' },
]

import type { BrainQueueItem } from '$lib/server/brain/intake/types'
import { defineDecisionKind } from '$lib/server/decisions/kind'
import { WIKI_NEW_PAGE_KINDS, type WikiNewPageKind, type WikiPageKind } from './types'

/**
 * The wiki compiler's closed-set questions (plan/phase-brain-wiki.md §4.1; decision shape picks
 * the engine): which pages an item changes, whether it needs a new page and of which kind, whether
 * it deserves its own `source` page, and whether it contradicts a claim. The LLM then only writes.
 *
 * Status `shadow`, and still the compiler ACTS on Clef's answer (the `observed` choice): the wiki is
 * served to no one until W4 (query path) and W6 (benchmark) decide, so shadow here means "no
 * person and no answer depends on it yet", and the decision log is what gets reviewed before the
 * kinds become `enforced`. There is no other judge to fall back to; no answer fails the item,
 * which the intake retries on a later tick.
 *
 * Every kind reads the item's title and text (sent to the model, never logged); the log keeps only
 * ids, versions and slugs.
 */

export const WIKI_STATE_CHARS = 8_000

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}\n…(truncated)` : text)

const itemState = (item: BrainQueueItem, max = WIKI_STATE_CHARS) =>
  JSON.stringify({
    source: `${item.sourceModule}.${item.sourceKind}`,
    title: item.title,
    text: clip(item.text, max),
  })

/**
 * `brain.wiki_contradicts` sends up to MAX_QUESTIONS_PER_REQUEST sections per Clef request, each
 * with its whole text, next to the item. Uncapped, a long document plus 8 long sections (the
 * company overview's grew with every *Disputed.* paragraph) outgrew the request's timeout and Clef
 * gave no answer (2026-12-10). Both are capped by size, never by content: the item at
 * WIKI_CONTRADICTS_STATE_CHARS, each section at WIKI_CONTRADICTS_SECTION_CHARS.
 */
export const WIKI_CONTRADICTS_STATE_CHARS = 4_000
export const WIKI_CONTRADICTS_SECTION_CHARS = 1_500

const itemLog = (item: BrainQueueItem) => ({ item: item.id, source: `${item.sourceModule}/${item.sourceKind}/${item.sourceId}`, version: item.version })

/** A page as Clef sees it when asked about it. */
export type WikiPageCard = { slug: string; kind: WikiPageKind; title: string; indexLine: string; headings: string[] }

export type WikiTouchesInput = { item: BrainQueueItem; page: WikiPageCard }

export const brainWikiTouches = defineDecisionKind<WikiTouchesInput, 'yes' | 'no'>({
  id: 'brain.wiki_touches',
  module: 'brain',
  title: 'Does this company source change this wiki page?',
  instructions:
    'A source shared with the whole company has just come in. The company wiki has a page described below. Does the source add, change or contradict something that belongs on this page?',
  choices: ['yes', 'no'],
  criteria: {
    yes: 'The source carries facts about what this page covers (its project, customer, product, decision, topic, or — for the company overview — what the company does, its customers, products or projects) that the page should now reflect.',
    no: 'The source does not concern what this page covers, or only mentions it in passing without anything new for the page.',
  },
  status: 'shadow',
  lowConfidence: 0,
  state: (i) => i.item.text + i.page.slug,
  batch: {
    state: (i) => itemState(i.item),
    question: (i) => `Page [[${i.page.slug}]] (${i.page.kind}) "${i.page.title}": ${i.page.indexLine}${i.page.headings.length ? ` Sections: ${i.page.headings.join(', ')}.` : ''}`,
  },
  logInput: (i) => ({ ...itemLog(i.item), page: i.page.slug }),
})

export type WikiNewPageChoice = WikiNewPageKind | 'none'
export type WikiNewPageInput = { item: BrainQueueItem; nearby: { slug: string; indexLine: string }[] }

export const brainWikiNewPage = defineDecisionKind<WikiNewPageInput, WikiNewPageChoice>({
  id: 'brain.wiki_new_page',
  module: 'brain',
  title: 'Does this company source need a new wiki page, and of which kind?',
  instructions:
    'A source shared with the whole company has just come in. The wiki pages nearest to it are listed. Is its main subject something the company wiki has no page for yet, and if so, which kind of page? The wiki tracks the work — never a page about what one person does.',
  choices: [...WIKI_NEW_PAGE_KINDS, 'none'],
  criteria: {
    project: 'Its main subject is a piece of work with a goal (a project, initiative, engagement) that has no page yet.',
    outcome: 'Its main subject is a decision taken or a result reached that has no page yet.',
    stakeholder: 'Its main subject is a customer, partner, investor or supplier organisation that has no page yet.',
    topic: 'Its main subject is a theme or line of thought the company works on that has no page yet.',
    product: 'Its main subject is something the company offers that has no page yet.',
    glossary: 'Its main subject is a company-specific term and its meaning, with no page yet.',
    none: 'Its subject already has a page among those listed, it has no lasting subject, or its subject is a person.',
  },
  status: 'shadow',
  lowConfidence: 0,
  state: (i) =>
    JSON.stringify({
      source: JSON.parse(itemState(i.item)),
      nearbyPages: i.nearby.map((p) => `[[${p.slug}]] ${p.indexLine}`),
    }),
  logInput: (i) => ({ ...itemLog(i.item), nearby: i.nearby.map((p) => p.slug) }),
})

export const brainWikiSourcePage = defineDecisionKind<BrainQueueItem, 'yes' | 'no'>({
  id: 'brain.wiki_source_page',
  module: 'brain',
  title: 'Is this company source substantial enough for its own summary page?',
  instructions: 'A source shared with the whole company has just come in. Does it deserve its own summary page in the company wiki?',
  choices: ['yes', 'no'],
  criteria: {
    yes: 'A substantial document — a plan, report, spec, policy, proposal, analysis or a long page — whose content colleagues would want summarised on its own.',
    no: 'A short note, a single message, a stub, or something whose content fits entirely into the pages it touches.',
  },
  status: 'shadow',
  lowConfidence: 0,
  state: itemState,
  logInput: itemLog,
})

export type WikiContradiction = 'consistent' | 'supersedes' | 'disputes'
export type WikiClaimInput = { item: BrainQueueItem; slug: string; anchor: string; heading: string; text: string }

export const brainWikiContradicts = defineDecisionKind<WikiClaimInput, WikiContradiction>({
  id: 'brain.wiki_contradicts',
  module: 'brain',
  title: 'Does this company source contradict a claim on a wiki page?',
  instructions:
    'A source shared with the whole company has come in (or, in the nightly lint, a source cited on a linked page that is newer than the section). Below is one section of a company wiki page. Does the source state that something the section claims is no longer true, or state the opposite as a fact? Adding to a claim is not contradicting it: a plan, idea, proposal, experiment, learning or new prospect that widens or explores beyond what the section says leaves the section true. A source from "brain.correction" is a colleague telling the brain what is true now: where it conflicts with the section, it supersedes it.',
  choices: ['consistent', 'supersedes', 'disputes'],
  criteria: {
    consistent:
      'The section stays true next to the source: the source agrees, adds, extends, proposes, plans, explores or reports a learning or a new direction (e.g. a further customer group, persona, sector or prospect) without stating that the section’s claim no longer holds — or it says nothing about the section at all.',
    supersedes:
      'The source states as a fact that what the section claims has changed (a changed price, date, owner, status, target or decision), or it is a "brain.correction" that conflicts with the section: the newer fact replaces the old one.',
    disputes:
      'Only when the source and the section state incompatible facts about the same thing at the same time, as facts (not a plan against a plan, not an idea against a decision), and the source does not say which is current.',
  },
  status: 'shadow',
  lowConfidence: 0,
  state: (i) => i.item.text + i.slug + i.anchor,
  batch: {
    state: (i) => itemState(i.item, WIKI_CONTRADICTS_STATE_CHARS),
    question: (i) => `Section "${i.heading}" of [[${i.slug}]]:\n${clip(i.text, WIKI_CONTRADICTS_SECTION_CHARS)}`,
  },
  logInput: (i) => ({ ...itemLog(i.item), page: i.slug, section: i.anchor }),
})

// ─── the nightly lint's kinds (plan §4.3, W5; shadow and acted on, as above) ──

const sectionsState = (sections: { slug: string; heading: string; text: string }[]) =>
  sections.map((s) => `[[${s.slug}]] "${s.heading}": ${s.text.length > 2_000 ? `${s.text.slice(0, 2_000)}…` : s.text}`)

export type WikiDeservesPageInput = { slug: string; mentions: { slug: string; heading: string; text: string }[] }

export const brainWikiDeservesPage = defineDecisionKind<WikiDeservesPageInput, 'yes' | 'no'>({
  id: 'brain.wiki_deserves_page',
  module: 'brain',
  title: 'Does this subject linked from several wiki pages deserve its own page?',
  instructions:
    'Several company wiki pages link [[slug]] below, but there is no page with that slug. The sections that link it are listed. Is the subject something the company works with lastingly enough — a project, an outcome, a customer or partner, a topic, a product or a company term — to deserve its own page, written from the sources of those sections? The wiki tracks the work — never a page about what one person does.',
  choices: ['yes', 'no'],
  criteria: {
    yes: 'The sections say enough about a lasting subject of the company’s work that a page of its own would help the brain know the company.',
    no: 'The subject is passing, only named in passing, about one person, or the sections say too little about it to write a page.',
  },
  status: 'shadow',
  lowConfidence: 0,
  state: (i) => JSON.stringify({ slug: i.slug, linkedFrom: sectionsState(i.mentions) }),
  logInput: (i) => ({ slug: i.slug, from: [...new Set(i.mentions.map((m) => m.slug))] }),
})

export const WIKI_GAPS = ['owner', 'outcome', 'status', 'none'] as const
export type WikiGap = (typeof WIKI_GAPS)[number]
export type WikiGapInput = { slug: string; kind: WikiPageKind; title: string; sections: { heading: string; text: string }[] }

export const brainWikiGap = defineDecisionKind<WikiGapInput, WikiGap>({
  id: 'brain.wiki_gap',
  module: 'brain',
  title: 'Does this wiki page lack something the company would know?',
  instructions:
    'Below is a page of the company wiki (a project, outcome, product or customer/partner). Does it lack something a colleague could simply tell — and if so, which one thing matters most?',
  choices: WIKI_GAPS,
  criteria: {
    owner: 'The page does not say who owns or leads this work, and it is work someone must own.',
    outcome: 'The page describes something that was decided, tried or delivered, but not what came of it.',
    status: 'The page does not say where this stands now (planned, running, paused, done), and it is ongoing work.',
    none: 'The page already says who owns it, where it stands and what came of it — or none of these apply to it.',
  },
  status: 'shadow',
  lowConfidence: 0,
  state: (i) => JSON.stringify({ page: `[[${i.slug}]] (${i.kind}) ${i.title}`, sections: i.sections.map((s) => `${s.heading}: ${s.text.length > 2_000 ? `${s.text.slice(0, 2_000)}…` : s.text}`) }),
  logInput: (i) => ({ page: i.slug }),
})


// ─── filing answers back (W4) ──

export type WikiFileWorthyInput = { question: string; answer: string; sources: { title: string }[] }

/**
 * W4 (§4.2 "filing answers back"): is an answer the brain gave durable company knowledge worth a
 * topic page? Asked only after the structure check passed (every citation is company-audience).
 * Shadow, and acted on like W3's kinds: the wiki itself is in shadow until W6.
 */
export const brainWikiFileWorthy = defineDecisionKind<WikiFileWorthyInput, 'yes' | 'no'>({
  id: 'brain.wiki_file_worthy',
  module: 'brain',
  title: 'Is this answer durable company knowledge worth a wiki page?',
  instructions:
    'The assistant answered a question from content shared with the whole company. Should the answer be kept as a page of the company wiki, so the next question like it is answered from the page?',
  choices: ['yes', 'no'],
  criteria: {
    yes: 'The answer synthesises lasting knowledge about the company (how something works, what was decided and why, how projects, customers or products relate) that colleagues will ask about again.',
    no: 'The answer is a one-off (a lookup, a status that will change tomorrow, small talk), restates a single page, or is about what one person did.',
  },
  status: 'shadow',
  lowConfidence: 0,
  state: (i) => JSON.stringify({ question: i.question, answer: i.answer.slice(0, WIKI_STATE_CHARS), sources: i.sources.map((s) => s.title) }),
  logInput: (i) => ({ sources: i.sources.length, answerChars: i.answer.length }),
})

export const WIKI_DECISION_KINDS = [brainWikiTouches, brainWikiNewPage, brainWikiSourcePage, brainWikiContradicts, brainWikiFileWorthy, brainWikiDeservesPage, brainWikiGap] as const

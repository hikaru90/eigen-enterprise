// COPY of decision-kinds.ts in hikaru90/ee-mod-brand (v1.1.0, pinned in modules.lock.json); only the import
// paths differ (eigen-sdk/official = contracts/sdk/official). The core's catalog needs the module's
// kinds at load, before any bundle is imported; modules/decision-kinds.spec.ts checks this copy against
// the locked bundle's text. Change it only together with a new pin of the module.
import type { DecisionKindSpecFull } from '../../contracts/sdk/official'

/**
 * Brand's decision kinds (plan/phase-company-brain.md §5; plan/phase-brand-process.md §7): every
 * closed question of the brand process goes to Clef — is this answer good or what is wrong with it,
 * do two parts fit, does an answer still hold after a change, keep / sharpen / replace what exists,
 * which values show in what the company wrote, where does its voice sit, did a reader get it. The
 * language model only writes suggestions, and Clef judges those too.
 *
 * ENFORCED from the start: there is no current judge, and no answer changes the guideline. Clef's
 * answer is shown beside the text; the decider decides, also against it.
 *
 * Every question is asked in a batch about one state. The log keeps ids (step, pair, value), never
 * what the company wrote.
 *
 * Plain specs (eigen-sdk/official, DecisionKindSpecFull): the core's catalog (modules/decision-kinds.ts)
 * makes them kinds, and the module asks through ctx.decisions (guide/review.ts liveGuideDecide).
 */

export type GuideQuestion = {
  /** What every question of the call reads. */
  state: string
  /** This question's own part. */
  question: string
  /** What the log keeps: which step, pair, value … */
  log: Record<string, string>
}

const COMMON = {
  module: 'brand',
  status: 'enforced',
  lowConfidence: 0,
  task: 'branding.guide_review',
  state: (i: GuideQuestion) => `${i.state}\n\n${i.question}`,
  batch: { state: (i: GuideQuestion) => i.state, question: (i: GuideQuestion) => i.question },
  logInput: (i: GuideQuestion) => i.log,
} as const

const SETTING = 'A company, large or small and of any trade, is writing its brand guideline step by step, in its own language.'

export type GuideAnswerChoice = 'good' | 'generic' | 'vague' | 'several' | 'inward' | 'off_question'

export const brandGuideAnswer: DecisionKindSpecFull<GuideQuestion, GuideAnswerChoice> = {
  ...COMMON,
  id: 'brand.guide_answer',
  title: 'Is this answer in the brand guideline good, or what is wrong with it?',
  instructions: `${SETTING} Judge the answer below against what a good answer to this step does. A short, plain answer in simple words can be good; do not ask for more than the step needs. If something is wrong, name the main thing.`,
  choices: ['good', 'generic', 'vague', 'several', 'inward', 'off_question'],
  criteria: {
    good: 'It does what a good answer to this step does.',
    generic: 'Many other companies, or a competitor, could say exactly the same.',
    vague: 'It stays abstract: nothing in it could be pictured, checked or followed.',
    several: 'It tries to say several things at once where the step asks for one.',
    inward: 'It praises or describes the company where the step asks about the customer or about what can be seen from outside.',
    off_question: 'It does not answer the question of this step.',
  },
}

export const brandGuideFit: DecisionKindSpecFull<GuideQuestion, 'fits' | 'conflicts' | 'cannot_tell'> = {
  ...COMMON,
  id: 'brand.guide_fit',
  title: 'Do these two parts of the brand fit together?',
  instructions: `${SETTING} Do the two parts named below fit together?`,
  choices: ['fits', 'conflicts', 'cannot_tell'],
  criteria: {
    fits: 'The two parts support each other, or at least nothing in one speaks against the other.',
    conflicts: 'One part contradicts the other, or does not do for the other what the question asks.',
    cannot_tell: 'Too little is written in one of them to say.',
  },
}

export const brandGuideHolds: DecisionKindSpecFull<GuideQuestion, 'holds' | 'rewrite'> = {
  ...COMMON,
  id: 'brand.guide_holds',
  title: 'Does this decided answer still hold after an earlier one changed?',
  instructions: `${SETTING} An earlier answer was changed after this one was decided. Does the decided answer still fit what is written now?`,
  choices: ['holds', 'rewrite'],
  criteria: {
    holds: 'It is still true and still fits the company’s other answers as they are now.',
    rewrite: 'It speaks about something or someone the changed answers no longer say, or contradicts them.',
  },
}

export const brandGuideToday: DecisionKindSpecFull<GuideQuestion, 'keep' | 'sharpen' | 'replace'> = {
  ...COMMON,
  id: 'brand.guide_today',
  title: 'Should the company keep, sharpen or replace this existing brand text?',
  instructions: `${SETTING} It already has a text for this step. What should it do with it?`,
  choices: ['keep', 'sharpen', 'replace'],
  criteria: {
    keep: 'It already does what a good answer to this step does.',
    sharpen: 'It has a true, own core that is worth keeping but says it too broadly or vaguely.',
    replace: 'It has nothing of this company’s own in it, or it does not answer this step.',
  },
}

export const brandGuideValue: DecisionKindSpecFull<GuideQuestion, 'shown' | 'not_shown'> = {
  ...COMMON,
  id: 'brand.guide_value',
  title: 'Does what the company wrote about itself show this value?',
  instructions: `${SETTING} Does what it wrote about itself, its customers and its work show that it lives by the value below?`,
  choices: ['shown', 'not_shown'],
  criteria: {
    shown: 'Something it does, says or gives up shows this value.',
    not_shown: 'Nothing written points to this value in particular.',
  },
}

export const GUIDE_SCALE_CHOICES = ['s1', 's2', 's3', 's4', 's5', 's6'] as const
export const brandGuideScale: DecisionKindSpecFull<GuideQuestion, (typeof GUIDE_SCALE_CHOICES)[number]> = {
  ...COMMON,
  id: 'brand.guide_scale',
  title: 'Where does the company’s voice sit on this scale?',
  instructions: `${SETTING} Given its personality, its audience and the texts it wrote, where should its voice sit on the scale below?`,
  choices: GUIDE_SCALE_CHOICES,
  criteria: {
    s1: 'Fully the first word of the scale.',
    s2: 'Clearly the first word.',
    s3: 'A little more the first word than the second.',
    s4: 'A little more the second word than the first.',
    s5: 'Clearly the second word.',
    s6: 'Fully the second word of the scale.',
  },
}

export const brandGuideReader: DecisionKindSpecFull<GuideQuestion, 'both' | 'audience_only' | 'difference_only' | 'neither'> = {
  ...COMMON,
  id: 'brand.guide_reader',
  title: 'Did this reader understand who the brand is for and what is different?',
  instructions: `${SETTING} Someone from the audience read the canvas and said in their own words who it is for and what is different. Compare that with what the company means.`,
  choices: ['both', 'audience_only', 'difference_only', 'neither'],
  criteria: {
    both: 'They named the audience and the difference as the company means them, in whatever words.',
    audience_only: 'They got who it is for, but not what is different.',
    difference_only: 'They got what is different, but not who it is for.',
    neither: 'They got neither.',
  },
}

/** A rule of the design system about the words, asked of a finished post (design/service.ts). */
export const brandDesignRule: DecisionKindSpecFull<GuideQuestion, 'follows' | 'breaks' | 'cannot_tell'> = {
  ...COMMON,
  id: 'brand.design_rule',
  title: 'Do the words of this post keep to the company’s rule?',
  instructions: 'A company checks the words of a social media post against one of its own rules. Judge only what is written on the post. A rule about something the post does not touch is followed.',
  choices: ['follows', 'breaks', 'cannot_tell'],
  criteria: {
    follows: 'The words keep to the rule, or the rule is about something they do not touch.',
    breaks: 'Something written on the post does what the rule forbids, or clearly fails to do what it asks for.',
    cannot_tell: 'The words alone do not show it: someone would have to know the company or look at the picture.',
  },
}

const SITE = 'A program measured a company’s website so that the company’s posts, slides and emails can look like it.'
const siteKind = { ...COMMON, task: 'branding.extract' } as const

/** What a colour of the company's website is for (extract/site/decide.ts). */
export type SiteColorKind = 'main' | 'box' | 'accent' | 'support' | 'text' | 'page_only'
export const brandSiteColor: DecisionKindSpecFull<GuideQuestion, SiteColorKind> = {
  ...siteKind,
  id: 'brand.site_color',
  title: 'What is this colour of the company’s website for?',
  instructions: `${SITE} Which job does the colour below have on the site?`,
  choices: ['main', 'box', 'accent', 'support', 'text', 'page_only'],
  criteria: {
    main: 'The company’s leading colour: its most important buttons and its strongest areas are painted in it.',
    box: 'A quiet ground, mostly neutral or pale, that boxes, tiles and panels lie on.',
    accent: 'A colourful tone used on purpose in few places to make something stand out: a notice, one tile among many, a marker, a badge.',
    support: 'A further tone that clearly belongs to the company’s look and returns on larger areas next to the main colour.',
    text: 'It is only the colour letters are set in.',
    page_only: 'It belongs to one thing on this page and not to the company’s look: a status dot, a cookie note, a partner’s logo, an error message.',
  },
}

/** Which button is the one people are meant to press. */
export type SiteButtonKind = 'main' | 'second' | 'other'
export const brandSiteButton: DecisionKindSpecFull<GuideQuestion, SiteButtonKind> = {
  ...siteKind,
  id: 'brand.site_button',
  title: 'Which button of the company’s website is this?',
  instructions: `${SITE} Which role does the button style below have among the site’s buttons?`,
  choices: ['main', 'second', 'other'],
  criteria: {
    main: 'The filled button for the step the company wants visitors to take most: start, buy, book, get in touch. On a page with light and dark areas it is the version for the page’s own background.',
    second: 'The quieter button beside it, on the page’s own background: an outline, or a pale fill.',
    other: 'Something else: the version for areas in the opposite brightness, navigation, a cookie note, a login service, a search field, a link to jump to the content.',
  },
}

/** Which boxes of the site are worth using again. */
export type SiteBoxKind = 'tile' | 'notice' | 'highlight' | 'page_only'
export const brandSiteBox: DecisionKindSpecFull<GuideQuestion, SiteBoxKind> = {
  ...siteKind,
  id: 'brand.site_box',
  title: 'Is this box of the company’s website worth using again?',
  instructions: `${SITE} What is the box below? Judge by its size, how often it comes and its words.`,
  choices: ['tile', 'notice', 'highlight', 'page_only'],
  criteria: {
    tile: 'A plain box that comes several times and holds one point each, mostly a title and a sentence: features, benefits, topics, steps.',
    notice: 'A small box in a striking colour with a short message that should not be missed: a bonus, an offer, a deadline, news.',
    highlight: 'A one-off card in a striking colour or gradient that carries what the company stands for or promises, such as a seal, a claim with a short list, a guarantee.',
    page_only: 'It only makes sense on this page: a price plan, a form, a profile of a person, a list of questions, a frame around a picture or a product demo, navigation.',
  },
}

export const BRAND_DECISION_KINDS = [brandGuideAnswer, brandGuideFit, brandGuideHolds, brandGuideToday, brandGuideValue, brandGuideScale, brandGuideReader, brandDesignRule, brandSiteColor, brandSiteButton, brandSiteBox] as const

// COPY of decision-kinds.ts and keyword-plan/decision-kinds.ts in hikaru90/ee-mod-search-console (v0.3.2,
// pinned in modules.lock.json); only the import paths differ (eigen-sdk/official = contracts/sdk/official).
// The core's catalog needs the module's kinds at load, before any bundle is imported;
// modules/decision-kinds.spec.ts checks this copy against the locked bundle's text. Change it only
// together with a new pin of the module.
import type { DecisionKindSpec } from '../../contracts/sdk/official'

// ---- decision-kinds.ts (search_console.suggest_subpages) -------------------------------------------

/**
 * The SEO module's decision kinds (plan/phase-seo-modules.md §2.3; AGENTS.md "decision shape picks
 * the engine"). search_console.suggest_subpages asks which subpages the site's search queries call
 * for. Every judgement in it is a closed set, so Jev decides; there is no LLM call (owner,
 * 2026-12-14: "heavily use decision models instead of LLM calls"). Code only gathers the numbers,
 * groups by Jev's answers and formats the result.
 *
 *  - `search_console.query_coverage`: per search query (with the landing pages' content from the site
 *    inventory, site/), does a page the site already has answer it,
 *    does it call for a page of its own, or is it no topic for a page (the company's own name, a
 *    navigational or too vague search, unrelated to the site)?
 *  - `search_console.same_page`: two queries that each call for a page of their own — would one
 *    page answer both? Asked pairwise (the set of groups differs per call), as brain.entity_same.
 *
 * Both ENFORCED from the start: there is no current judge, and nothing is acted on — the tool only
 * returns suggestions a person reads. The log keeps the queries and URLs (search terms people typed
 * into Google about the company's site; admins and members see them on the SEO page anyway).
 *
 * Plain specs (contracts/sdk/official/decisions.ts): the core's catalog (modules/decision-kinds.ts)
 * makes them kinds with defineDecisionKind; live.ts asks them through ctx.decisions.
 */

/** What a page of the site is about, from the site inventory (site/): its outline and opening text. */
export type PageContent = {
  /** The page's canonical URL (two URLs with one canonical are one page). */
  url: string
  title: string | null
  h1: string | null
  /** At most PAGE_H2S_SHOWN. */
  h2s: string[]
  /** The start of its main text, at most PAGE_EXCERPT_CHARS. */
  excerpt: string
  lang: string | null
}

/** One page a query led to: its content, the query's numbers on it, and what else brings people there. */
export type LandingPage = PageContent & {
  impressions: number
  position: number | null
  /** The page's own top queries (by impressions), without this one. */
  topQueries: string[]
}

/** A page of the site in the overview Jev reads: URL, title and H1. */
export type SitePageLine = { url: string; title: string | null; h1: string | null }

export type QueryCoverageInput = {
  siteUrl: string
  query: string
  clicks: number
  impressions: number
  ctr: number | null
  position: number | null
  /** Where Google sent people for this query, most impressions first (at most QUERY_COVERAGE_PAGES). */
  landing: LandingPage[]
  /** The site's indexable pages (at most SITE_PAGES_SHOWN), so Jev sees what exists beyond the landing pages. */
  sitePages: SitePageLine[]
}

export type QueryCoverageChoice = 'answered' | 'needs_own_page' | 'not_a_topic'
export const QUERY_COVERAGE_CHOICES = ['answered', 'needs_own_page', 'not_a_topic'] as const satisfies readonly QueryCoverageChoice[]

export const QUERY_COVERAGE_PAGES = 3
export const SITE_PAGES_SHOWN = 150
export const PAGE_H2S_SHOWN = 12
export const PAGE_EXCERPT_CHARS = 500

const num = (n: number | null, digits = 1) => (n === null ? '(none)' : n.toFixed(digits))
const none = (s: string | null) => s ?? '(none)'

const landingText = (l: LandingPage) =>
  [
    `- ${l.url}${l.lang ? ` (language ${l.lang})` : ''}`,
    `  title: ${none(l.title)}`,
    `  main heading: ${none(l.h1)}`,
    `  sections: ${l.h2s.length ? l.h2s.join(' | ') : '(none)'}`,
    `  text begins: ${l.excerpt || '(no text)'}`,
    `  this search here: ${l.impressions} impressions, average position ${num(l.position)}`,
    `  the page's own top searches: ${l.topQueries.length ? l.topQueries.map((q) => `"${q}"`).join(', ') : '(none shown)'}`,
  ].join('\n')

const siteLine = (p: SitePageLine) => `- ${p.url} — ${none(p.title)}${p.h1 && p.h1 !== p.title ? ` / ${p.h1}` : ''}`

export const QUERY_COVERAGE_DEF: DecisionKindSpec<QueryCoverageInput, QueryCoverageChoice> = {
  id: 'search_console.query_coverage',
  module: 'search_console',
  title: 'Does a page answer this search, or does it need its own page?',
  instructions:
    'A company wants to know which new subpages of its website would serve what people search for on Google. Below is one search that showed the site in Google, its numbers, the pages Google sent it to — with their title, headings and opening text and what else they are found for — and the site’s other pages. Does a page the site already has answer this search, does the search call for a page of its own, or is it no topic for a page at all? Judge by what the pages are about, not by words they share with the search. A weak position (a high number) or few clicks on a page that is mainly about something else means that page does not really answer this search.',
  choices: QUERY_COVERAGE_CHOICES,
  criteria: {
    answered:
      'A page the site already has is about exactly what this search asks for — its title, main heading or sections cover it — so improving that page, not a new one, is the way to serve the search.',
    needs_own_page:
      'The search asks for a distinct topic, product, service, place, question or need that fits what the site is about, and no page the site has is about it: it only lands on a general page (the home page, an overview) or on a page about something else, and no other page’s title or headings cover it.',
    not_a_topic:
      'No page should be made for it: the search is just the company’s or a person’s name, a navigational search for the site itself, too vague or too broad to answer with one page, a typo of one of those, or unrelated to what the site is about.',
  },
  status: 'enforced',
  lowConfidence: 0,
  state: (i) =>
    [
      `Site: ${i.siteUrl}`,
      '',
      `# The search`,
      `"${i.query}"`,
      `${i.impressions} impressions, ${i.clicks} clicks, click rate ${i.ctr === null ? '(none)' : `${(i.ctr * 100).toFixed(1)} %`}, average position ${num(i.position)} (1 = top)`,
      '',
      '# Pages Google showed for it',
      i.landing.map(landingText).join('\n') || '(none)',
      '',
      `# The site's pages${i.sitePages.length >= SITE_PAGES_SHOWN ? ` (the first ${SITE_PAGES_SHOWN})` : ''}: URL — title / main heading`,
      i.sitePages.map(siteLine).join('\n') || '(none)',
    ].join('\n'),
  logInput: (i) => ({ siteUrl: i.siteUrl, query: i.query, impressions: i.impressions, landing: i.landing.map((l) => l.url) }),
}

export type SamePageInput = {
  siteUrl: string
  query: string
  /** The group so far: its lead query first (most impressions), then the others. */
  group: string[]
  /** Pages of the site Google showed for both the new search and the group (canonical URLs). */
  sharedPages: string[]
}

export type SamePageChoice = 'one_page' | 'separate_pages'
export const SAME_PAGE_CHOICES = ['one_page', 'separate_pages'] as const satisfies readonly SamePageChoice[]

export const SAME_PAGE_DEF: DecisionKindSpec<SamePageInput, SamePageChoice> = {
  id: 'search_console.same_page',
  module: 'search_console',
  title: 'Would one new page answer both searches?',
  instructions:
    'A company plans new subpages for its website from what people search on Google. Each search below calls for a page the site does not have yet. Would one page answer the new search together with the group of searches below, or does the new search need a page of its own? Google showing the same pages of the site for both is a hint that they are one topic, not proof.',
  choices: SAME_PAGE_CHOICES,
  criteria: {
    one_page:
      'The new search asks for the same thing as the group: the same topic, product, service, place or question, only worded differently, in another language, singular/plural, or a narrower part a page about the group would naturally cover.',
    separate_pages:
      'The new search asks for something else than the group — a different topic, product, service, place, audience or question — so a page about the group would not answer it, or would have to be about two things.',
  },
  status: 'enforced',
  lowConfidence: 0,
  state: (i) =>
    [
      `Site: ${i.siteUrl}`,
      '',
      '# The new search',
      `"${i.query}"`,
      '',
      '# The group (the first is its main search)',
      i.group.map((q) => `- "${q}"`).join('\n'),
      '',
      '# Pages of the site Google showed for both',
      i.sharedPages.map((u) => `- ${u}`).join('\n') || '(none)',
    ].join('\n'),
  logInput: (i) => ({ siteUrl: i.siteUrl, query: i.query, group: i.group, sharedPages: i.sharedPages }),
}

// ---- keyword-plan/decision-kinds.ts (search_console.keyword_plan) ----------------------------------

/**
 * The SEO module's decision kind (AGENTS.md "decision shape picks the engine"): for a keyword
 * someone wants to rank for, does one of our pages answer what the searcher is looking for? A
 * closed set, so Jev — never a substring or keyword match. The keyword plan (plan.ts) asks it per
 * candidate page; levers.ts turns the answers into the move by a fixed table.
 *
 * Enforced from the start: there is no current judge, and nothing is acted on — the answer only
 * shapes a proposal a person reads before anything on the website changes.
 *
 * A plain spec (contracts/sdk/official/decisions.ts): the core's catalog (modules/decision-kinds.ts)
 * makes it a kind; the tool asks it through ctx.decisions.
 */

export type PageFit = 'answers' | 'partly' | 'off_topic'
export const PAGE_FIT_CHOICES = ['answers', 'partly', 'off_topic'] as const satisfies readonly PageFit[]

export type PageFitInput = {
  keyword: string
  url: string
  /** The page's title, headings (H1 then H2s) and text from the site reading; null / [] when only Google's numbers know it. */
  title: string | null
  headings: string[]
  text: string | null
  /** Other searches Google showed this page for (most impressions first). */
  queries: string[]
}

/** How much of a page's text Jev reads (the opening carries what the page is about). */
export const PAGE_FIT_TEXT_CHARS = 2_000

export const PAGE_FIT_DEF: DecisionKindSpec<PageFitInput, PageFit> = {
  id: 'search_console.page_fit',
  module: 'search_console',
  title: 'Does this page answer the search?',
  instructions:
    'A company wants its website to be found on Google for the search below. Judge whether this page of its website is the page a person typing that search wants to land on: does the page answer what they are looking for?',
  choices: PAGE_FIT_CHOICES,
  criteria: {
    answers: 'The page is about exactly what the search asks for: a person who typed it would find their answer, product or service on this page.',
    partly: 'The page is about a related or broader topic: it touches what the search asks for, but the person would have to look further for their actual answer.',
    off_topic: 'The page is about something else; the search has little or nothing to do with it.',
  },
  status: 'enforced',
  lowConfidence: 0,
  state: (i) =>
    [
      `Search: ${i.keyword}`,
      `Page address: ${i.url}`,
      i.title === null ? 'Page title: (not known)' : `Page title: ${i.title}`,
      i.headings.length ? `Page headings: ${i.headings.join(' | ')}` : 'Page headings: (not known)',
      i.queries.length ? `Other searches Google shows this page for: ${i.queries.join('; ')}` : 'Other searches Google shows this page for: none known',
      i.text === null ? 'Page text: (not known)' : `Page text (opening):\n${i.text.slice(0, PAGE_FIT_TEXT_CHARS)}`,
    ].join('\n'),
  // A public website page and a search term: nothing private; the text stays out of the log.
  logInput: (i) => ({ keyword: i.keyword, url: i.url, title: i.title }),
}

// ---- the search's intent ---------------------------------------------------------------------------

/**
 * What does a person typing this search want (Google's Search Quality Rater Guidelines: Know, Do,
 * Website, Visit-in-Person), with searches for the company itself split out: their click-through
 * rate has its own, much higher baseline (Advanced Web Ranking 2025; Amsive 2025), so they are left
 * out of the CTR benchmark and never judged against it. A search for another website is not ours to
 * win. Asked for the keyword and for the site's busiest queries (the site's own CTR curve).
 */
export type QueryIntent = 'brand' | 'know' | 'do' | 'visit' | 'other_website'
export const QUERY_INTENT_CHOICES = ['brand', 'know', 'do', 'visit', 'other_website'] as const satisfies readonly QueryIntent[]

export type QueryIntentInput = {
  query: string
  /** The site the search led to (e.g. sc-domain:example.com). */
  siteUrl: string
  /** The site's pages Google showed for it (at most a few). */
  pages: string[]
}

export const QUERY_INTENT_DEF: DecisionKindSpec<QueryIntentInput, QueryIntent> = {
  id: 'search_console.query_intent',
  module: 'search_console',
  title: 'What does this search want?',
  instructions:
    'A person typed the search below into Google, and Google showed them this company’s website. What does the person want?',
  choices: QUERY_INTENT_CHOICES,
  criteria: {
    brand: 'They are looking for this company itself or one of its own named products or people: the company’s name, a misspelling of it, or its name with a word like login, pricing or contact.',
    know: 'They want information: an answer, an explanation, a how-to, a comparison or ideas — without naming this company.',
    do: 'They want to do something: buy, sign up, book, hire, download, get a quote or try a kind of product or service — without naming this company.',
    visit: 'They want to go to a physical place near them, such as a shop, office or venue of a kind.',
    other_website: 'They are looking for a different, specific website, company or product that is not this company.',
  },
  status: 'enforced',
  lowConfidence: 0,
  state: (i) => [`Search: ${i.query}`, `Company website: ${i.siteUrl}`, `Pages of it Google showed: ${i.pages.join('; ') || 'none known'}`].join('\n'),
  logInput: (i) => ({ query: i.query, siteUrl: i.siteUrl }),
}

// ---- two competing pages ---------------------------------------------------------------------------

/**
 * Two of our pages both answer the keyword and both take real impressions for it. Google: merge
 * with a 301 only when one page is redundant (move its unique content first); pages that serve
 * different needs stay, each sharpened to its own need (consolidate-duplicate-urls; Mueller 2025:
 * several pages in one result "doesn't seem problematic").
 */
export type PagesRedundancy = 'redundant' | 'distinct'
export const PAGES_REDUNDANCY_CHOICES = ['redundant', 'distinct'] as const satisfies readonly PagesRedundancy[]

export type PagesRedundancyInput = {
  keyword: string
  a: { url: string; title: string | null; text: string | null }
  b: { url: string; title: string | null; text: string | null }
}

const pageState = (label: string, p: PagesRedundancyInput['a']) =>
  [`${label} address: ${p.url}`, `${label} title: ${p.title ?? '(not known)'}`, p.text === null ? `${label} text: (not known)` : `${label} text (opening):\n${p.text.slice(0, PAGE_FIT_TEXT_CHARS / 2)}`].join('\n')

export const PAGES_REDUNDANCY_DEF: DecisionKindSpec<PagesRedundancyInput, PagesRedundancy> = {
  id: 'search_console.pages_redundancy',
  module: 'search_console',
  title: 'Are these two pages the same page?',
  instructions:
    'Two pages of one website both answer the search below, and Google shows both for it. Would a visitor lose anything if one of them were folded into the other?',
  choices: PAGES_REDUNDANCY_CHOICES,
  criteria: {
    redundant: 'They serve the same need for the same visitor; one is an older, thinner or duplicate version of the other, and a single page would serve that visitor better.',
    distinct: 'Each serves its own need or audience (for example a guide and a product page, or two different products), so both should stay, each clearly about its own thing.',
  },
  status: 'enforced',
  lowConfidence: 0,
  state: (i) => [`Search: ${i.keyword}`, pageState('Page A', i.a), pageState('Page B', i.b)].join('\n\n'),
  logInput: (i) => ({ keyword: i.keyword, a: i.a.url, b: i.b.url }),
}

/** Every SEO kind, for the core's catalog (modules/decision-kinds.ts). */
export const SEARCH_CONSOLE_DECISION_KINDS = [QUERY_COVERAGE_DEF, SAME_PAGE_DEF, PAGE_FIT_DEF, QUERY_INTENT_DEF, PAGES_REDUNDANCY_DEF] as const

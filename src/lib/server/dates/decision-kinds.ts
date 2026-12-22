import { defineDecisionKind } from '$lib/server/decisions/kind'

/**
 * "Describe a date" in the date field (owner 2026-12-22): a date is a closed set once the calendar is laid out, so
 * Clef decides it — the month, then the day in it — never the chat model and never a keyword rule (AGENTS.md:
 * the decision shape picks the engine). parse.ts lays out the candidates. Enforced: there is no current judge, and
 * nothing is saved; the person sees the date in the field. The log never keeps what they typed.
 */

export type DateWords = {
  userId: string
  /** What the person typed or said. */
  text: string
  /** Their now, as words: "Tuesday, 22 December 2026, 15:20 (Europe/Berlin)". */
  now: string
}
/** Choices laid out from the calendar for this call: key → what it is. */
export type DateOffer = DateWords & { offer: Record<string, string> }

const said = (i: DateWords) => ['# What the person said', i.text, '', '# Their now', i.now].join('\n')
const INTRO =
  'A person describes one date in their own words, in any language, to fill in a date field. Count relative words from their now; a weekday without more means the next one to come, a date without a year the next one to come unless the words speak of the past.'

const offered = (id: string, title: string, instructions: string) =>
  defineDecisionKind<DateOffer, string>({
    id,
    module: 'dates',
    title,
    instructions: `${INTRO} ${instructions}`,
    choices: [],
    criteria: {},
    offer: (i) => i.offer,
    status: 'enforced',
    lowConfidence: 0,
    task: 'decisions.date_words',
    state: said,
    logInput: () => ({}),
  })

export const dateMonth = offered('dates.month', 'Which month is the described date in?', 'Which month is the date in?')
export const dateYear = offered('dates.year', 'Which year is the described date in?', 'Which year is the date in?')
export const dateDay = offered(
  'dates.day',
  'Which day is the described date?',
  'Which of these days is it? A whole week means its Monday, a whole month its first day, the end of a month its last day.',
)

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'] as const
export type MonthName = (typeof MONTHS)[number]
export const MONTH_NAMES: readonly MonthName[] = MONTHS
export const dateMonthOfYear = defineDecisionKind<DateWords & { year: number }, MonthName>({
  id: 'dates.month_of_year',
  module: 'dates',
  title: 'Which month of the known year is the described date in?',
  instructions: `${INTRO} The year is known. Which month of it is the date in? A whole year means its January.`,
  choices: MONTHS,
  criteria: Object.fromEntries(MONTHS.map((name) => [name, `The date is in ${name[0]!.toUpperCase()}${name.slice(1)}.`])) as Record<MonthName, string>,
  status: 'enforced',
  lowConfidence: 0,
  task: 'decisions.date_words',
  state: (i) => [said(i), '', `# Known already\nThe date is in the year ${i.year}.`].join('\n'),
  logInput: () => ({}),
})

const HOURS = Array.from({ length: 24 }, (_, h) => `h${String(h).padStart(2, '0')}`)
export const dateHour = defineDecisionKind<DateWords, string>({
  id: 'dates.hour',
  module: 'dates',
  title: 'Which hour is said with the described date?',
  instructions: `${INTRO} Which hour of the day do they say, if any?`,
  choices: ['unsaid', ...HOURS],
  criteria: {
    unsaid: 'No time of day is said.',
    ...Object.fromEntries(HOURS.map((c, h) => [c, `The time is ${String(h).padStart(2, '0')}:xx (${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}), read as people usually mean it.`])),
  },
  status: 'enforced',
  lowConfidence: 0,
  task: 'decisions.date_words',
  state: said,
  logInput: () => ({}),
})

export const QUARTER_MINUTES = { m00: '00', m15: '15', m30: '30', m45: '45' } as const
export type Quarter = keyof typeof QUARTER_MINUTES
export const dateQuarter = defineDecisionKind<DateWords & { hour: string }, Quarter>({
  id: 'dates.quarter',
  module: 'dates',
  title: 'Which quarter of the known hour is said with the described date?',
  instructions: `${INTRO} The hour is known. At which minute of it, to the nearest quarter?`,
  choices: ['m00', 'm15', 'm30', 'm45'],
  criteria: {
    m00: 'On the full hour, or no minutes are said.',
    m15: 'A quarter past the hour (:15).',
    m30: 'Half past the hour (:30).',
    m45: 'A quarter to the next hour (:45).',
  },
  status: 'enforced',
  lowConfidence: 0,
  task: 'decisions.date_words',
  state: (i) => [said(i), '', `# Known already\nThe time is in the hour ${i.hour}:00–${i.hour}:59.`].join('\n'),
  logInput: () => ({}),
})

export const DATE_DECISION_KINDS = [dateMonth, dateYear, dateMonthOfYear, dateDay, dateHour, dateQuarter] as const

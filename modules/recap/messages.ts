import { defineMessages } from '../../contracts/sdk/official'

/**
 * The recap's own strings (plan/phase-module-repos.md, i18n): every language the app speaks.
 * Moved out of the core catalog (messages/*.json), where nothing else used them.
 */
export const recapMessages = defineMessages('recap', {
  en: { recap_push_title: 'Your daily recap' },
  de: { recap_push_title: 'Dein Tagesrückblick' },
})

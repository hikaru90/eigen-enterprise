import { messageFns } from 'eigen-sdk/official'
import { uiLocale } from 'eigen-sdk/official/ui'
import { brandMessages } from '../messages'

/**
 * Brand's strings with the core's call shape (`m.brand_title()`), in the page's UI language (read at
 * every call, so a language switch shows at the next render). The catalog is the module's own
 * (../messages.ts), never the core's.
 */
export const m = messageFns(brandMessages, uiLocale)

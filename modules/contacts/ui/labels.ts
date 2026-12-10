import type { CsvSeparator, CsvTarget } from '../import'
import type { ContactFieldKey, LogFieldKey } from '../prefill'
import type { ChannelType, ContactDto, ContactVisibility, NextUpKind, PipelineStage, Via } from '../types'
import { m } from '$lib/paraglide/messages.js'

/**
 * Contacts' words as the person reads them, in their language (Paraglide).
 * `../types` and `../prefill` keep the English vocabulary the server, the
 * agent and the specs use; the UI shows these instead.
 */

export const CHANNEL_LABEL: Record<ChannelType, () => string> = {
  email: m.dashboard_section_email,
  phone: m.contacts_channel_phone,
  linkedin: m.contacts_channel_linkedin,
  website: m.wish_area_website,
  other: m.contacts_channel_other,
}

export const VIA_LABEL: Record<Via, () => string> = {
  email: m.dashboard_section_email,
  phone: m.contacts_channel_phone,
  linkedin: m.contacts_channel_linkedin,
  meeting: m.contacts_via_meeting,
  message: m.coworkers_message,
  other: m.contacts_channel_other,
}

export const STAGE_LABEL: Record<
  PipelineStage,
  { label: () => string; gtd: () => string; hint: () => string; dateLabel: () => string }
> = {
  next: {
    label: m.contacts_stage_next,
    gtd: m.contacts_stage_next_gtd,
    hint: m.contacts_stage_next_hint,
    dateLabel: m.contacts_stage_date_due,
  },
  waiting: {
    label: m.contacts_stage_waiting,
    gtd: m.contacts_stage_waiting_gtd,
    hint: m.contacts_stage_waiting_hint,
    dateLabel: m.contacts_stage_waiting_date,
  },
  keep_in_touch: {
    label: m.contacts_stage_keep_in_touch,
    gtd: m.contacts_stage_keep_in_touch_gtd,
    hint: m.contacts_stage_keep_in_touch_hint,
    dateLabel: m.contacts_stage_keep_in_touch_date,
  },
  inbox: {
    label: m.contacts_stage_inbox,
    gtd: m.contacts_stage_inbox_gtd,
    hint: m.contacts_stage_inbox_hint,
    dateLabel: m.contacts_stage_date_due,
  },
}

/**
 * One muted colour per pipeline stage (round 12-10, Ony): where everyone stands at a glance —
 * a dot in the contact list, the pipeline headers and the legend. Design tokens softened toward
 * the neutral grey so they stay restrained in light and dark mode.
 */
const muted = (tone: string) => `color-mix(in oklab, var(${tone}) 72%, var(--tone-grey))`
export const STAGE_TONE: Record<PipelineStage, string> = {
  next: muted('--tone-coral'),
  waiting: muted('--tone-yellow'),
  keep_in_touch: muted('--tone-green'),
  inbox: 'var(--tone-grey)',
}

/** The stages in their pipeline order (the legend's order). */
export const STAGE_ORDER: readonly PipelineStage[] = ['next', 'waiting', 'keep_in_touch', 'inbox']

export const NEXT_UP_KIND_LABEL: Record<NextUpKind, () => string> = {
  write: m.contacts_next_up_write,
  reply: m.drive_sheet_comment_reply,
  chase: m.contacts_next_up_chase,
  check_in: m.contacts_next_up_check_in,
}

export const VISIBILITY_LABEL: Record<ContactVisibility, () => string> = {
  private: m.memory_private_label,
  team: m.contacts_visibility_team,
}

/** A form field's label, as the form labels it. */
export const FIELD_LABEL: Record<ContactFieldKey | LogFieldKey, () => string> = {
  name: m.coworkers_field_name,
  organisation: m.contacts_field_organisation,
  title: m.contacts_field_title,
  metHow: m.contacts_field_met_how,
  whyRelevant: m.contacts_field_why_relevant,
  lastContactedOn: m.contacts_field_last_contacted,
  nextFollowUpOn: m.contacts_field_next_follow_up,
  nextStep: m.contacts_field_next_step,
  on: m.contacts_field_on,
  note: m.contacts_field_note,
}

/** The same label inside a sentence ("Use the new role or title"). */
export const FIELD_LABEL_INLINE: Record<ContactFieldKey | LogFieldKey, () => string> = {
  name: m.contacts_field_name_inline,
  organisation: m.contacts_field_organisation_inline,
  title: m.contacts_field_title_inline,
  metHow: m.contacts_field_met_how_inline,
  whyRelevant: m.contacts_field_why_relevant_inline,
  lastContactedOn: m.contacts_field_last_contacted_inline,
  nextFollowUpOn: m.contacts_field_next_follow_up_inline,
  nextStep: m.contacts_field_next_step_inline,
  on: m.contacts_field_on_inline,
  note: m.contacts_field_note_inline,
}

export const CSV_SEPARATOR_LABEL: Record<CsvSeparator, () => string> = {
  ',': m.contacts_csv_comma,
  ';': m.contacts_csv_semicolon,
  '\t': m.contacts_csv_tab,
}

export const CSV_TARGET_LABEL: Record<CsvTarget, () => string> = {
  ignore: m.contacts_csv_ignore,
  name: m.contacts_csv_full_name,
  firstName: m.contacts_csv_first_name,
  lastName: m.contacts_csv_last_name,
  organisation: m.contacts_field_organisation,
  title: m.contacts_field_title,
  email: m.dashboard_section_email,
  phone: m.contacts_channel_phone,
  linkedin: m.contacts_channel_linkedin,
  website: m.wish_area_website,
  other: m.contacts_csv_other,
  metHow: m.contacts_field_met_how,
  whyRelevant: m.contacts_field_why_relevant,
  tags: m.contacts_csv_tags,
}

/** "Ana", "Ana and Sales", "Ana, Ben and Sales". */
function listNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  return m.contacts_list_and({ rest: names.slice(0, -1).join(', '), last: names.at(-1)! })
}

type Seen = Pick<ContactDto, 'shared' | 'own' | 'createdByName' | 'sharedWith'>

/** Who can see a contact, said plainly (the detail page). */
export function visibilityText(c: Seen): string {
  if (c.shared) return m.contacts_visibility_text_team()
  if (c.sharedWith.length > 0) {
    const names = listNames(c.sharedWith.map((s) => s.name))
    return c.own
      ? m.contacts_visibility_text_shared_yours({ names })
      : m.contacts_visibility_text_shared({ names, owner: c.createdByName })
  }
  if (c.own) return m.contacts_visibility_text_private_yours()
  return m.contacts_visibility_text_private({ name: c.createdByName })
}

/** The short label in the list: "Whole team", "Shared with Ana, Sales", "Private". */
export function visibilityLabel(c: Seen): string {
  if (c.shared) return m.contacts_visibility_team()
  if (c.sharedWith.length > 0) return m.contacts_visibility_shared_with({ names: listNames(c.sharedWith.map((s) => s.name)) })
  return c.own ? m.memory_private_label() : m.contacts_visibility_private_to({ name: c.createdByName })
}

/** "in 3 days", "today", "2 days ago" — for a follow-up or last-contacted day. */
export function relativeDays(days: number): string {
  if (days === 0) return m.contacts_days_today()
  if (days === 1) return m.contacts_days_tomorrow()
  if (days === -1) return m.contacts_days_yesterday()
  return days > 0 ? m.contacts_days_in({ count: days }) : m.contacts_days_ago({ count: -days })
}

import {
  CHECK_IN_QUESTION_CAPTURE_INTERVAL,
  GROUNDING_CHECK_IN_TAG,
} from '$lib/server/grounding/constants'
import { generateCheckInQuestion } from '$lib/server/grounding/next-check-in'
import { loadGroundingProfileRow } from '$lib/server/grounding/profile'
import {
  canSendGroundingPush,
  claimGroundingPush,
} from '$lib/server/grounding/push-throttle'
import { isCheckInQuestionDue } from '$lib/server/grounding/question-due'
import { sendPushToUser } from '$lib/server/push/send'
import { listPushSubscriptionsForUser } from '$lib/server/push/subscription'

const CHECK_IN_CAPTURE_URL = '/m/memory/capture?checkin=1'
const GROUNDING_NOTIFY_TITLE = 'Improve capture quality'
const RELEVANCE_NOTIFY_TITLE = 'Quick memory check'

function truncateBody(text: string, max = 140): string {
  const trimmed = text.trim()
  if (trimmed.length <= max) return trimmed
  return `${trimmed.slice(0, max - 1)}…`
}

/**
 * After a capture milestone, nudge the person once with an optional check-in (a grounding blank or a
 * thought's relevance): a push to their devices, never a mail. Nothing is sent when there is nothing
 * to ask, while the last question is unanswered, within a week of the last one, or without a device.
 */
export async function maybeNotifyGroundingQuestionPush(
  userId: string,
  thoughtCountAfterInsert: number,
): Promise<void> {
  if (thoughtCountAfterInsert <= 0) return
  if (thoughtCountAfterInsert % CHECK_IN_QUESTION_CAPTURE_INTERVAL !== 0) return

  const due = await isCheckInQuestionDue(userId, thoughtCountAfterInsert)
  if (!due) return

  const profile = await loadGroundingProfileRow(userId)
  if (!canSendGroundingPush(profile)) return

  const subs = await listPushSubscriptionsForUser(userId)
  if (subs.length === 0) return

  try {
    const question = await generateCheckInQuestion(userId)
    if (!question) return
    // Claimed before sending: the question waits on Capture (/m/memory/capture?checkin=1) until it is
    // answered or dismissed, and is never pushed a second time, even when this push fails. The answer
    // cooldown (last_session_at) starts only with the answer or the dismissal.
    if (!(await claimGroundingPush(userId, question))) return

    await sendPushToUser(userId, {
      title: question.kind === 'relevance' ? RELEVANCE_NOTIFY_TITLE : GROUNDING_NOTIFY_TITLE,
      body: truncateBody(question.question),
      url: CHECK_IN_CAPTURE_URL,
      tag: GROUNDING_CHECK_IN_TAG,
    })
  } catch (err) {
    console.error('[check-in-notify] push failed', {
      userId,
      thoughtCountAfterInsert,
      message: err instanceof Error ? err.message : String(err),
    })
  }
}

/** Preferred name for the shared check-in push path. */
export const maybeNotifyCheckInQuestionPush = maybeNotifyGroundingQuestionPush

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GROUNDING_CHECK_IN_TAG } from '$lib/server/grounding/constants'
import { maybeNotifyGroundingQuestionPush } from '$lib/server/grounding/notify-question'

const {
  isCheckInQuestionDueMock,
  listPushSubscriptionsForUserMock,
  generateCheckInQuestionMock,
  sendPushToUserMock,
  loadGroundingProfileRowMock,
  canSendGroundingPushMock,
  claimGroundingPushMock,
  queueEmailMock,
} = vi.hoisted(() => ({
  isCheckInQuestionDueMock: vi.fn(),
  listPushSubscriptionsForUserMock: vi.fn(),
  generateCheckInQuestionMock: vi.fn(),
  sendPushToUserMock: vi.fn(),
  loadGroundingProfileRowMock: vi.fn(),
  canSendGroundingPushMock: vi.fn(),
  claimGroundingPushMock: vi.fn(),
  queueEmailMock: vi.fn(),
}))

vi.mock('$lib/server/members/language-db', () => ({ memberUiLocale: async () => 'en' }))
vi.mock('$lib/server/grounding/question-due', () => ({
  isCheckInQuestionDue: isCheckInQuestionDueMock,
}))

vi.mock('$lib/server/push/subscription', () => ({
  listPushSubscriptionsForUser: listPushSubscriptionsForUserMock,
}))

vi.mock('$lib/server/grounding/next-check-in', () => ({
  generateCheckInQuestion: generateCheckInQuestionMock,
}))

vi.mock('$lib/server/push/send', () => ({
  sendPushToUser: sendPushToUserMock,
}))

vi.mock('$lib/server/notify/notification-email', () => ({
  queueNotificationEmail: queueEmailMock,
}))

vi.mock('$lib/server/grounding/profile', () => ({
  loadGroundingProfileRow: loadGroundingProfileRowMock,
}))

vi.mock('$lib/server/grounding/push-throttle', () => ({
  canSendGroundingPush: canSendGroundingPushMock,
  claimGroundingPush: claimGroundingPushMock,
}))

const SAMPLE_QUESTION = {
  kind: 'grounding' as const,
  facetKey: 'work' as const,
  question: 'What kind of work do you do?',
}

describe('maybeNotifyGroundingQuestionPush', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    isCheckInQuestionDueMock.mockResolvedValue(true)
    listPushSubscriptionsForUserMock.mockResolvedValue([{ id: 'sub1' }])
    generateCheckInQuestionMock.mockResolvedValue(SAMPLE_QUESTION)
    sendPushToUserMock.mockResolvedValue({ sent: 1, failed: 0, removed: 0, errors: [] })
    queueEmailMock.mockResolvedValue(undefined)
    loadGroundingProfileRowMock.mockResolvedValue(null)
    canSendGroundingPushMock.mockReturnValue(true)
    claimGroundingPushMock.mockResolvedValue(true)
  })

  it('skips off-interval capture counts', async () => {
    await maybeNotifyGroundingQuestionPush('u1', 11)
    expect(isCheckInQuestionDueMock).not.toHaveBeenCalled()
  })

  it('sends one push with shared tag and check-in link when due and subscribed, and never a mail', async () => {
    await maybeNotifyGroundingQuestionPush('u1', 10)

    expect(sendPushToUserMock).toHaveBeenCalledWith('u1', {
      title: 'Improve capture quality',
      body: 'What kind of work do you do?',
      url: '/m/memory/capture?checkin=1',
      tag: GROUNDING_CHECK_IN_TAG,
    })
    expect(queueEmailMock).not.toHaveBeenCalled()
  })

  it('stores the pushed question as the pending check-in', async () => {
    await maybeNotifyGroundingQuestionPush('u1', 10)

    expect(claimGroundingPushMock).toHaveBeenCalledTimes(1)
    expect(claimGroundingPushMock).toHaveBeenCalledWith('u1', SAMPLE_QUESTION)
  })

  it('claims before sending: of captures enriched at once only the one that got the claim pushes', async () => {
    let free = true
    claimGroundingPushMock.mockImplementation(async () => {
      const got = free
      free = false
      return got
    })
    await Promise.all([10, 10, 20].map((n) => maybeNotifyGroundingQuestionPush('u1', n)))
    expect(sendPushToUserMock).toHaveBeenCalledTimes(1)
  })

  it('sends nothing when there is nothing to ask', async () => {
    generateCheckInQuestionMock.mockResolvedValue(null)
    await maybeNotifyGroundingQuestionPush('u1', 10)
    expect(claimGroundingPushMock).not.toHaveBeenCalled()
    expect(sendPushToUserMock).not.toHaveBeenCalled()
  })

  it('uses memory-check title for relevance questions', async () => {
    const relevance = {
      kind: 'relevance' as const,
      templateId: 'thought_still_relevant' as const,
      thoughtId: 't1',
      snippet: 'Old note',
      question: 'Still relevant for you?',
    }
    generateCheckInQuestionMock.mockResolvedValue(relevance)

    await maybeNotifyGroundingQuestionPush('u1', 20)

    expect(sendPushToUserMock).toHaveBeenCalledWith('u1', {
      title: 'Quick memory check',
      body: 'Still relevant for you?',
      url: '/m/memory/capture?checkin=1',
      tag: GROUNDING_CHECK_IN_TAG,
    })
    expect(claimGroundingPushMock).toHaveBeenCalledWith('u1', relevance)
  })

  it('skips when not due', async () => {
    isCheckInQuestionDueMock.mockResolvedValue(false)
    await maybeNotifyGroundingQuestionPush('u1', 10)
    expect(sendPushToUserMock).not.toHaveBeenCalled()
    expect(claimGroundingPushMock).not.toHaveBeenCalled()
  })

  it('skips while the last push is unanswered or recent', async () => {
    canSendGroundingPushMock.mockReturnValue(false)
    loadGroundingProfileRowMock.mockResolvedValue({
      lastGroundingPushAt: new Date(),
    })

    await maybeNotifyGroundingQuestionPush('u1', 10)

    expect(sendPushToUserMock).not.toHaveBeenCalled()
    expect(claimGroundingPushMock).not.toHaveBeenCalled()
  })

  it('skips when user has no push subscription', async () => {
    listPushSubscriptionsForUserMock.mockResolvedValue([])
    await maybeNotifyGroundingQuestionPush('u1', 10)
    expect(sendPushToUserMock).not.toHaveBeenCalled()
    expect(claimGroundingPushMock).not.toHaveBeenCalled()
  })

  it('a failed push is not tried again and not mailed: the question waits on Capture', async () => {
    sendPushToUserMock.mockRejectedValue(new Error('Push delivery failed: all endpoints failed'))
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    await maybeNotifyGroundingQuestionPush('u1', 10)

    expect(sendPushToUserMock).toHaveBeenCalledTimes(1)
    expect(claimGroundingPushMock).toHaveBeenCalledTimes(1)
    expect(queueEmailMock).not.toHaveBeenCalled()
    errSpy.mockRestore()
  })

  it('does not re-send when called again at the same milestone after the due gate blocks', async () => {
    await maybeNotifyGroundingQuestionPush('u1', 10)
    expect(sendPushToUserMock).toHaveBeenCalledTimes(1)
    expect(claimGroundingPushMock).toHaveBeenCalledTimes(1)

    isCheckInQuestionDueMock.mockResolvedValue(false)

    await maybeNotifyGroundingQuestionPush('u1', 10)
    expect(sendPushToUserMock).toHaveBeenCalledTimes(1)
    expect(claimGroundingPushMock).toHaveBeenCalledTimes(1)
  })
})

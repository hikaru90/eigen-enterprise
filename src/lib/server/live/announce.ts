import { BELL_TOPIC } from '$lib/live/wire'
import { moduleLiveTopic } from '../../../../contracts/sdk/official/live'
import { LIVE_CHANNEL, type LiveSignal } from './hub'

/**
 * Says that something changed, once it is stored: open tabs read it again. Never fails its caller: the
 * change itself is stored, and a tab that missed the signal reads it on its next navigation.
 */
async function announce(s: LiveSignal): Promise<void> {
  try {
    const { appSql } = await import('$lib/server/db')
    await appSql`select pg_notify(${LIVE_CHANNEL}, ${JSON.stringify(s)})`
  } catch (err) {
    console.error('[live] announcing a change failed', { topic: s.topic, err })
  }
}

/** The person's bell changed (something new for them, or something they no longer need to see). */
export const bellChanged = (userId: string): Promise<void> => announce({ to: userId, topic: BELL_TOPIC })

/** What a module shows changed (ctx.live, contracts/sdk/official/live.ts). */
export const moduleChanged = (moduleId: string): Promise<void> => announce({ to: null, topic: moduleLiveTopic(moduleId) })

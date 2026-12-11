/**
 * The presence tracker lives in the official-module SDK (contracts/sdk/official/presence.ts), so the
 * core's process-wide presence and an official module's specs share one implementation.
 */
export {
  HEARTBEAT_STATES,
  MAX_CLIENTS_PER_PERSON,
  OFFLINE_AFTER_MS,
  PRESENCE_STATUSES,
  PresenceTracker,
  type HeartbeatState,
  type Presence,
  type PresenceStatus,
} from '../../../../contracts/sdk/official/presence'

import { m } from '$lib/paraglide/messages.js'
import type { SecretKind } from './refs'

const NAMES: Record<SecretKind, () => string> = {
  password: () => m.secret_kind_password(),
  'api-key': () => m.secret_kind_api_key(),
  token: () => m.secret_kind_token(),
  'private-key': () => m.secret_kind_private_key(),
  'github-token': () => m.secret_kind_github_token(),
  'slack-token': () => m.secret_kind_slack_token(),
  'stripe-key': () => m.secret_kind_stripe_key(),
  'google-key': () => m.secret_kind_google_key(),
  'aws-key': () => m.secret_kind_aws_key(),
}

/** What a kept secret is, in the reader's language. */
export const secretKindName = (kind: SecretKind): string => NAMES[kind]()

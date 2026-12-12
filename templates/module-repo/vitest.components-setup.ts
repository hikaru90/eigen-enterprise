// The components project's setup: `$app/*` here are the island shims, which read the props the generated
// client entry's hydrate sets. Every test starts with the SDK's default island props (a spec overrides with
// setIslandTestProps) and ends with none, so no test sees another's page.
import { afterEach, beforeEach } from 'vitest'
import { resetIslandTestProps, setIslandTestProps } from 'eigen-sdk/official/ui/island-test'

beforeEach(() => setIslandTestProps())
afterEach(() => resetIslandTestProps())

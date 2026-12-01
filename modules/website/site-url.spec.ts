import { describe, expect, it } from 'vitest'
import { liveSiteUrl } from './site-url'

const live = (host: string) => ({ host, label: 'Live', on: true })
const waiting = (host: string) => ({ host, label: 'DNS: 1 to fix', on: false })

describe('liveSiteUrl', () => {
  it('shows the live address serving the site, not a www. public host that is not served', () => {
    expect(
      liveSiteUrl({
        publicHost: 'www.one.eigenenterprise.app',
        consoleHost: 'os.one.eigenenterprise.app',
        addresses: [waiting('www.one.eigenenterprise.app'), live('one.eigenenterprise.app')],
      }),
    ).toBe('https://one.eigenenterprise.app')
  })

  it('prefers the public host when it is live', () => {
    expect(
      liveSiteUrl({
        publicHost: 'acme.com',
        consoleHost: 'os.acme.com',
        addresses: [live('www.acme.com'), live('acme.com')],
      }),
    ).toBe('https://acme.com')
  })

  it('shows no link while the public host is not live and nothing else serves the site', () => {
    expect(
      liveSiteUrl({
        publicHost: 'www.acme.com',
        consoleHost: 'os.acme.com',
        addresses: [waiting('www.acme.com')],
      }),
    ).toBeNull()
  })

  it("without a host of its own the site lives at the console's address", () => {
    expect(liveSiteUrl({ publicHost: null, consoleHost: 'os.acme.com', addresses: [] })).toBe(
      'https://os.acme.com',
    )
  })
})

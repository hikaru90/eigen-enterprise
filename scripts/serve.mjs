// The app's process (ee.json `start`, entrypoint.sh): adapter-node's server plus the live channel.
import { server } from '../build/index.js'
import { serveLiveUpgrades } from './live-upgrade.mjs'

serveLiveUpgrades(server.server)

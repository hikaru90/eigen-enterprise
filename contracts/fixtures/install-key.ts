import { generateKeyPairSync, randomUUID } from 'node:crypto'

/**
 * A fresh install identity for specs that sign hub requests (the wire in src/lib/contribute/contract.ts):
 * an id and an Ed25519 key pair, base64 DER (spki / pkcs8), the shape an install keeps. The live key is
 * the contribute module's (hikaru90/ee-mod-contribute, share/identity.ts), made the same way and sealed
 * beside the company keys; specs only need one in memory.
 */
export type TestInstallKey = { installId: string; publicKey: string; privateKey: string }

export function generateInstallKey(newId: () => string = randomUUID): TestInstallKey {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  return {
    installId: newId(),
    publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
  }
}

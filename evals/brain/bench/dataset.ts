import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import { mkdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'

/**
 * LongMemEval's files: downloaded by `npm run eval:bench:dataset -- oracle|s` into evals/reports/datasets
 * (git ignores it), never committed. Licence: MIT, Copyright (c) 2024 Di Wu
 * (https://github.com/xiaowu0162/LongMemEval); the cleaned files are published under MIT at
 * https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned. The revision and the checksums are
 * pinned, so two runs are asked the same questions.
 */
const REVISION = '98d7416c24c778c2fee6e6f3006e7a073259d48f'
export const LONGMEMEVAL_FILES = {
  oracle: { name: 'longmemeval_oracle.json', sha256: '821a2034d219ab45846873dd14c14f12cfe7776e73527a483f9dac095d38620c' },
  s: { name: 'longmemeval_s_cleaned.json', sha256: 'd6f21ea9d60a0d56f34a05b609c79c88a451d2ae03597821ea3d5a9678c3a442' },
} as const

const here = fileURLToPath(new URL('.', import.meta.url))
export const datasetPath = (which: 'sample' | keyof typeof LONGMEMEVAL_FILES): string =>
  which === 'sample' ? join(here, 'longmemeval-sample.json') : join(here, '..', '..', 'reports', 'datasets', LONGMEMEVAL_FILES[which].name)

async function sha256Of(path: string): Promise<string> {
  const hash = createHash('sha256')
  await pipeline(createReadStream(path), hash)
  return hash.digest('hex')
}

export async function requireDataset(which: 'sample' | keyof typeof LONGMEMEVAL_FILES): Promise<string> {
  const path = datasetPath(which)
  if (which === 'sample') return path
  if (!existsSync(path)) throw new Error(`LongMemEval is not here yet: npm run eval:bench:dataset -- ${which}`)
  if ((await sha256Of(path)) !== LONGMEMEVAL_FILES[which].sha256) throw new Error(`${path} is not the pinned file: delete it and download it again`)
  return path
}

export async function downloadDataset(which: keyof typeof LONGMEMEVAL_FILES): Promise<string> {
  const { name, sha256 } = LONGMEMEVAL_FILES[which]
  const path = datasetPath(which)
  const partial = `${path}.partial`
  await mkdir(join(path, '..'), { recursive: true })
  const res = await fetch(`https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned/resolve/${REVISION}/${name}`)
  if (!res.ok || !res.body) throw new Error(`the download of ${name} failed: HTTP ${res.status}`)
  await pipeline(Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]), createWriteStream(partial))
  const got = await sha256Of(partial)
  if (got !== sha256) {
    await rm(partial)
    throw new Error(`${name} has the checksum ${got}, not the pinned one`)
  }
  await rename(partial, path)
  return path
}

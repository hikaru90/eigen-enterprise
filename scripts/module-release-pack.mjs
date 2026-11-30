// Packs one official-module bundle directory into a reproducible tar.gz (scripts/module-release.sh):
//   node scripts/module-release-pack.mjs <bundle dir> <out.tar.gz>
// The archive holds the bundle's files at its root (module.json, server.mjs, client/…, migrations/…),
// sorted by path, mtime 0, owner root (0/0), modes 0755 (dirs) / 0644 (files), ustar format, gzip
// with no name, no time and OS byte 3, so the same bundle always gives the same bytes on any machine
// (macOS bsdtar has no --sort, which is why this is not a tar invocation). Only directories and
// regular files are packed; a link or any other file type fails the pack (the box refuses them too:
// src/lib/module-host/verify.ts).
import { lstatSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { gzipSync } from 'node:zlib'

const BLOCK = 512

function octal(value, width) {
  const s = value.toString(8)
  if (s.length > width - 1)
    throw new Error(`tar field overflow: ${value} does not fit in ${width - 1} octal digits`)
  return s.padStart(width - 1, '0') + '\0'
}

/** Splits a path into ustar name (≤100) and prefix (≤155), or throws. */
function splitName(p) {
  const bytes = Buffer.byteLength(p)
  if (bytes <= 100) return { name: p, prefix: '' }
  for (let i = p.lastIndexOf('/'); i > 0; i = p.lastIndexOf('/', i - 1)) {
    const prefix = p.slice(0, i)
    const name = p.slice(i + 1)
    if (Buffer.byteLength(prefix) <= 155 && Buffer.byteLength(name) <= 100 && name)
      return { name, prefix }
  }
  throw new Error(`path too long for a ustar archive: ${p}`)
}

function header(p, { type, size, mode }) {
  const h = Buffer.alloc(BLOCK)
  const { name, prefix } = splitName(p)
  h.write(name, 0, 100, 'utf8')
  h.write(octal(mode, 8), 100, 8, 'ascii')
  h.write(octal(0, 8), 108, 8, 'ascii')
  h.write(octal(0, 8), 116, 8, 'ascii')
  h.write(octal(size, 12), 124, 12, 'ascii')
  h.write(octal(0, 12), 136, 12, 'ascii')
  h.fill(' ', 148, 156)
  h.write(type, 156, 1, 'ascii')
  h.write('ustar\0', 257, 6, 'ascii')
  h.write('00', 263, 2, 'ascii')
  h.write('root', 265, 32, 'ascii')
  h.write('root', 297, 32, 'ascii')
  h.write(prefix, 345, 155, 'utf8')
  let sum = 0
  for (const b of h) sum += b
  h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii')
  return h
}

function walk(root, rel, out) {
  const entries = readdirSync(path.join(root, rel)).sort()
  for (const name of entries) {
    const r = rel ? `${rel}/${name}` : name
    const st = lstatSync(path.join(root, r))
    if (st.isDirectory()) {
      out.push({ path: `${r}/`, dir: true })
      walk(root, r, out)
    } else if (st.isFile()) out.push({ path: r, dir: false })
    else
      throw new Error(
        `${path.join(root, r)} is neither a file nor a directory; a module release packs only those`,
      )
  }
  return out
}

/** The reproducible .tar.gz of `dir` as a Buffer. */
export function packBundle(dir) {
  const parts = []
  for (const e of walk(dir, '', [])) {
    if (e.dir) parts.push(header(e.path, { type: '5', size: 0, mode: 0o755 }))
    else {
      const data = readFileSync(path.join(dir, e.path))
      parts.push(header(e.path, { type: '0', size: data.length, mode: 0o644 }), data)
      const pad = (BLOCK - (data.length % BLOCK)) % BLOCK
      if (pad) parts.push(Buffer.alloc(pad))
    }
  }
  parts.push(Buffer.alloc(BLOCK * 2))
  const gz = gzipSync(Buffer.concat(parts), { level: 9 })
  gz[9] = 3 // OS = Unix on every machine (zlib writes its build platform's code here)
  return gz
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const [dir, out] = process.argv.slice(2)
  if (!dir || !out) {
    console.error('usage: module-release-pack.mjs <bundle dir> <out.tar.gz>')
    process.exit(2)
  }
  writeFileSync(out, packBundle(path.resolve(dir)))
}

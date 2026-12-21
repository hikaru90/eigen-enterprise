#!/usr/bin/env node
// node scripts/box-shots.mjs <out-dir> [route ...] — signed-in screenshots of the local box
// (https://os.ee.localhost) at 1440×900, to look at before saying a box install is done.
// Signs in as the box's first member: a session row in the live slot's database and the
// better-auth cookie signed with that slot's BETTER_AUTH_SECRET (both read inside ee-box).
// Waits for `load` + 2.5 s (SSE streams keep the network busy, so never `networkidle`).
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const { chromium } = await import(path.join(ROOT, 'node_modules/playwright/index.mjs'))

const out = process.argv[2]
if (!out) throw new Error('usage: node scripts/box-shots.mjs <out-dir> [route ...]')
const routes = process.argv.slice(3).length
  ? process.argv.slice(3)
  : ['/', '/messages', '/calls', '/m/calendar', '/m/email', '/m/memory/projects', '/drive', '/settings']
fs.mkdirSync(out, { recursive: true })

const SIGN_IN = String.raw`
set -eu
slot=$(systemctl list-units --type=service --state=running --no-legend 'ee-os-*' | awk '{print $1}' | sed -n 's/^ee-os-\(.\)\.service$/\1/p' | head -1)
[ -n "$slot" ] || { echo "no running ee-os-* slot" >&2; exit 1; }
set -a; . "/run/ee/env/os-$slot.env"; set +a
user=$(psql "$DATABASE_ADMIN_URL" -Atc 'select id from "user" order by created_at limit 1')
token=$(openssl rand -hex 24)
psql "$DATABASE_ADMIN_URL" -qc "insert into session (id, token, user_id, expires_at, created_at, updated_at) values ('box-shots-' || substr(md5(random()::text), 1, 12), '$token', '$user', now() + interval '2 hours', now(), now())"
sig=$(printf %s "$token" | openssl dgst -sha256 -hmac "$BETTER_AUTH_SECRET" -binary | base64)
printf '%s.%s' "$token" "$sig"
`
const cookie = execFileSync('docker', ['exec', 'ee-box', 'bash', '-c', SIGN_IN], { encoding: 'utf8' }).trim()

const browser = await chromium.launch()
const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 } })
await ctx.addCookies([
  { name: '__Secure-better-auth.session_token', value: encodeURIComponent(cookie), domain: 'os.ee.localhost', path: '/', secure: true, httpOnly: true },
])
const page = await ctx.newPage()
let failed = 0
for (const route of routes) {
  const file = path.join(out, (route === '/' ? 'home' : route.slice(1).replaceAll('/', '-')) + '.png')
  try {
    const res = await page.goto('https://os.ee.localhost' + route, { waitUntil: 'load', timeout: 30_000 })
    await page.waitForTimeout(2500)
    await page.screenshot({ path: file })
    const status = res?.status() ?? 0
    if (status >= 400) failed++
    console.log(`  ${status} ${route} → ${file}`)
  } catch (e) {
    failed++
    console.log(`  ✗ ${route}: ${String(e).split('\n')[0]}`)
  }
}
await browser.close()
if (failed) {
  console.error(`✗ ${failed} page(s) failed`)
  process.exit(1)
}

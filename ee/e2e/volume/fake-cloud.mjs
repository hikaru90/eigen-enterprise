// The throwaway server's eCloud: the two calls of src/volume/cloud.ts, with a key kept in /root/fake-cloud.
// Files there steer it: `down` → no answer, `refuse` → 403. Signatures are checked in eCloud's own tests.
import { createServer } from 'node:https'
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { randomBytes, randomUUID } from 'node:crypto'
const dir = '/root/fake-cloud'
mkdirSync(dir, { recursive: true })
if (!existsSync(`${dir}/key`)) writeFileSync(`${dir}/key`, randomBytes(32).toString('base64'))
createServer({ key: readFileSync(`${dir}/tls.key`), cert: readFileSync(`${dir}/tls.crt`) }, async (req, res) => {
  let body = ''
  for await (const c of req) body += c
  const say = (s, b) => (appendFileSync(`${dir}/log`, `${req.url} ${body.includes('reason') ? body : ''} ${s}\n`), res.writeHead(s, { 'content-type': 'application/json' }).end(JSON.stringify(b)))
  if (existsSync(`${dir}/down`)) return req.socket.destroy()
  if (existsSync(`${dir}/refuse`)) return say(403, { error: 'this server is blocked in eCloud' })
  if (req.url.endsWith('/connect')) return say(200, { serverId: randomUUID() })
  return say(200, { key: readFileSync(`${dir}/key`, 'utf8') })
}).listen(8444, '127.0.0.1')

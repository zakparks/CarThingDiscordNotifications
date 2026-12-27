// Checks whether Discord lets this app read notifications over local RPC, and what they contain.
// Prints the structure of each notification only, never names or message text.
//   npm run rpc:check   connects and confirms the client ID (no prompt in Discord)
//   npm run rpc:probe   asks for permission in Discord, then waits for notifications
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

// Outside the project, because the project folder is synced by OneDrive.
const DIR = path.join(process.env.LOCALAPPDATA, 'deskthing-discord-notifications')
const ENV_FILE = path.join(DIR, 'discord.env')
const TOKEN_FILE = path.join(DIR, 'token.json')
const SCOPES = ['rpc', 'rpc.notifications.read']
const checkOnly = process.argv.includes('--check')

const fail = (msg) => { console.error(`\nFAILED: ${msg}`); process.exit(1) }

let env = {}
try {
  env = Object.fromEntries(
    readFileSync(ENV_FILE, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)
      .filter((l) => l.includes('=') && !l.startsWith('#'))
      .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()])
  )
} catch { fail(`Can't read ${ENV_FILE}`) }
const { CLIENT_ID, CLIENT_SECRET, REDIRECT_URI = 'http://localhost' } = env
if (!CLIENT_ID) fail(`CLIENT_ID is missing from ${ENV_FILE}`)
if (!checkOnly && !CLIENT_SECRET) fail(`Paste the client secret after CLIENT_SECRET= in ${ENV_FILE}`)

const connect = (n) => new Promise((resolve, reject) => {
  const s = net.connect(`\\\\?\\pipe\\discord-ipc-${n}`, () => resolve(s))
  s.once('error', reject)
})
let socket
for (let n = 0; n < 10 && !socket; n++) socket = await connect(n).catch(() => null)
if (!socket) fail("Discord isn't running (no RPC pipe found).")

const write = (op, data) => {
  const body = Buffer.from(JSON.stringify(data))
  const head = Buffer.alloc(8)
  head.writeInt32LE(op, 0)
  head.writeInt32LE(body.length, 4)
  socket.write(Buffer.concat([head, body]))
}

const waiting = new Map()
let onReady
const ready = new Promise((r) => { onReady = r })
let buffer = Buffer.alloc(0)
socket.on('error', (e) => fail(e.message))
socket.on('close', () => fail('Discord closed the connection.'))
socket.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, chunk])
  while (buffer.length >= 8) {
    const op = buffer.readInt32LE(0)
    const len = buffer.readInt32LE(4)
    if (buffer.length < 8 + len) return
    const msg = JSON.parse(buffer.subarray(8, 8 + len).toString())
    buffer = buffer.subarray(8 + len)
    if (op === 3) write(4, msg)
    else if (op === 2) fail(`Discord refused: ${msg.message} (code ${msg.code})`)
    else if (msg.evt === 'READY') onReady()
    else if (msg.evt === 'NOTIFICATION_CREATE' && msg.cmd === 'DISPATCH') describe(msg.data)
    else if (msg.nonce && waiting.has(msg.nonce)) {
      const { resolve, reject } = waiting.get(msg.nonce)
      waiting.delete(msg.nonce)
      if (msg.evt === 'ERROR') reject(new Error(`${msg.data.message} (code ${msg.data.code})`))
      else resolve(msg.data)
    }
  }
})
const call = (cmd, args, extra = {}) => new Promise((resolve, reject) => {
  const nonce = randomUUID()
  waiting.set(nonce, { resolve, reject })
  write(1, { cmd, args, nonce, ...extra })
})

/** Types and lengths instead of values */
const shape = (v, depth = 0) => {
  if (Array.isArray(v)) return v.map((x) => shape(x, depth + 1))
  if (v && typeof v === 'object') {
    return depth > 5 ? '{…}' : Object.fromEntries(Object.entries(v).map(([k, x]) =>
      [k, k === 'type' || k === 'content_type' || k === 'width' || k === 'height' ? x : shape(x, depth + 1)]))
  }
  if (typeof v === 'string') {
    try { if (/^https?:/.test(v)) return `<url on ${new URL(v).host}>` } catch { /* not a URL */ }
    return `<text, ${v.length} chars>`
  }
  return v
}
let count = 0
function describe(d) {
  const content = d.message?.content ?? ''
  console.log(`\n--- Notification ${++count} ---`)
  console.log('custom emoji:', (content.match(/<a?:\w+:\d+>/g) ?? []).length,
    '| attachments:', d.message?.attachments?.length ?? 0,
    '| embeds:', d.message?.embeds?.length ?? 0)
  console.log(JSON.stringify(shape(d), null, 1))
}

write(0, { v: 1, client_id: CLIENT_ID })
await ready
console.log('OK: Discord accepted the client ID.')
if (checkOnly) process.exit(0)

let token
try {
  const saved = JSON.parse(readFileSync(TOKEN_FILE, 'utf8'))
  await call('AUTHENTICATE', { access_token: saved.access_token })
  token = saved
  console.log('OK: signed in with the saved permission.')
} catch { /* no usable token yet */ }

if (!token) {
  console.log('Look at Discord and approve the prompt...')
  const { code } = await call('AUTHORIZE', { client_id: CLIENT_ID, scopes: SCOPES })
    .catch((e) => fail(`Permission step: ${e.message}`))
  console.log('OK: permission granted.')
  const res = await fetch('https://discord.com/api/oauth2/token', {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code', code,
      client_id: CLIENT_ID, client_secret: CLIENT_SECRET, redirect_uri: REDIRECT_URI
    })
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) fail(`Token step: HTTP ${res.status} ${body.error ?? ''} ${body.error_description ?? ''}`)
  mkdirSync(DIR, { recursive: true })
  writeFileSync(TOKEN_FILE, JSON.stringify(body))
  console.log('OK: token received. Scopes:', body.scope)
  await call('AUTHENTICATE', { access_token: body.access_token })
    .catch((e) => fail(`Sign-in step: ${e.message}`))
}
await call('SUBSCRIBE', {}, { evt: 'NOTIFICATION_CREATE' })
  .catch((e) => fail(`Subscribe step: ${e.message}`))
console.log('OK: listening for notifications. Ctrl+C to stop.')

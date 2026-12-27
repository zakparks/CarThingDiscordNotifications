import { randomUUID } from 'node:crypto'
import { constants, copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import type { Notice } from '../shared/types.ts'
import { noticeFromRpc, type RpcNotification } from './discordMessage.ts'

// Outside DeskThing's settings, because DeskThing sends those to every connected device.
const DIR = path.join(os.homedir(), 'AppData', 'Local', 'deskthing-discord-notifications')
const ENV_FILE = path.join(DIR, 'discord.env')
const TOKEN_FILE = path.join(DIR, 'token.json')
const SCOPES = ['rpc', 'rpc.notifications.read']
const REPLY_TIMEOUT_MS = 15000
const PROMPT_TIMEOUT_MS = 5 * 60000
const DAY_MS = 86400000

type Handlers = {
  onNotice: (notice: Notice) => void
  onLive: (live: boolean) => void
  log: (message: string) => void
}
type Credentials = { id: string; secret: string; redirect: string }
type Token = { access_token: string; refresh_token?: string; expires_in?: number }

export function parseEnv(text: string): Credentials | null {
  const get = (key: string) => text.match(new RegExp(`^[ \\t]*${key}[ \\t]*=[ \\t]*(.*?)[ \\t\\r]*$`, 'm'))?.[1] ?? ''
  const id = get('CLIENT_ID')
  const secret = get('CLIENT_SECRET')
  return id && secret ? { id, secret, redirect: get('REDIRECT_URI') || 'http://localhost' } : null
}

/** Gives new users a blank file to fill in. Never touches an existing one. Returns whether it made one. */
export function createEnvFile(file: string, templates: string[]): boolean {
  const template = templates.find((p) => existsSync(p))
  if (!template || existsSync(file)) return false
  mkdirSync(path.dirname(file), { recursive: true })
  copyFileSync(template, file, constants.COPYFILE_EXCL)
  return true
}

export function encodeFrame(op: number, data: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(data))
  const head = Buffer.alloc(8)
  head.writeInt32LE(op, 0)
  head.writeInt32LE(body.length, 4)
  return Buffer.concat([head, body])
}

/** Feeds on raw pipe data, which can split or join frames, and calls back with whole ones. */
export function frameReader(onFrame: (op: number, data: any) => void): (chunk: Buffer) => void {
  let buffer: Buffer = Buffer.alloc(0)
  return (chunk) => {
    buffer = Buffer.concat([buffer, chunk])
    while (buffer.length >= 8) {
      const end = 8 + buffer.readInt32LE(4)
      if (buffer.length < end) return
      const op = buffer.readInt32LE(0)
      const body = buffer.subarray(8, end).toString()
      buffer = buffer.subarray(end)
      onFrame(op, JSON.parse(body))
    }
  }
}

class RpcConnection {
  private waiting = new Map<string, { resolve: (d: any) => void; reject: (e: Error) => void }>()
  private ready: Promise<void>
  readonly closed: Promise<string>
  private socket: net.Socket

  constructor(socket: net.Socket, clientId: string, onNotification: (n: RpcNotification) => void) {
    this.socket = socket
    let markReady = () => {}
    let markClosed = (_why: string) => {}
    this.closed = new Promise((r) => (markClosed = r))
    this.ready = new Promise((r) => (markReady = r))
    const read = frameReader((op, msg) => {
      if (op === 3) socket.write(encodeFrame(4, msg))
      else if (op === 2) {
        markClosed(`${msg.message} (code ${msg.code})`)
        socket.destroy()
      } else if (msg.evt === 'READY') markReady()
      else if (msg.cmd === 'DISPATCH' && msg.evt === 'NOTIFICATION_CREATE') onNotification(msg.data)
      else if (this.waiting.has(msg.nonce)) {
        const { resolve, reject } = this.waiting.get(msg.nonce)!
        this.waiting.delete(msg.nonce)
        if (msg.evt === 'ERROR') reject(new Error(`${msg.data?.message} (code ${msg.data?.code})`))
        else resolve(msg.data)
      }
    })
    socket.on('data', (chunk) => {
      try {
        read(chunk)
      } catch (e) {
        socket.destroy(e as Error)
      }
    })
    socket.on('error', (e) => markClosed(e.message))
    socket.on('close', () => markClosed('Discord closed the connection'))
    void this.closed.then((why) => {
      for (const w of this.waiting.values()) w.reject(new Error(why))
      this.waiting.clear()
    })
    socket.write(encodeFrame(0, { v: 1, client_id: clientId }))
  }

  private limit<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
    let timer: NodeJS.Timeout
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${what} timed out`)), ms)
    })
    const gone = this.closed.then((why): never => {
      throw new Error(why)
    })
    return Promise.race([p, late, gone]).finally(() => clearTimeout(timer))
  }

  waitReady = () => this.limit(this.ready, REPLY_TIMEOUT_MS, 'Handshake')

  call(cmd: string, args: object, extra: object = {}, ms = REPLY_TIMEOUT_MS): Promise<any> {
    const nonce = randomUUID()
    const reply = new Promise<any>((resolve, reject) => this.waiting.set(nonce, { resolve, reject }))
    this.socket.write(encodeFrame(1, { cmd, args, nonce, ...extra }))
    return this.limit(reply, ms, cmd)
  }

  close = () => this.socket.destroy()
}

async function openPipe(): Promise<net.Socket | null> {
  for (let n = 0; n < 10; n++) {
    const socket = await new Promise<net.Socket | null>((resolve) => {
      const s = net.connect(`\\\\?\\pipe\\discord-ipc-${n}`)
      s.once('connect', () => resolve(s))
      s.once('error', () => resolve(null))
    })
    if (socket) return socket
  }
  return null
}

async function requestToken(c: Credentials, grant: Record<string, string>): Promise<Token> {
  const res = await fetch('https://discord.com/api/oauth2/token', {
    method: 'POST',
    body: new URLSearchParams({ client_id: c.id, client_secret: c.secret, ...grant }),
    signal: AbortSignal.timeout(REPLY_TIMEOUT_MS)
  })
  const body = (await res.json().catch(() => ({}))) as Token & { error?: string }
  if (!res.ok || !body.access_token) throw new Error(`Token request: HTTP ${res.status} ${body.error ?? ''}`)
  mkdirSync(DIR, { recursive: true })
  writeFileSync(TOKEN_FILE, JSON.stringify(body))
  return body
}

/**
 * Receives notifications straight from the Discord desktop app, and keeps reconnecting.
 * If discord.env isn't filled in, only makes sure there is a blank one. Returns a stop function.
 */
export function startDiscordRpc(envTemplates: string[], h: Handlers): () => void {
  let stopped = false
  let connection: RpcConnection | null = null
  let retry: NodeJS.Timeout | null = null
  let delay = 5000
  // Ask in Discord at most once per run, so a declined prompt doesn't keep coming back.
  let prompted = false
  let lastLog = ''
  const log = (message: string) => {
    if (message !== lastLog) h.log(message)
    lastLog = message
  }

  let credentials: Credentials | null = null
  try {
    createEnvFile(ENV_FILE, envTemplates)
  } catch (e) {
    h.log(`couldn't create ${ENV_FILE}: ${(e as Error).message}`)
  }
  try {
    credentials = parseEnv(readFileSync(ENV_FILE, 'utf8'))
  } catch {
    // Not set up. Windows notifications still work.
  }
  if (!credentials) {
    log(`not set up (fill in ${ENV_FILE}), using Windows notifications`)
    return () => {}
  }
  const creds = credentials

  async function signIn(c: RpcConnection) {
    let token: Token | null = null
    let age = 0
    try {
      token = JSON.parse(readFileSync(TOKEN_FILE, 'utf8'))
      age = Date.now() - statSync(TOKEN_FILE).mtimeMs
    } catch {
      // First run.
    }
    const refresh = () =>
      requestToken(creds, { grant_type: 'refresh_token', refresh_token: token!.refresh_token! })

    if (token?.refresh_token && age > (token.expires_in ?? 0) * 1000 - DAY_MS) {
      token = await refresh().catch(() => token)
    }
    if (token) {
      try {
        return await c.call('AUTHENTICATE', { access_token: token.access_token })
      } catch (e) {
        log(`saved sign-in was refused: ${(e as Error).message}`)
      }
    }
    if (prompted) throw new Error('permission is needed; restart this app in DeskThing to be asked again')
    prompted = true
    log('approve the prompt in Discord')
    const { code } = await c.call('AUTHORIZE', { client_id: creds.id, scopes: SCOPES }, {}, PROMPT_TIMEOUT_MS)
    const fresh = await requestToken(creds, {
      grant_type: 'authorization_code',
      code,
      redirect_uri: creds.redirect
    })
    await c.call('AUTHENTICATE', { access_token: fresh.access_token })
  }

  async function run() {
    const socket = await openPipe()
    if (stopped) return socket?.destroy()
    if (!socket) throw new Error("Discord isn't running")
    const c = new RpcConnection(socket, creds.id, (n) => {
      if (stopped) return
      try {
        h.onNotice(noticeFromRpc(n))
      } catch (e) {
        h.log(`couldn't read a notification: ${(e as Error).message}`)
      }
    })
    connection = c
    try {
      await c.waitReady()
      await signIn(c)
      await c.call('SUBSCRIBE', {}, { evt: 'NOTIFICATION_CREATE' })
      if (stopped) return
      delay = 5000
      h.onLive(true)
      log('connected')
      throw new Error(await c.closed)
    } finally {
      c.close()
      connection = null
      if (!stopped) h.onLive(false)
    }
  }

  const loop = () => {
    run().catch((e: Error) => {
      if (stopped) return
      log(`${e.message}. Using Windows notifications for now`)
      retry = setTimeout(loop, delay)
      delay = Math.min(delay * 2, 60000)
    })
  }
  loop()

  return () => {
    stopped = true
    if (retry) clearTimeout(retry)
    connection?.close()
  }
}

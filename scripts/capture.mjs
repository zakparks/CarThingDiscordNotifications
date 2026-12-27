// Saves exactly what the Car Thing is showing to captures/, over USB. Real messages may be in it,
// so that folder is git-ignored. Usage: npm run capture [-- seconds to wait first]
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const ADB = process.env.ADB ??
  path.join(process.env.LOCALAPPDATA, 'Programs', 'deskthing', 'resources', 'win', 'adb.exe')
const adb = (...args) => execFileSync(ADB, args, { encoding: 'utf8', timeout: 15000 }).trim()
const wait = Number(process.argv[2] ?? 0)

const devices = adb('devices').split(/\r?\n/).slice(1).map((l) => l.split(/\s+/)).filter((d) => d[1] === 'device')
const serial = process.env.CAR_THING ?? devices.map((d) => d[0]).find((s) => !s.startsWith('emulator-'))
if (!serial) {
  console.error('No Car Thing found over USB.')
  process.exit(1)
}

if (wait > 0) {
  console.log(`Capturing in ${wait} seconds...`)
  await new Promise((r) => setTimeout(r, wait * 1000))
}
// The Car Thing's browser listens for debugging on its own port 2222.
const port = adb('-s', serial, 'forward', 'tcp:0', 'tcp:2222')
let socket
try {
  const limit = AbortSignal.timeout(20000)
  const pages = await (await fetch(`http://127.0.0.1:${port}/json`, { signal: limit })).json()
  const page = pages.find((p) => p.type === 'page')
  if (!page) throw new Error('The Car Thing has no page open.')
  const url = new URL(page.webSocketDebuggerUrl)
  url.host = `127.0.0.1:${port}`
  const data = await new Promise((resolve, reject) => {
    limit.addEventListener('abort', () => reject(new Error('The Car Thing took too long to answer.')))
    socket = new WebSocket(url)
    socket.onerror = () => reject(new Error("Couldn't connect to the Car Thing's browser."))
    socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: 'Page.captureScreenshot', params: { format: 'png' } }))
    socket.onmessage = (e) => {
      const m = JSON.parse(e.data)
      if (m.id !== 1) return
      if (m.error) reject(new Error(m.error.message))
      else resolve(m.result.data)
    }
  })
  mkdirSync('captures', { recursive: true })
  const file = path.resolve('captures', `${new Date().toISOString().replace(/[:.]/g, '-')}.png`)
  writeFileSync(file, Buffer.from(data, 'base64'))
  console.log(file)
} catch (e) {
  console.error('FAILED:', e.message)
  process.exitCode = 1
} finally {
  socket?.close()
  adb('-s', serial, 'forward', '--remove', `tcp:${port}`)
}

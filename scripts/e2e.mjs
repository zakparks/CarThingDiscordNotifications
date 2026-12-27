// Runs the built server the way DeskThing does (worker thread, near-empty environment), plays the
// part of the Car Thing, fires a real Windows toast, and checks the whole pop-up round trip.
// Usage: npm run build && npm run test:e2e
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { Worker } from 'node:worker_threads'

const file = path.resolve('dist/server/index.js')
const worker = new Worker(file, {
  env: { DESKTHING_URL: file, DESKTHING_APP_NAME: 'discord-notifications' }
})
const t0 = Date.now()
const log = (...a) => console.log(`${String(Date.now() - t0).padStart(6)}ms`, ...a)
const toApp = (payload) => worker.postMessage({ type: 'data', payload })
const { version } = JSON.parse(readFileSync('dist/manifest.json', 'utf8'))
const views = []
let settings
let last = null
let beat

worker.on('error', (e) => { console.error(e); process.exit(1) })
worker.on('message', (m) => {
  if (m.type !== 'data') return
  const d = m.payload
  if (d.type === 'set' && d.request === 'settings-init') {
    settings = d.payload
    settings.apps.value = 'Windows PowerShell'
    settings.popupSeconds.value = 3
  } else if (d.type === 'get' && d.request === 'settings') {
    toApp({ type: 'settings', payload: settings })
  } else if (d.type === 'send') {
    const p = d.payload
    if (p.app === 'client') {
      const view = p.payload.currentView.name
      views.push(view)
      log('device view ->', view)
      clearInterval(beat)
      if (view === 'discord-notifications') {
        toApp({ type: 'client_status', request: 'opened', payload: {} })
        setTimeout(() => {
          toApp({ type: 'hello', request: 'fresh', payload: { version } })
          beat = setInterval(() => toApp({ type: 'hello', payload: { version } }), 4000)
        }, 800)
      } else toApp({ type: 'client_status', request: 'closed', payload: {} })
    } else if (p.type === 'state') {
      last = p.payload
      if (last.problem) log('problem:', last.problem)
      if (last.popup) log('popup:', last.popup.title, '|', last.popup.body)
    }
  }
})

const until = async (what, fn, ms = 20000) => {
  const end = Date.now() + ms
  while (!fn()) {
    if (Date.now() > end) throw new Error(`Timed out: ${what}`)
    await new Promise((r) => setTimeout(r, 50))
  }
}

try {
  worker.postMessage({ type: 'start' })
  await until('settings', () => settings)
  await new Promise((r) => setTimeout(r, 4000)) // let the listener take its first snapshot
  const body = `Unicode é 🎉 & <tags> ${Date.now()}`
  log('sending toast')
  execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'scripts/send-toast.ps1', '-Body', body])
  await until('pop-up', () => last?.popup)
  assert.equal(last.popup.title, 'Test sender (#general)')
  assert.equal(last.popup.body, body)
  await until('return to previous view', () => views.length === 2)
  assert.deepEqual(views, ['discord-notifications', 'audio'])

  // A page left open across an update sends no version, or an older one, and must be reloaded.
  views.length = 0
  toApp({ type: 'hello' })
  await until('old page to be reloaded', () => views.length === 2)
  assert.deepEqual(views, ['dashboard', 'discord-notifications'])
  log('PASS')
} catch (e) {
  console.error('FAIL', e.message)
  process.exitCode = 1
} finally {
  clearInterval(beat)
  // Terminate without STOP: the listener must notice on its own and exit.
  await worker.terminate()
  process.exit() // The simulated device may still have timers running
}

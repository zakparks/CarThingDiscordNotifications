// Renders the README pictures: the built page at the Car Thing's 800x480, with made-up messages.
// Usage: npm run build && npm run screenshots   (needs Chrome; set CHROME if it isn't in the usual place)
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const CLIENT = path.resolve('dist/client')
const OUT = path.resolve('docs')

const face = (bg, skin) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 72 72" width="72" height="72">
<rect width="72" height="72" fill="${bg}"/><circle cx="36" cy="30" r="14" fill="${skin}"/><path d="M10 72a26 24 0 0 1 52 0z" fill="${skin}"/></svg>`
const ART = {
  maya: face('#e36b5d', '#ffe3d3'),
  sam: face('#2f9e8f', '#d9fff5'),
  jo: face('#d99a2b', '#fff1d0'),
  party: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="96" height="96"><path d="M9 20 7 5l11 7h12l11-7-2 15a17 17 0 1 1-30 0z" fill="#f5a742"/>
<circle cx="18" cy="26" r="3" fill="#33251a"/><circle cx="30" cy="26" r="3" fill="#33251a"/><path d="M18 33q6 6 12 0" fill="none" stroke="#33251a" stroke-width="2.5" stroke-linecap="round"/></svg>`,
  lake: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 480" width="800" height="480"><defs><linearGradient id="s" x2="0" y2="1"><stop stop-color="#2d3a78"/><stop offset=".6" stop-color="#e58a6b"/><stop offset="1" stop-color="#ffd59a"/></linearGradient>
<linearGradient id="w" x2="0" y2="1"><stop stop-color="#d98a72"/><stop offset="1" stop-color="#26346b"/></linearGradient></defs><rect width="800" height="310" fill="url(#s)"/><circle cx="520" cy="235" r="42" fill="#fff0c4"/>
<path d="M0 310 130 150l95 95 120-150 165 215z" fill="#4b4a7d"/><path d="m345 95 42 55-28-8-18 18-24-20z" fill="#f6ece8"/><path d="m400 310 150-120 90 70 70-50 90 100z" fill="#35386b"/>
<rect y="310" width="800" height="170" fill="url(#w)"/><path d="M485 330h70M465 352h110M490 374h60M475 396h90" stroke="#ffe9bd" stroke-width="6" stroke-linecap="round" opacity=".7"/>
<path d="M0 480V270l22-50 22 50 18-70 26 80 20-40 30 100 40 60 60 80z" fill="#171c3a"/></svg>`
}
const url = (name) => `https://demo/${name}`
const text = (t) => ({ type: 'text', text: t })
const message = (id, title, minutes, parts, images = []) => ({
  id, title, images, app: 'Discord', avatar: url(id), time: Date.now() - minutes * 60000 - 1000,
  body: parts.map((p) => p.text ?? `:${p.name}:`).join(''), parts
})
const party = { type: 'emoji', name: 'party', url: url('party') }
const items = [
  message('maya', 'Maya (#hiking)', 0, [text('Made it to the lake! '), party], [{ url: url('lake'), width: 800, height: 480 }]),
  message('sam', 'Sam', 6, [text('Are we still on for game night? I can bring snacks')]),
  message('jo', 'Jo (#general)', 24, [text('@you the build is green again '), party])
]
const SHOTS = {
  popup: { popup: items[1] },
  picture: { popup: items[0] },
  list: {},
  fullscreen: { popup: items[0], click: '.popup-image' }
}

const shell = (shot) => `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#000;overflow:hidden">
<iframe id="f" src="/index.html" style="border:0;display:block;width:800px;height:480px"></iframe><script>
const { click, popup = null } = ${JSON.stringify(shot)}
const payload = { items: ${JSON.stringify(items)}, popup, queued: 0, problem: null }
addEventListener('message', (e) => {
  const p = e.data.payload
  if (p?.type !== 'hello' || p.request !== 'fresh') return
  f.contentWindow.postMessage({ source: 'deskthing', app: 'discord-notifications', type: 'state', payload }, '*')
  if (click) setTimeout(() => f.contentDocument.querySelector(click).click(), 500)
})</script>`

const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' }
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost')
  const reply = (type, body) => res.writeHead(200, { 'content-type': type }).end(body)
  if (u.pathname === '/shell') return reply('text/html', shell(SHOTS[u.searchParams.get('shot')]))
  if (u.pathname === '/proxy/v1') return reply('image/svg+xml', ART[u.searchParams.get('url').split('/').pop()])
  const file = path.join(CLIENT, path.basename(u.pathname))
  if (!existsSync(file)) return res.writeHead(404).end()
  reply(TYPES[path.extname(file)] ?? 'application/octet-stream', readFileSync(file))
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))

mkdirSync(OUT, { recursive: true })
const profile = mkdtempSync(path.join(os.tmpdir(), 'screenshots-'))
try {
  for (const shot of Object.keys(SHOTS)) {
    const file = path.join(OUT, `${shot}.png`)
    rmSync(file, { force: true })
    await promisify(execFile)(CHROME, [
      '--headless=new', `--user-data-dir=${profile}`, '--no-first-run', '--hide-scrollbars',
      '--force-device-scale-factor=1', '--window-size=800,480', '--virtual-time-budget=3000',
      `--screenshot=${file}`, `http://127.0.0.1:${server.address().port}/shell?shot=${shot}`
    ], { timeout: 60000 })
    if (!existsSync(file)) throw new Error(`Chrome made no picture for "${shot}"`)
    console.log(file)
  }
} finally {
  server.close()
  rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}

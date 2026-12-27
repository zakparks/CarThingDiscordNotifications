import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createDeskThing } from '@deskthing/server'
import {
  DESKTHING_EVENTS,
  SETTING_TYPES,
  type AppSettings,
  type SettingOption
} from '@deskthing/types'
import manifest from '../deskthing/manifest.json'
import { APP_LIST, CHECK, CLEAR, DISMISS, ENGAGE, HELLO, HIDE_CONTROLS, STATE, TEST } from '../shared/types.ts'
import { Session, STAY, type Config } from './session.ts'
import { startDiscordRpc } from './discordRpc.ts'
import { startToastSource } from './toastSource.ts'

type Message = { type: string; request?: string; payload?: unknown }
const DeskThing = createDeskThing<Message, Message>()

const SELF = manifest.id
const here = path.dirname(fileURLToPath(import.meta.url))
const bundled = (file: string) => [
  path.join(here, '..', 'bin', file), // installed: <app>/server/index.js
  path.join(process.cwd(), 'deskthing', 'bin', file) // `npm run dev`
]
const SCRIPT_PATHS = bundled('toast-listener.ps1')
const ENV_TEMPLATES = bundled('discord.env.example')

const BUILT_IN_VIEWS: SettingOption[] = [
  { label: 'Stay on Discord Notifications', value: STAY },
  { label: 'Dashboard', value: 'dashboard' },
  { label: 'Now Playing', value: 'nowplaying' },
  { label: 'Clock', value: 'clock' },
  { label: 'Local Audio', value: 'audio' }
]

const SETTINGS: AppSettings = {
  popups: {
    id: 'popups',
    type: SETTING_TYPES.BOOLEAN,
    label: 'Pop up new messages',
    description: 'Switch the Car Thing to the message when one arrives. Off: messages are only listed.',
    value: true
  },
  popupSeconds: {
    id: 'popupSeconds',
    type: SETTING_TYPES.RANGE,
    label: 'Seconds on screen',
    value: 8,
    min: 3,
    max: 30,
    step: 1
  },
  returnTo: {
    id: 'returnTo',
    type: SETTING_TYPES.SELECT,
    label: 'After a pop-up, go to',
    description: "DeskThing doesn't tell apps what was on screen before, so pick the view you normally use.",
    value: 'audio',
    options: BUILT_IN_VIEWS
  },
  hideText: {
    id: 'hideText',
    type: SETTING_TYPES.BOOLEAN,
    label: 'Hide message text',
    description: 'Show who it is from, but not what it says.',
    value: false
  },
  apps: {
    id: 'apps',
    type: SETTING_TYPES.STRING,
    label: 'Windows apps to show',
    description: 'App names as Windows notifications show them, separated by commas.',
    value: 'Discord'
  }
}

function readConfig(s: AppSettings | null | undefined): Config & { apps: string } {
  const get = <T>(id: string): T => (s?.[id]?.value ?? SETTINGS[id].value) as T
  const seconds = Number(get('popupSeconds'))
  return {
    popups: Boolean(get('popups')),
    popupSeconds: Number.isFinite(seconds) ? Math.min(30, Math.max(3, seconds)) : 8,
    returnTo: get<string>('returnTo') || STAY,
    hideText: Boolean(get('hideText')),
    apps: get<string>('apps').trim() || 'Discord'
  }
}

let session: Session | null = null
let stopSource: (() => void) | null = null
let stopRpc: (() => void) | null = null
/** While true, Discord itself sends us messages, so its Windows notifications are duplicates */
let rpcLive = false
let toastProblem: string | null = null
let watchedApps = ''
let knownViews = ''

/** Addresses the device's shell rather than our page. Its CONFIG handler merges this into its preferences. */
const asView = (name: string) => ({ name, enabled: true, running: true, timeStarted: 0, prefIndex: 0 })

function switchView(name: string) {
  DeskThing.send({
    app: 'client',
    type: 'configuration',
    request: 'set',
    payload: { currentView: asView(name) }
  })
}

/**
 * DeskThing draws its media controls outside our page. The page only asks to hide them when they are
 * showing, so putting them back means visible and open. Don't include currentView here: a new
 * currentView object makes the shell drop down its app tray, even when the view is the same.
 */
let controlsHidden = false
function hideControls(hide: boolean) {
  if (hide === controlsHidden) return
  controlsHidden = hide
  DeskThing.send({
    app: 'client',
    type: 'configuration',
    request: 'set',
    payload: { miniplayer: { state: 'peek', visible: !hide, position: 'bottom' } }
  })
}

/** After an update, a page that was already open keeps running the old code. Leaving and returning reloads it. */
let reloadedAt = 0
function reloadIfOld(version: unknown): boolean {
  if (version === manifest.version) return false
  if (Date.now() - reloadedAt > 30000) {
    reloadedAt = Date.now()
    console.log(`Reloading the device page: it runs ${version ?? 'an old version'}, not ${manifest.version}`)
    switchView('dashboard')
    setTimeout(() => switchView(SELF), 700)
  }
  return true
}

function watch(apps: string) {
  if (apps === watchedApps) return
  watchedApps = apps
  stopSource?.()
  stopSource = startToastSource(SCRIPT_PATHS, apps, {
    onNotice: (notice, existing) => {
      if (rpcLive && notice.app.toLowerCase().includes('discord')) return
      session?.add(notice, existing)
    },
    onProblem: (problem) => {
      if (problem) console.warn(problem)
      toastProblem = problem
      showProblem()
    }
  })
}

/** Windows notifications are only the backup while RPC works, so their problems can wait. */
function showProblem() {
  session?.setProblem(rpcLive ? null : toastProblem)
}

function sendTest() {
  session?.add({
    id: `test-${Date.now()}`,
    app: 'Discord',
    title: 'Test message (#general)',
    body: 'If you can read this on the Car Thing, pop-ups work.',
    time: Date.now()
  })
}

const start = async () => {
  shutdown()
  await DeskThing.initSettings(SETTINGS)
  const config = readConfig(await DeskThing.getSettings())
  session = new Session(config, {
    self: SELF,
    switchView,
    check: () => DeskThing.send({ type: CHECK }),
    onClosed: () => hideControls(false),
    send: (payload) => DeskThing.send({ type: STATE, payload })
  })
  DeskThing.initActions([
    { id: 'dismiss', name: 'Dismiss pop-up', version: manifest.version, enabled: true, icon: SELF },
    { id: 'clear', name: 'Clear messages', version: manifest.version, enabled: true, icon: SELF },
    { id: 'test', name: 'Send test pop-up', version: manifest.version, enabled: true, icon: SELF }
  ])
  watch(config.apps)
  stopRpc = startDiscordRpc(ENV_TEMPLATES, {
    onNotice: (notice) => session?.add(notice),
    onLive: (live) => {
      rpcLive = live
      showProblem()
    },
    log: (message) => console.log(`Discord RPC: ${message}`)
  })
}

function shutdown() {
  hideControls(false)
  stopRpc?.()
  stopRpc = null
  rpcLive = false
  stopSource?.()
  session?.stop()
  stopSource = null
  session = null
  watchedApps = ''
}

DeskThing.on(DESKTHING_EVENTS.START, start)
DeskThing.on(DESKTHING_EVENTS.STOP, async () => shutdown())
DeskThing.on(DESKTHING_EVENTS.PURGE, async () => shutdown())

DeskThing.on(DESKTHING_EVENTS.SETTINGS, (e) => {
  if (!session) return
  const config = readConfig((e as Message).payload as AppSettings)
  session.setConfig(config)
  watch(config.apps)
})

DeskThing.on(DESKTHING_EVENTS.CLIENT_STATUS, (e) => {
  if ((e as Message).request === 'closed') session?.maybeClosed()
})

DeskThing.on(DESKTHING_EVENTS.ACTION, (e) => {
  const id = ((e as Message).payload as { id?: string } | undefined)?.id
  if (id === 'dismiss') session?.dismiss()
  if (id === 'clear') session?.clear()
  if (id === 'test') sendTest()
})

DeskThing.on(HELLO, (e) => {
  if (reloadIfOld(((e as Message).payload as { version?: string } | undefined)?.version)) return
  session?.hello()
  if ((e as Message).request === 'fresh') session?.resend()
})
DeskThing.on(DISMISS, () => session?.dismiss())
DeskThing.on(ENGAGE, () => session?.engage())
DeskThing.on(HIDE_CONTROLS, (e) => {
  const { hide, recover } = ((e as Message).payload ?? {}) as { hide?: boolean; recover?: boolean }
  // After a crash we no longer know that we hid them, but the page does.
  if (recover) controlsHidden = true
  hideControls(Boolean(hide))
})
DeskThing.on(CLEAR, () => session?.clear())
DeskThing.on(TEST, () => sendTest())

// The device knows which apps are installed; offer them all as places to return to.
DeskThing.on(APP_LIST, (e) => {
  const apps = (e as Message).payload as { name: string; label: string }[]
  if (!Array.isArray(apps)) return
  const extra = apps
    .filter((a) => a.name !== SELF && !BUILT_IN_VIEWS.some((v) => v.value === a.name))
    .map((a) => ({ label: a.label, value: a.name }))
  const key = JSON.stringify(extra)
  if (key === knownViews) return
  knownViews = key
  void DeskThing.setSettingOptions('returnTo', [...BUILT_IN_VIEWS, ...extra])
})

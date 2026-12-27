import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline'
import type { Notice } from '../shared/types.ts'

export type ToastEvent =
  | { type: 'toast'; id: string; app: string; texts: string[]; time: number; existing: boolean }
  | { type: 'ready' }
  | { type: 'denied' }
  | { type: 'error'; message: string }

type Handlers = {
  onNotice: (notice: Notice, existing: boolean) => void
  onProblem: (problem: string | null) => void
}

export const DENIED =
  'Windows is blocking notification access. On the PC, open Settings > Privacy & security > Notifications and turn it on for desktop apps.'

const ROOT = process.env.SystemRoot || 'C:\\Windows'
const POWERSHELL_DIR = path.join(ROOT, 'System32', 'WindowsPowerShell', 'v1.0')

// DeskThing starts apps with an almost empty environment, which PowerShell can't run in.
const ENV: NodeJS.ProcessEnv = {
  ...process.env,
  SystemRoot: ROOT,
  windir: ROOT,
  PATH: [path.join(ROOT, 'System32'), ROOT, POWERSHELL_DIR].join(';'),
  PSModulePath: path.join(POWERSHELL_DIR, 'Modules')
}

export function toNotice(e: Extract<ToastEvent, { type: 'toast' }>): Notice {
  const texts = e.texts.map((t) => t.trim()).filter(Boolean)
  return {
    id: e.id,
    app: e.app,
    title: texts[0] ?? e.app,
    body: texts.slice(1).join('\n'),
    time: e.time
  }
}

/** Runs toast-listener.ps1 and restarts it if it dies. Returns a stop function. */
export function startToastSource(scriptPaths: string[], apps: string, h: Handlers): () => void {
  let child: ChildProcess | null = null
  let retry: NodeJS.Timeout | null = null
  let stopped = false
  let everReady = false
  let delay = 2000

  const script = scriptPaths.find((p) => existsSync(p))
  if (process.platform !== 'win32' || !script) {
    h.onProblem(script ? 'This app only works on Windows.' : 'toast-listener.ps1 is missing. Reinstall the app.')
    return () => {}
  }

  const launch = () => {
    let reported = false
    const proc = spawn(
      path.join(POWERSHELL_DIR, 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Apps', apps],
      { env: ENV, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }
    )
    child = proc
    // Reading a closed pipe is normal during shutdown.
    proc.stdin.on('error', () => {})
    proc.stderr.on('data', (d) => console.error(`toast-listener: ${String(d).trim()}`))

    createInterface({ input: proc.stdout }).on('line', (line) => {
      if (stopped) return
      let e: ToastEvent
      try {
        e = JSON.parse(line)
      } catch {
        return
      }
      if (e.type === 'toast') {
        // After a restart the backlog may hold messages that arrived while we were down,
        // but they must not all pop up at once, so they stay marked as existing.
        h.onNotice(toNotice(e), e.existing)
      } else if (e.type === 'ready') {
        everReady = true
        delay = 2000
        h.onProblem(null)
      } else {
        reported = true
        h.onProblem(e.type === 'denied' ? DENIED : `Can't read Windows notifications: ${e.message}`)
      }
    })

    let ended = false
    const onEnd = (why: string) => {
      if (ended) return
      ended = true
      if (stopped) return
      if (!reported) h.onProblem(`Notification listener stopped (${why}). Restarting.`)
      console.warn(`toast-listener ended: ${why}, wasReady=${everReady}`)
      retry = setTimeout(launch, delay)
      delay = Math.min(delay * 2, 60000)
    }
    proc.on('error', (err) => onEnd(err.message))
    proc.on('exit', (code) => onEnd(`exit code ${code}`))
  }

  launch()
  return () => {
    stopped = true
    if (retry) clearTimeout(retry)
    child?.stdin?.end()
    child?.kill()
  }
}

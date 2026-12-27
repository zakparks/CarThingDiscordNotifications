import type { Notice, ViewState } from '../shared/types.ts'
import { HELLO_INTERVAL_MS } from '../shared/types.ts'

export type Config = {
  popups: boolean
  popupSeconds: number
  /** View to go back to after a pop-up, or STAY */
  returnTo: string
  hideText: boolean
}

export const STAY = 'stay'
const MAX_ITEMS = 50
const MAX_QUEUE = 5
/** If the device hasn't shown our app this long after we asked, give up on the pop-up */
export const OPEN_TIMEOUT_MS = 15000

type Deps = {
  send: (state: ViewState) => void
  switchView: (view: string) => void
  /** Our own view name */
  self: string
  now?: () => number
}

/**
 * Decides what is on the device. The device only receives messages for the app it is
 * showing, so a pop-up means: switch to our app, wait for its HELLO, show, switch back.
 */
export class Session {
  private items: Notice[] = []
  private queue: Notice[] = []
  private popup: Notice | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private lastHello = -Infinity
  /** True when we took over the screen, so we owe the user their previous view */
  private tookOver = false
  private problem: string | null = null
  private config: Config
  private deps: Deps

  constructor(config: Config, deps: Deps) {
    this.config = config
    this.deps = deps
  }

  private now = () => (this.deps.now ?? Date.now)()
  private get onScreen() {
    return this.now() - this.lastHello < HELLO_INTERVAL_MS * 1.75
  }

  setConfig(config: Config) {
    this.config = config
    this.push()
  }

  setProblem(problem: string | null) {
    this.problem = problem
    this.push()
  }

  add(notice: Notice, silent = false) {
    if (this.items.some((i) => i.id === notice.id)) return
    this.items = [notice, ...this.items].sort((a, b) => b.time - a.time).slice(0, MAX_ITEMS)
    if (!silent && this.config.popups) {
      // In a burst keep the newest; the rest are still in the list.
      this.queue = [...this.queue, notice].slice(-MAX_QUEUE)
      if (!this.popup) {
        if (this.onScreen) return this.showNext()
        this.takeOver()
      }
    }
    this.push()
  }

  /** Our app is on screen (sent on load and then repeatedly) */
  hello() {
    const wasOnScreen = this.onScreen
    this.lastHello = this.now()
    if (!this.popup && this.queue.length) return this.showNext()
    if (!wasOnScreen) this.push()
  }

  /** Our app left the screen */
  closed() {
    this.lastHello = -Infinity
    this.tookOver = false
    this.popup = null
    this.queue = []
    this.clearTimer()
  }

  /** The user opened our app's page fresh and needs the whole state */
  resend() {
    this.push()
  }

  dismiss() {
    if (this.popup) this.showNext()
  }

  clear() {
    this.items = []
    this.push()
  }

  stop() {
    this.clearTimer()
  }

  private takeOver() {
    if (this.tookOver) return
    this.tookOver = true
    this.deps.switchView(this.deps.self)
    this.setTimer(() => {
      this.queue = []
      this.tookOver = false
    }, OPEN_TIMEOUT_MS)
  }

  private showNext() {
    this.clearTimer()
    this.popup = this.queue.shift() ?? null
    this.push()
    if (this.popup) {
      this.setTimer(() => this.showNext(), this.config.popupSeconds * 1000)
    } else if (this.tookOver) {
      this.tookOver = false
      if (this.config.returnTo !== STAY) {
        this.lastHello = -Infinity
        this.deps.switchView(this.config.returnTo)
      }
    }
  }

  private setTimer(fn: () => void, ms: number) {
    this.clearTimer()
    this.timer = setTimeout(fn, ms)
  }

  private clearTimer() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  private push() {
    if (!this.onScreen) return
    const mask = (n: Notice): Notice => 
      this.config.hideText ? { ...n, body: 'New message', parts: undefined, images: undefined } : n
    this.deps.send({
      items: this.items.map(mask),
      popup: this.popup && mask(this.popup),
      queued: this.queue.length,
      problem: this.problem
    })
  }
}

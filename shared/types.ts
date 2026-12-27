export type Part = { type: 'text'; text: string } | { type: 'emoji'; name: string; url: string }
export type Media = { url: string; width?: number; height?: number }

/** One notification, as shown on the device. */
export type Notice = {
  id: string
  app: string
  title: string
  body: string
  /** Epoch ms */
  time: number
  /** Only from Discord RPC. Windows notifications carry plain text. */
  parts?: Part[]
  images?: Media[]
  avatar?: string
}

export type ViewState = {
  items: Notice[]
  /** The notification currently popped up, if any */
  popup: Notice | null
  /** How many more pop-ups are waiting */
  queued: number
  /** Problem with the Windows listener, in words the user can act on */
  problem: string | null
}

/** Message types, device -> server */
export const HELLO = 'hello'
export const DISMISS = 'dismiss'
/** The user opened something from the pop-up, so stay here instead of going back */
export const ENGAGE = 'engage'
/** Payload true hides DeskThing's media controls, false brings them back */
export const HIDE_CONTROLS = 'hide-controls'
export const CLEAR = 'clear'
export const TEST = 'test'
export const APP_LIST = 'app-list'
/** Message type, server -> device */
export const STATE = 'state'
/** Asks the page to answer with HELLO, to find out whether it is still open */
export const CHECK = 'check'

/** The device repeats HELLO this often so the server knows our app is on screen */
export const HELLO_INTERVAL_MS = 4000

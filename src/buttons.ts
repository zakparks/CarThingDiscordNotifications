import { useEffect } from 'react'
import { EventMode } from '@deskthing/types'
import type { createDeskThing } from '@deskthing/client'

type Client = Pick<ReturnType<typeof createDeskThing>, 'triggerKey' | 'overrideKeys' | 'restoreKeys'>
const LONG_PRESS_MS = 400 // The same as DeskThing's own

/**
 * Buttons go to whichever page has focus: ours after a tap, otherwise DeskThing's shell. DeskThing's
 * library passes ours on, but leaves two gaps that look like a freeze:
 * - It sends only "down" and "up", while the top and back buttons are mapped to short and long presses.
 * - The menu that the dial opens listens only for real key presses in the shell, so we have to give
 *   the shell focus or nothing can be picked. The dial must also turn the menu, not scroll our page.
 */
export function useButtons(client: Client, isOurs: (code: string) => boolean, scroll: (step: number) => void) {
  useEffect(() => {
    const held = new Map<string, { timer: number; long: boolean }>()

    const onDown = (e: KeyboardEvent) => {
      if (held.has(e.code) || isOurs(e.code)) return
      const press = { long: false, timer: 0 }
      press.timer = window.setTimeout(() => {
        press.long = true
        void client.triggerKey({ id: e.code, mode: EventMode.PressLong })
      }, LONG_PRESS_MS)
      held.set(e.code, press)
    }
    const onUp = (e: KeyboardEvent) => {
      const press = held.get(e.code)
      if (!press) return
      held.delete(e.code)
      clearTimeout(press.timer)
      if (!press.long) void client.triggerKey({ id: e.code, mode: EventMode.PressShort })
      if (e.code === 'Enter') window.parent.focus()
    }

    const onWheel = (e: WheelEvent) => {
      // The dial arrives as a horizontal wheel event.
      if (document.hasFocus()) scroll(Math.sign(e.deltaX || e.deltaY))
    }
    const onFocus = () => client.overrideKeys(['wheel'])
    const onBlur = () => {
      client.restoreKeys(['wheel'])
      held.forEach((press) => clearTimeout(press.timer))
      held.clear()
    }

    document.addEventListener('keydown', onDown)
    document.addEventListener('keyup', onUp)
    document.addEventListener('wheel', onWheel)
    window.addEventListener('focus', onFocus)
    window.addEventListener('blur', onBlur)
    window.focus()
    if (document.hasFocus()) onFocus()
    return () => {
      document.removeEventListener('keydown', onDown)
      document.removeEventListener('keyup', onUp)
      document.removeEventListener('wheel', onWheel)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('blur', onBlur)
      onBlur()
    }
  }, [])
}

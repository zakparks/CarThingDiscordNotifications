import { useEffect, useRef, useState } from 'react'
import { createDeskThing } from '@deskthing/client'
import {
  APP_LIST, CLEAR, DISMISS, HELLO, HELLO_INTERVAL_MS, STATE, TEST,
  type Notice, type ViewState
} from '../shared/types'

type Message = { type: string; request?: string; payload?: any; app?: string }
const DeskThing = createDeskThing<Message, Message>()
const send = (type: string, extra: Partial<Message> = {}) => DeskThing.send({ type, ...extra })

function ago(time: number, now: number) {
  const min = Math.floor((now - time) / 60000)
  if (min < 1) return 'now'
  if (min < 60) return `${min}m`
  if (min < 1440) return `${Math.floor(min / 60)}h`
  return `${Math.floor(min / 1440)}d`
}

function Popup({ notice, queued }: { notice: Notice; queued: number }) {
  return (
    <button className="popup" onClick={() => send(DISMISS)}>
      <span className="popup-app">
        {notice.app}
        {queued > 0 && <span className="queued">{queued} more</span>}
      </span>
      <span className="popup-title">{notice.title}</span>
      <span className="popup-body">{notice.body}</span>
    </button>
  )
}

export default function App() {
  const [state, setState] = useState<ViewState | null>(null)
  const [now, setNow] = useState(Date.now())
  const list = useRef<HTMLDivElement>(null)
  const popupOpen = Boolean(state?.popup)

  useEffect(() => {
    const off = DeskThing.on(STATE, (m) => {
      setState((m as Message).payload)
      setNow(Date.now())
    })
    send(HELLO, { request: 'fresh' })
    const beat = setInterval(() => {
      send(HELLO)
      setNow(Date.now())
    }, HELLO_INTERVAL_MS)
    DeskThing.getApps().then((apps) => {
      if (apps) {
        send(APP_LIST, {
          payload: apps.map((a) => ({ name: a.name, label: a.manifest?.label || a.name }))
        })
      }
    })
    return () => {
      off()
      clearInterval(beat)
    }
  }, [])

  // The dial scrolls the list. It arrives as a horizontal wheel event.
  useEffect(() => {
    DeskThing.overrideKeys(['wheel'])
    const onWheel = (e: WheelEvent) => {
      list.current?.scrollBy({ top: Math.sign(e.deltaX || e.deltaY) * 90 })
    }
    document.addEventListener('wheel', onWheel)
    return () => {
      document.removeEventListener('wheel', onWheel)
      DeskThing.restoreKeys(['wheel'])
    }
  }, [])

  // During a pop-up, pressing the dial or the back button dismisses it.
  useEffect(() => {
    if (!popupOpen) return
    const keys = ['Enter', 'Escape']
    DeskThing.overrideKeys(keys)
    const onKey = (e: KeyboardEvent) => {
      if (!keys.includes(e.code)) return
      e.preventDefault()
      if (!e.repeat) send(DISMISS)
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      DeskThing.restoreKeys(keys)
    }
  }, [popupOpen])

  if (!state) return <div className="empty">Connecting…</div>
  if (state.popup) return <Popup key={state.popup.id} notice={state.popup} queued={state.queued} />

  return (
    <div className="screen">
      {state.problem && <div className="problem">{state.problem}</div>}
      {state.items.length === 0 ? (
        <div className="empty">
          <p>No messages yet</p>
          <button className="action" onClick={() => send(TEST)}>Send a test</button>
        </div>
      ) : (
        <>
          <div className="bar">
            <span>Messages</span>
            <button className="action" onClick={() => send(CLEAR)}>Clear</button>
          </div>
          <div className="list" ref={list}>
            {state.items.map((n) => (
              <div className="row" key={n.id}>
                <div className="row-head">
                  <span className="row-title">{n.title}</span>
                  <span className="row-time">{ago(n.time, now)}</span>
                </div>
                <div className="row-body">{n.body}</div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

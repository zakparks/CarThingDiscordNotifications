import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { createDeskThing } from '@deskthing/client'
import manifest from '../deskthing/manifest.json'
import {
  APP_LIST, CHECK, CLEAR, DISMISS, ENGAGE, HELLO, HELLO_INTERVAL_MS, HIDE_CONTROLS, STATE, TEST,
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

/** The Car Thing has no internet access, so DeskThing on the PC fetches images for it. */
const viaPc = (url: string) => `/proxy/v1?url=${encodeURIComponent(url)}`

function Picture(props: { src: string; className: string; alt?: string; onOpen?: () => void }) {
  const { src, className, alt = '', onOpen } = props
  const [failed, setFailed] = useState(false)
  if (failed) return alt ? <>{alt}</> : null
  const open = onOpen && ((e: MouseEvent) => {
    e.stopPropagation()
    onOpen()
  })
  return <img className={className} src={viaPc(src)} alt={alt} onError={() => setFailed(true)} onClick={open} />
}

// DeskThing's media controls shrink our page. At full height it is 800x480.
const controlsShowing = () => window.innerHeight < window.innerWidth * 0.6 - 20
const HIDDEN_KEY = 'discord-notifications-controls-hidden'
const setHidden = (hide: boolean, recover = false) => {
  if (hide) localStorage.setItem(HIDDEN_KEY, '1')
  else localStorage.removeItem(HIDDEN_KEY)
  send(HIDE_CONTROLS, { payload: { hide, recover } })
}

/** An image over the whole screen, media controls included. Tap anywhere to close. */
function Viewer({ src, onClose }: { src: string; onClose: () => void }) {
  useEffect(() => {
    if (!controlsShowing()) return
    setHidden(true)
    return () => setHidden(false)
  }, [])
  return (
    <div className="overlay viewer" role="button" onClick={onClose}>
      <Picture className="viewer-image" src={src} alt="Image unavailable" />
    </div>
  )
}

function Body({ notice }: { notice: Notice }) {
  if (!notice.parts) return <>{notice.body}</>
  return (
    <>
      {notice.parts.map((p, i) =>
        p.type === 'text' ? p.text : <Picture key={i} className="emoji" src={p.url} alt={`:${p.name}:`} />
      )}
    </>
  )
}

type FullProps = { notice: Notice; queued?: number; onClose: () => void; onImage: (url: string) => void }

/** One message filling the page: a new pop-up, or one opened from the list */
function FullMessage({ notice, queued = 0, onClose, onImage }: FullProps) {
  const images = notice.images ?? []
  return (
    <div className={images.length ? 'overlay popup with-image' : 'overlay popup'} role="button" onClick={onClose}>
      <span className="popup-head">
        {notice.avatar && <Picture className="avatar" src={notice.avatar} />}
        <span className="popup-title">{notice.title}</span>
        {queued > 0 && <span className="queued">{queued} more</span>}
      </span>
      {notice.body && <span className="popup-body"><Body notice={notice} /></span>}
      {images.length > 0 && (
        <span className="popup-images">
          {images.slice(0, 2).map((m) => (
            <Picture key={m.url} className="popup-image" src={m.url} alt="Image unavailable" onOpen={() => onImage(m.url)} />
          ))}
          {images.length > 2 && <span className="queued">+{images.length - 2}</span>}
        </span>
      )}
    </div>
  )
}

export default function App() {
  const [state, setState] = useState<ViewState | null>(null)
  const [now, setNow] = useState(Date.now())
  const list = useRef<HTMLDivElement>(null)
  const [opened, setOpened] = useState<Notice | null>(null)
  const [image, setImage] = useState<string | null>(null)
  const popupId = state?.popup?.id
  const covered = Boolean(popupId || opened || image)

  // A new message takes over from whatever was open.
  useEffect(() => {
    if (!popupId) return
    setOpened(null)
    setImage(null)
  }, [popupId])

  /** Closes the top layer. An image always closes to the list. */
  const close = () => {
    if (image) {
      setImage(null)
      setOpened(null)
    } else if (popupId) send(DISMISS)
    else setOpened(null)
  }
  const closeRef = useRef(close)
  closeRef.current = close

  const openImage = (url: string) => {
    if (popupId) send(ENGAGE)
    setImage(url)
  }

  useEffect(() => {
    const off = DeskThing.on(STATE, (m) => {
      setState((m as Message).payload)
      setNow(Date.now())
    })
    const payload = { version: manifest.version }
    send(HELLO, { request: 'fresh', payload })
    // The page went away with an image open, before it could bring the media controls back.
    if (localStorage.getItem(HIDDEN_KEY)) setHidden(false, true)
    const offCheck = DeskThing.on(CHECK, () => send(HELLO, { payload }))
    const beat = setInterval(() => {
      send(HELLO, { payload })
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
      offCheck()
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

  // While something covers the list, pressing the dial or the back button closes it.
  useEffect(() => {
    if (!covered) return
    const keys = ['Enter', 'Escape']
    DeskThing.overrideKeys(keys)
    const onKey = (e: KeyboardEvent) => {
      if (!keys.includes(e.code)) return
      e.preventDefault()
      if (!e.repeat) closeRef.current()
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      DeskThing.restoreKeys(keys)
    }
  }, [covered])

  if (!state) return <div className="empty">Connecting…</div>
  const full = state.popup ?? opened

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
              <div className="row" role="button" key={n.id} onClick={() => setOpened(n)}>
                {n.avatar && <Picture className="avatar" src={n.avatar} />}
                <div className="row-text">
                  <div className="row-head">
                    <span className="row-title">{n.title}</span>
                    <span className="row-time">{ago(n.time, now)}</span>
                  </div>
                  <div className="row-body">{n.body || !n.images?.length ? <Body notice={n} /> : 'Sent an image'}</div>
                </div>
                {n.images?.[0] && <Picture className="thumb" src={n.images[0].url} />}
              </div>
            ))}
          </div>
        </>
      )}
      {full && !image && (
        <FullMessage key={full.id} notice={full} queued={state.popup ? state.queued : 0} onClose={close} onImage={openImage} />
      )}
      {image && <Viewer src={image} onClose={close} />}
    </div>
  )
}

import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'
import { CHECK_TIMEOUT_MS, OPEN_TIMEOUT_MS, STAY, Session, type Config } from '../server/session.ts'
import { toNotice } from '../server/toastSource.ts'
import type { Notice, ViewState } from '../shared/types.ts'

beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 }))
afterEach(() => mock.timers.reset())

const note = (id: string): Notice => ({ id, app: 'Discord', title: `T${id}`, body: `B${id}`, time: Number(id) })

function setup(over: Partial<Config> = {}) {
  const sent: ViewState[] = []
  const views: string[] = []
  const calls: string[] = []
  const s = new Session(
    { popups: true, popupSeconds: 5, returnTo: 'audio', hideText: false, ...over },
    { self: 'me', check: () => calls.push('check'), onClosed: () => calls.push('closed'), send: (v) => sent.push(v), switchView: (v) => views.push(v) }
  )
  return { s, views, sent, calls, last: () => sent[sent.length - 1] }
}

test('takes over the screen, shows the pop-up, then goes back', () => {
  const { s, views, sent, last } = setup()
  s.add(note('1'))
  assert.deepEqual(views, ['me'])
  assert.equal(sent.length, 0)
  s.hello()
  assert.equal(last().popup?.id, '1')
  mock.timers.tick(5000)
  assert.equal(last().popup, null)
  assert.deepEqual(views, ['me', 'audio'])
})

test('leaves the view alone when the user already had the app open', () => {
  const { s, views, last } = setup()
  s.hello()
  s.add(note('1'))
  assert.equal(last().popup?.id, '1')
  s.dismiss()
  assert.equal(last().popup, null)
  assert.deepEqual(views, [])
})

test('shows a burst one at a time and switches views once', () => {
  const { s, views, last } = setup()
  s.add(note('1'))
  s.add(note('2'))
  s.hello()
  assert.equal(last().popup?.id, '1')
  assert.equal(last().queued, 1)
  s.dismiss()
  assert.equal(last().popup?.id, '2')
  s.dismiss()
  assert.deepEqual(views, ['me', 'audio'])
})

test('does not pull the user back if they navigate away mid pop-up', () => {
  const { s, views } = setup()
  s.add(note('1'))
  s.hello()
  s.maybeClosed()
  mock.timers.tick(60_000)
  assert.deepEqual(views, ['me'])
})

test('a false "closed" from DeskThing does not disturb a pop-up', () => {
  const { s, views, last, calls } = setup()
  s.add(note('1'))
  s.maybeClosed() // the app tray opens while our page is still loading
  mock.timers.tick(CHECK_TIMEOUT_MS)
  s.hello()
  assert.equal(last().popup?.id, '1')
  s.maybeClosed()
  assert.deepEqual(calls, ['check'])
  s.hello() // the page answers
  mock.timers.tick(CHECK_TIMEOUT_MS)
  assert.deepEqual(calls, ['check'])
  mock.timers.tick(3000)
  assert.deepEqual(views, ['me', 'audio'])
})

test('a real close is noticed when the page does not answer', () => {
  const { s, calls } = setup()
  s.hello()
  s.maybeClosed()
  mock.timers.tick(CHECK_TIMEOUT_MS)
  assert.deepEqual(calls, ['check', 'closed'])
})

test('drops the pop-up if the device never opens, and recovers for the next one', () => {
  const { s, views, last } = setup()
  s.add(note('1'))
  mock.timers.tick(OPEN_TIMEOUT_MS)
  s.hello()
  assert.equal(last().popup, null)
  assert.equal(last().items.length, 1)
  mock.timers.tick(10_000)
  s.add(note('2'))
  assert.deepEqual(views, ['me', 'me'])
})

test('backlog, duplicates and disabled pop-ups never take over', () => {
  const a = setup()
  a.s.add(note('1'), true)
  a.s.add(note('1'))
  assert.deepEqual(a.views, [])
  const b = setup({ popups: false })
  b.s.add(note('1'))
  assert.deepEqual(b.views, [])
})

test('STAY keeps our app open; hideText never sends the message', () => {
  const { s, views, sent } = setup({ returnTo: STAY, hideText: true })
  s.add(note('1'))
  s.hello()
  s.dismiss()
  assert.deepEqual(views, ['me'])
  assert.ok(!JSON.stringify(sent).includes('B1'))
})

test('engaging with a pop-up cancels the timeout, the queue and the return', () => {
  const { s, views, last } = setup()
  s.add(note('1'))
  s.add(note('2'))
  s.hello()
  s.engage()
  mock.timers.tick(60_000)
  assert.equal(last().popup, null)
  assert.equal(last().items.length, 2)
  assert.deepEqual(views, ['me'])
})

test('maps toast text to title and body', () => {
  const base = { type: 'toast', id: 'x', app: 'Discord', time: 1, existing: false } as const
  assert.deepEqual(toNotice({ ...base, texts: ['Ann (#general)', 'hi', ''] }), {
    id: 'x', app: 'Discord', title: 'Ann (#general)', body: 'hi', time: 1
  })
  assert.equal(toNotice({ ...base, texts: [] }).title, 'Discord')
})

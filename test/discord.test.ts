import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { noticeFromRpc, parseContent } from '../server/discordMessage.ts'
import { createEnvFile, encodeFrame, frameReader, parseEnv } from '../server/discordRpc.ts'

const photo = {
  filename: 'cat.jpg', content_type: 'image/jpeg', width: 4080, height: 3072,
  url: 'https://cdn.discordapp.com/attachments/1/2/cat.jpg?ex=a&is=b&hm=c&',
  proxy_url: 'https://media.discordapp.net/attachments/1/2/cat.jpg?ex=a&is=b&hm=c&'
}

test('custom emoji become images, static and animated', () => {
  assert.deepEqual(parseContent('hi <:this:123> <a:party:456>!'), [
    { type: 'text', text: 'hi ' },
    { type: 'emoji', name: 'this', url: 'https://cdn.discordapp.com/emojis/123.webp?size=96' },
    { type: 'text', text: ' ' },
    { type: 'emoji', name: 'party', url: 'https://cdn.discordapp.com/emojis/456.gif?size=96' },
    { type: 'text', text: '!' }
  ])
})

test('mentions are readable and spoilers stay hidden', () => {
  const parts = parseContent('<@1> <@2> in <#3> ||secret||', [{ id: '1', username: 'ann' }])
  assert.deepEqual(parts, [{ type: 'text', text: '@ann @someone in #channel [spoiler]' }])
})

test('a photo is requested at screen size, keeps its signature, and hides the filename', () => {
  const n = noticeFromRpc({ title: 'Ann', body: 'cat.jpg', message: { id: '9', content: '', attachments: [photo] } })
  assert.equal(n.body, '')
  const image = n.images![0]
  assert.deepEqual([image.width, image.height], [638, 480])
  const q = new URL(image.url).searchParams
  assert.deepEqual([q.get('hm'), q.get('width'), q.get('format')], ['c', '638', 'webp'])
})

test('spoiler images, other files and foreign hosts are not fetched', () => {
  const n = noticeFromRpc({
    icon_url: 'http://192.168.1.1/x.png',
    message: {
      attachments: [
        { ...photo, filename: 'SPOILER_cat.jpg' },
        { filename: 'a.pdf', content_type: 'application/pdf', url: photo.url },
        { ...photo, filename: 'evil.png', proxy_url: 'https://discordapp.net.evil.com/x.png' }
      ]
    }
  })
  assert.deepEqual(n.images, [])
  assert.equal(n.avatar, undefined)
  assert.equal(n.body, '[spoiler attachment]\n📎 a.pdf\n📎 evil.png')
})

test('falls back to the body Discord supplies', () => {
  assert.equal(noticeFromRpc({ title: 'Ann', body: 'Ann started a call', message: {} }).body, 'Ann started a call')
})

test('frames survive being split and joined', () => {
  const seen: unknown[] = []
  const read = frameReader((op, d) => seen.push([op, d]))
  const all = Buffer.concat([encodeFrame(1, { a: 'é🎉' }), encodeFrame(3, { b: 2 })])
  for (const byte of all) read(Buffer.from([byte]))
  read(all)
  assert.deepEqual(seen, [[1, { a: 'é🎉' }], [3, { b: 2 }], [1, { a: 'é🎉' }], [3, { b: 2 }]])
})

test('env file needs both values', () => {
  assert.equal(parseEnv('CLIENT_ID=1\r\nCLIENT_SECRET=\r\nREDIRECT_URI=http://localhost\r\n'), null)
  assert.deepEqual(parseEnv('CLIENT_ID=1\r\nCLIENT_SECRET=s\r\n'), { id: '1', secret: 's', redirect: 'http://localhost' })
})

test('a blank env file is created once and never overwritten', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'discord-env-'))
  try {
    const file = path.join(dir, 'new', 'discord.env')
    const template = 'deskthing/bin/discord.env.example'
    assert.equal(createEnvFile(file, ['missing', template]), true)
    assert.equal(parseEnv(readFileSync(file, 'utf8')), null)
    writeFileSync(file, 'CLIENT_ID=mine')
    assert.equal(createEnvFile(file, [template]), false)
    assert.equal(readFileSync(file, 'utf8'), 'CLIENT_ID=mine')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

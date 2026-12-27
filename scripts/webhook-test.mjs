// Posts a custom emoji and an image to your own private server through a webhook, so rich
// notifications can be tested alone. Reads WEBHOOK_URL and EMOJI from discord.env.
import { readFileSync } from 'node:fs'
import path from 'node:path'

const file = path.join(process.env.LOCALAPPDATA, 'deskthing-discord-notifications', 'discord.env')
const env = readFileSync(file, 'utf8')
const get = (key) => env.match(new RegExp(`^${key}=[ \\t]*(.*?)[ \\t\\r]*$`, 'm'))?.[1] ?? ''
const url = get('WEBHOOK_URL')
if (!/^https:\/\/(\w+\.)?discord(app)?\.com\/api\/webhooks\//.test(url)) {
  console.error(`Add WEBHOOK_URL=<your webhook URL> to ${file}`)
  process.exit(1)
}
const emoji = get('EMOJI')
if (!/^<a?:\w+:\d+>$/.test(emoji)) console.warn('EMOJI is not set to something like <:name:123>, sending without one.')

const picture = await (await fetch('https://cdn.discordapp.com/embed/avatars/0.png')).blob()
const form = new FormData()
form.set('payload_json', JSON.stringify({ content: `Custom emoji ${emoji} and a picture`, allowed_mentions: { parse: [] } }))
form.set('files[0]', picture, 'test-picture.png')
const res = await fetch(url, { method: 'POST', body: form })
console.log(res.ok ? 'Sent.' : `FAILED: HTTP ${res.status} ${await res.text()}`)

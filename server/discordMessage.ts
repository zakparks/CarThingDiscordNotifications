import type { Media, Notice, Part } from '../shared/types.ts'

/** The parts of a NOTIFICATION_CREATE payload we use. Everything is optional: Discord's docs are thin here. */
export type RpcNotification = {
  channel_id?: string
  icon_url?: string
  title?: string
  body?: string
  message?: {
    id?: string
    content?: string
    timestamp?: string
    mentions?: unknown[]
    attachments?: RpcAttachment[]
    embeds?: Record<string, any>[]
    sticker_items?: { name?: string }[]
  }
}
type RpcAttachment = {
  filename?: string
  content_type?: string
  url?: string
  proxy_url?: string
  width?: number | null
  height?: number | null
}

const MAX_IMAGES = 4
const BOX = { width: 800, height: 480 }
const IMAGE_HOSTS = /(^|\.)(discordapp\.com|discordapp\.net|discord\.com)$/

/** Only Discord's own hosts: the PC fetches these, so a message must not be able to point it elsewhere. */
function discordUrl(raw: unknown): URL | null {
  if (typeof raw !== 'string') return null
  try {
    const url = new URL(raw)
    return url.protocol === 'https:' && IMAGE_HOSTS.test(url.hostname) ? url : null
  } catch {
    return null
  }
}

/** Asks Discord's media server for a copy no bigger than the screen. */
function media(raw: unknown, width?: number | null, height?: number | null): Media | null {
  const url = discordUrl(raw)
  if (!url) return null
  if (!width || !height) return { url: url.href }
  const scale = Math.min(1, BOX.width / width, BOX.height / height)
  const w = Math.max(1, Math.round(width * scale))
  const h = Math.max(1, Math.round(height * scale))
  if (scale < 1 && /^(media|images-ext-\d+)\.discordapp\.net$/.test(url.hostname)) {
    url.searchParams.set('format', 'webp')
    url.searchParams.set('width', String(w))
    url.searchParams.set('height', String(h))
  }
  return { url: url.href, width: w, height: h }
}

function mentionName(id: string, mentions: unknown[]): string {
  const user = mentions.find((m): m is Record<string, any> => (m as { id?: string } | null)?.id === id)
  return `@${user?.nick || user?.global_name || user?.username || 'someone'}`
}

/** Splits message text into plain text and custom emoji. */
export function parseContent(content: string, mentions: unknown[] = []): Part[] {
  const parts: Part[] = []
  const text = (t: string) => {
    const last = parts[parts.length - 1]
    if (!t) return
    if (last?.type === 'text') last.text += t
    else parts.push({ type: 'text', text: t })
  }
  const token = /<(a?):(\w+):(\d+)>|<@!?(\d+)>|<@&\d+>|<#\d+>|<t:(\d+)(?::\w)?>|\|\|[\s\S]+?\|\|/g
  let at = 0
  for (const m of content.matchAll(token)) {
    text(content.slice(at, m.index))
    at = m.index + m[0].length
    if (m[3]) {
      parts.push({
        type: 'emoji',
        name: m[2],
        url: `https://cdn.discordapp.com/emojis/${m[3]}.${m[1] ? 'gif' : 'webp'}?size=96`
      })
    } else if (m[4]) text(mentionName(m[4], mentions))
    else if (m[0].startsWith('<@&')) text('@role')
    else if (m[0].startsWith('<#')) text('#channel')
    else if (m[5]) text(new Date(Number(m[5]) * 1000).toLocaleString())
    else text('[spoiler]')
  }
  text(content.slice(at))
  return parts
}

export function noticeFromRpc(n: RpcNotification): Notice {
  const msg = n.message ?? {}
  const parts = parseContent(msg.content ?? '', msg.mentions ?? [])
  const images: Media[] = []
  const notes: string[] = []

  for (const a of msg.attachments ?? []) {
    const name = a.filename ?? 'file'
    const image =
      a.content_type?.startsWith('image/') && !name.startsWith('SPOILER_')
        ? media(a.proxy_url ?? a.url, a.width, a.height)
        : null
    if (image) images.push(image)
    else notes.push(name.startsWith('SPOILER_') ? '[spoiler attachment]' : `📎 ${name}`)
  }
  for (const e of msg.embeds ?? []) {
    const pic = e.image ?? e.thumbnail
    const image = pic && media(pic.proxy_url ?? pic.proxyURL ?? pic.url, pic.width, pic.height)
    if (image) images.push(image)
  }
  for (const s of msg.sticker_items ?? []) notes.push(`Sticker: ${s.name ?? 'unknown'}`)

  if (notes.length) parts.push({ type: 'text', text: (parts.length ? '\n' : '') + notes.join('\n') })
  // System messages (calls, joins) have no content, but Discord still supplies readable body text.
  if (!parts.length && !images.length && n.body) parts.push({ type: 'text', text: n.body })

  const time = Date.parse(msg.timestamp ?? '')
  return {
    id: msg.id ?? `rpc-${Date.now()}`,
    app: 'Discord',
    title: n.title || 'Discord',
    body: parts.map((p) => (p.type === 'text' ? p.text : `:${p.name}:`)).join(''),
    time: Number.isFinite(time) ? time : Date.now(),
    parts,
    images: images.slice(0, MAX_IMAGES),
    avatar: discordUrl(n.icon_url)?.href
  }
}

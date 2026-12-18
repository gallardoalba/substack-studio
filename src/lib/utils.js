import { marked } from 'marked'
import DOMPurify from 'dompurify'

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') {
    node.setAttribute('rel', 'noopener noreferrer')
  } else if (node.tagName === 'IMG') {
    node.setAttribute('referrerpolicy', 'no-referrer')
    node.setAttribute('loading', 'lazy')
    node.setAttribute('decoding', 'async')
  }
})

export function slugify(input) {
  return String(input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '')
}

export function uuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `id-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`
}

export function mediaUrl(relPath) {
  if (!relPath) return ''
  if (/^(https?:|data:|blob:|writefreely-local:)/i.test(relPath)) return relPath
  return `writefreely-local://media/${String(relPath)
    .split('/')
    .map(encodeURIComponent)
    .join('/')}`
}

function localImageUrl(rawSrc) {
  const src = rawSrc.trim()
  if (!src) return rawSrc
  if (/^(https?:|data:|blob:|writefreely-local:)/i.test(src)) return src
  if (src.startsWith('/')) return `writefreely-local://file/?path=${encodeURIComponent(src)}`
  return `writefreely-local://media/${src.split('/').map(encodeURIComponent).join('/')}`
}

export function localizeMarkdown(markdown) {
  const lines = String(markdown || '').split('\n')
  let fence = null
  const output = lines.map((line) => {
    const trimmed = line.trim()
    if (fence) {
      const closeRe = new RegExp(`^${fence.char}{${fence.length},}\\s*$`)
      if (closeRe.test(trimmed)) fence = null
      return line
    }
    const fenceStart = /^(`{3,}|~{3,})/.exec(trimmed)
    if (fenceStart) {
      fence = { char: fenceStart[1][0], length: fenceStart[1].length }
      return line
    }
    const withDefinitions = line.replace(
      /^(\s*\[[^\]\n]+\]:\s*)(\S+)(\s*)$/,
      (match, pre, rawUrl, post) => `${pre}${localImageUrl(rawUrl)}${post}`
    )
    return withDefinitions.replace(/(!\[[^\]]*\]\()([^)\n]+)(\))/g, (match, pre, rawSrc, post) => {
      const src = rawSrc.trim()
      if (!src) return match
      return `${pre}${localImageUrl(src)}${post}`
    })
  })
  return output.join('\n')
}

const ALLOWED_URI =
  /^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|writefreely-local):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i

export function renderMarkdown(markdown) {
  const source = localizeMarkdown(markdown || '')
  if (!source.trim()) return ''
  const html = marked.parse(source, { gfm: true, breaks: false })
  return DOMPurify.sanitize(html, {
    ALLOWED_URI_REGEXP: ALLOWED_URI,
    ADD_ATTR: ['target']
  })
}

export function countWords(markdown) {
  const text = String(markdown || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~|]/g, ' ')
  const matches = text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)
  return matches ? matches.length : 0
}

export function countChars(markdown) {
  return String(markdown || '').length
}

export function readingMinutes(words) {
  return Math.max(1, Math.round(words / 220))
}

export function formatRelative(iso) {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const now = new Date()
  const diffMs = now.getTime() - date.getTime()
  const minutes = Math.floor(diffMs / 60000)
  if (minutes < 1) return 'ahora mismo'
  if (minutes < 60) return `hace ${minutes} min`
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  const time = date.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })
  if (sameDay) return `hoy, ${time}`
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate()
  if (isYesterday) return `ayer, ${time}`
  const sameYear = date.getFullYear() === now.getFullYear()
  return date.toLocaleDateString('es-ES', {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' })
  })
}

export function formatTime(date) {
  if (!date) return ''
  const value = date instanceof Date ? date : new Date(date)
  if (Number.isNaN(value.getTime())) return ''
  return value.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })
}

export const STATUS_LABELS = {
  local: 'Solo local',
  draft: 'Borrador local',
  published: 'Publicado'
}

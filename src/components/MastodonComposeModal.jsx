import { useEffect, useMemo, useRef, useState } from 'react'
import Modal from './Modal'
import { api } from '../lib/api'
import { CheckIcon, ExternalIcon } from './Icons'
import { mediaUrl, uuid } from '../lib/utils'

function suggestTootText(article) {
  const title = String(article.title || '').trim()
  if (title) return title
  const line = String(article.markdown || '')
    .split('\n')
    .map((raw) =>
      raw
        .replace(/^#{1,6}\s+/, '')
        .replace(/[*_`>~[\]()]/g, '')
        .trim()
    )
    .find(Boolean)
  return (line || '').slice(0, 280)
}

function graphemeLength(value) {
  const source = String(value || '')
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    let count = 0
    for (const _ of segmenter.segment(source)) count += 1
    return count
  }
  return Array.from(source).length
}

function weightedLength(text, reservedPerUrl = 23) {
  const source = String(text || '')
  const reserved = Number(reservedPerUrl) || 23
  let count = graphemeLength(source)
  const urlRe = /https?:\/\/[^\s]+/g
  let match
  while ((match = urlRe.exec(source)) !== null) {
    const core = match[0].replace(/[.,!?;:…)\]}'"]+$/u, '')
    if (!core) continue
    count += reserved - graphemeLength(core)
  }
  const mentionRe = /(^|[^\p{L}\p{N}_])@([\p{L}\p{N}_]+)(?:@[A-Za-z0-9.-]+)/gu
  while ((match = mentionRe.exec(source)) !== null) {
    const full = match[0].slice(match[1].length)
    const username = `@${match[2]}`
    count += graphemeLength(username) - graphemeLength(full)
  }
  return count
}

export default function MastodonComposeModal({
  article,
  settings,
  onClose,
  onOpenSettings,
  onOpenExternal,
  onPosted
}) {
  const connected = Boolean(settings?.mastodonConnected)
  const [config, setConfig] = useState({
    maxCharacters: 500,
    reservedPerUrl: 23,
    maxMediaAttachments: 4
  })
  const [configLoading, setConfigLoading] = useState(connected)
  const [configError, setConfigError] = useState('')
  const [configErrorCode, setConfigErrorCode] = useState('')
  const [text, setText] = useState(() => suggestTootText(article))
  const [visibility, setVisibility] = useState('public')
  const [spoilerText, setSpoilerText] = useState('')
  const [includeLink, setIncludeLink] = useState(Boolean(article.publishedUrl))
  const [attachCover, setAttachCover] = useState(Boolean(article.coverPath))
  const [coverAlt, setCoverAlt] = useState(() => String(article.title || '').trim())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [errorCode, setErrorCode] = useState('')
  const [posted, setPosted] = useState(null)
  const idempotencyKeyRef = useRef(uuid())

  const hasLink = Boolean(article.publishedUrl)
  const hasCover = Boolean(article.coverPath)

  useEffect(() => {
    if (!connected) return undefined
    let cancelled = false
    api
      .mastodonConfig()
      .then((result) => {
        if (!cancelled) {
          setConfig(result)
          setConfigLoading(false)
          setConfigError('')
          setConfigErrorCode('')
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setConfigLoading(false)
          setConfigError(err.message || 'No se pudo consultar la configuración de tu servidor Mastodon.')
          setConfigErrorCode(err.code || '')
        }
      })
    return () => {
      cancelled = true
    }
  }, [connected])

  async function reloadConfig() {
    setConfigLoading(true)
    setConfigError('')
    setConfigErrorCode('')
    try {
      const result = await api.mastodonConfig()
      setConfig(result)
    } catch (err) {
      setConfigError(err.message || 'No se pudo consultar la configuración de tu servidor Mastodon.')
      setConfigErrorCode(err.code || '')
    } finally {
      setConfigLoading(false)
    }
  }

  const finalText = useMemo(() => {
    if (!includeLink || !hasLink) return text
    const link = article.publishedUrl
    const base = text.trimEnd()
    if (base.includes(link)) return base
    return base.trim() ? `${base.trim()}\n\n${link}` : link
  }, [text, includeLink, hasLink, article.publishedUrl])

  const length = weightedLength(`${spoilerText.trim()}${finalText}`, config.reservedPerUrl)
  const over = length > config.maxCharacters
  const coverIncluded = attachCover && hasCover
  const empty = !finalText.trim() && !coverIncluded

  useEffect(() => {
    idempotencyKeyRef.current = uuid()
  }, [finalText, visibility, spoilerText, attachCover, coverAlt])

  async function handlePublish() {
    if (busy || configLoading || configError) return
    setError('')
    setErrorCode('')
    if (empty) {
      setError('Escribe el texto del estado o adjunta una portada para publicar.')
      return
    }
    if (over) {
      setError(
        `El estado y su aviso de contenido ocupan ${length} caracteres y tu servidor permite ${config.maxCharacters}. Acórtalo antes de publicar.`
      )
      return
    }
    setBusy(true)
    try {
      const result = await api.mastodonPublish({
        articleId: article.id,
        text: finalText,
        visibility,
        spoilerText,
        coverPath: coverIncluded ? article.coverPath : null,
        coverAlt: coverIncluded ? coverAlt.trim() : '',
        idempotencyKey: idempotencyKeyRef.current
      })
      setPosted(result.status)
      onPosted(result)
    } catch (err) {
      setError(err.message || 'No se pudo publicar en Mastodon.')
      setErrorCode(err.code || '')
      if (err.code !== 'NETWORK' && err.code !== 'SERVER') {
        idempotencyKeyRef.current = uuid()
      }
    } finally {
      setBusy(false)
    }
  }

  if (!connected) {
    return (
      <Modal
        title="Publicar en Mastodon"
        subtitle="Conecta tu cuenta de Mastodon para publicar estados desde la app."
        onClose={onClose}
        width={520}
        footer={
          <>
            <button type="button" className="secondary-btn" onClick={onClose}>
              Cerrar
            </button>
            <button type="button" className="primary-btn" onClick={onOpenSettings}>
              Ir a Ajustes → Mastodon
            </button>
          </>
        }
      >
        <div className="publish-copy">
          <p>
            Solo necesitas la <strong>URL de tu servidor</strong> y un <strong>token de acceso</strong> con permiso
            para publicar. Puedes crearlo en Preferencias → Desarrollo de tu cuenta de Mastodon.
          </p>
          <p className="muted">
            La clave de cliente y el secreto no son necesarios para publicar desde la app. El token se guarda solo
            en este equipo.
          </p>
        </div>
      </Modal>
    )
  }

  if (posted) {
    return (
      <Modal
        title="Publicado en Mastodon"
        subtitle="Tu estado ya está visible en tu perfil."
        onClose={onClose}
        width={480}
        footer={
          <button type="button" className="primary-btn" onClick={onClose}>
            Cerrar
          </button>
        }
      >
        <div className="mastodon-success">
          <div className="connected-icon">
            <CheckIcon width={22} height={22} />
          </div>
          <h3>Estado publicado</h3>
          <p className="muted">
            {settings.mastodonAcct ? `Visible en @${settings.mastodonAcct}.` : 'Visible en tu perfil de Mastodon.'}
          </p>
          {posted.url ? (
            <button
              type="button"
              className="secondary-btn"
              onClick={() => onOpenExternal(posted.url)}
            >
              Abrir en Mastodon <ExternalIcon width={15} height={15} />
            </button>
          ) : null}
        </div>
      </Modal>
    )
  }

  const host = (() => {
    try {
      return new URL(settings.mastodonInstanceUrl).hostname
    } catch {
      return settings.mastodonInstanceUrl
    }
  })()

  return (
    <Modal
      title="Publicar en Mastodon"
      subtitle={`Como @${settings.mastodonAcct || 'tu cuenta'}@${host}`}
      onClose={busy ? () => {} : onClose}
      width={620}
      footer={
        <>
          <button type="button" className="secondary-btn" onClick={onClose} disabled={busy}>
            Cancelar
          </button>
          <button
            type="button"
            className="primary-btn"
            onClick={handlePublish}
            disabled={busy || configLoading || Boolean(configError) || over || empty}
          >
            {busy ? 'Publicando…' : configLoading ? 'Cargando…' : 'Publicar en Mastodon'}
          </button>
        </>
      }
    >
      <div className="translate-form">
        {configError ? (
          <div className="form-error deepl-error">
            <span>
              {configError}{' '}
              {configErrorCode === 'AUTH' ? (
                <button type="button" className="link-btn retry-link" onClick={onOpenSettings}>
                  Revisar Ajustes
                </button>
              ) : (
                <button
                  type="button"
                  className="link-btn retry-link"
                  onClick={reloadConfig}
                  disabled={configLoading}
                >
                  Reintentar
                </button>
              )}
            </span>
          </div>
        ) : null}

        <div className="form-field">
          <label htmlFor="mastodon-text">Texto del estado</label>
          <textarea
            id="mastodon-text"
            className="mastodon-text-area"
            rows={5}
            value={text}
            onChange={(event) => {
              setText(event.target.value)
              setError('')
            }}
            disabled={busy}
            placeholder="¿Qué quieres compartir?"
          />
        </div>

        <div className="mastodon-counter-row">
          <span className={`mastodon-counter ${over ? 'over' : ''}`}>
            {length} / {config.maxCharacters}
          </span>
          <span className="muted">
            Incluye el CW; los enlaces cuentan como {config.reservedPerUrl} caracteres
            {over ? ` · te pasas por ${length - config.maxCharacters}` : ''}
            {empty && !over ? ' · escribe algo o adjunta una portada' : ''}
          </span>
        </div>

        {includeLink && hasLink ? (
          <p className="mastodon-link-note">
            Se añadirá al final: <code>{article.publishedUrl}</code>
          </p>
        ) : null}

        <div className="translate-languages">
          <div className="form-field">
            <label htmlFor="mastodon-visibility">Visibilidad</label>
            <select
              id="mastodon-visibility"
              value={visibility}
              onChange={(event) => setVisibility(event.target.value)}
              disabled={busy}
            >
              <option value="public">Público</option>
              <option value="unlisted">No listado</option>
              <option value="private">Solo seguidores</option>
              <option value="direct">Solo mencionados</option>
            </select>
            {visibility === 'direct' ? (
              <span className="field-hint">Incluye al menos una mención @usuario en el texto.</span>
            ) : null}
          </div>
          <div className="form-field">
            <label htmlFor="mastodon-cw">Aviso de contenido (CW, opcional)</label>
            <input
              id="mastodon-cw"
              type="text"
              value={spoilerText}
              onChange={(event) => setSpoilerText(event.target.value)}
              disabled={busy}
              placeholder="Ej.: spoilers, política…"
              maxLength={1000}
            />
          </div>
        </div>

        {hasLink ? (
          <label className={`checkbox-card ${includeLink ? 'checked' : ''}`}>
            <input
              type="checkbox"
              checked={includeLink}
              onChange={(event) => setIncludeLink(event.target.checked)}
              disabled={busy}
            />
            <span>
              <strong>Incluir enlace al artículo publicado</strong>
              <small>{article.publishedUrl}</small>
            </span>
          </label>
        ) : (
          <p className="mastodon-hint">
            Publica primero el artículo en Substack para poder incluir su enlace automáticamente, o pégalo tú en el
            texto.
          </p>
        )}

        {hasCover ? (
          <div className="mastodon-cover-row">
            <img src={mediaUrl(article.coverPath)} alt="Portada del artículo" />
            <div className="mastodon-cover-fields">
              <label className={`checkbox-card ${attachCover ? 'checked' : ''}`}>
                <input
                  type="checkbox"
                  checked={attachCover}
                  onChange={(event) => setAttachCover(event.target.checked)}
                  disabled={busy}
                />
                <span>
                  <strong>Adjuntar la portada del artículo</strong>
                  <small>Se subirá una imagen a Mastodon con el texto alternativo de abajo.</small>
                </span>
              </label>
              {attachCover ? (
                <div className="form-field">
                  <label htmlFor="mastodon-cover-alt">Texto alternativo de la portada</label>
                  <input
                    id="mastodon-cover-alt"
                    type="text"
                    value={coverAlt}
                    onChange={(event) => setCoverAlt(event.target.value)}
                    disabled={busy}
                    placeholder="Describe brevemente la imagen"
                  />
                </div>
              ) : null}
            </div>
          </div>
        ) : (
          <p className="mastodon-hint">
            Este artículo no tiene portada. Puedes añadirla en el editor si quieres adjuntar una imagen.
          </p>
        )}

        {error ? (
          <div className="form-error deepl-error">
            <span>
              {error}{' '}
              {errorCode === 'AUTH' ? (
                <button type="button" className="link-btn retry-link" onClick={onOpenSettings}>
                  Revisar Ajustes
                </button>
              ) : null}
            </span>
          </div>
        ) : null}

        <p className="security-note">
          Se publicará ahora mismo como estado en Mastodon. Si la conexión falla después de enviarlo, comprueba tu
          perfil antes de reintentar para no duplicarlo.
        </p>
      </div>
    </Modal>
  )
}

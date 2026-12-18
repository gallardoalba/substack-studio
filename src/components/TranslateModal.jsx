import { useEffect, useRef, useState } from 'react'
import Modal from './Modal'
import { api } from '../lib/api'
import {
  baseLanguage,
  languageLabel,
  SOURCE_LANGUAGES,
  TARGET_LANGUAGES
} from '../lib/languages'
import { renderMarkdown, uuid } from '../lib/utils'

function normalizeLanguages(source, target) {
  return {
    source:
      Array.isArray(source) && source.length
        ? source.map((item) => ({
            code: item.code || item.language || '',
            label: item.label || item.name || item.code || item.language || ''
          }))
        : SOURCE_LANGUAGES,
    target:
      Array.isArray(target) && target.length
        ? target.map((item) => ({
            code: item.code || item.language || '',
            label: item.label || item.name || item.code || item.language || '',
            supportsFormality: Boolean(item.supportsFormality ?? item.supports_formality)
          }))
        : TARGET_LANGUAGES
  }
}

export default function TranslateModal({
  article,
  settings,
  onClose,
  onApply,
  onOpenSettings
}) {
  const [targetLang, setTargetLang] = useState(() => {
    try {
      return localStorage.getItem('ss:translateTarget') || 'EN-US'
    } catch {
      return 'EN-US'
    }
  })
  const [sourceLang, setSourceLang] = useState('')
  const [mode, setMode] = useState('copy')
  const [translateMeta, setTranslateMeta] = useState(true)
  const [formality, setFormality] = useState('')
  const [context, setContext] = useState('')
  const [languages, setLanguages] = useState(() => normalizeLanguages(null, null))
  const [usage, setUsage] = useState(null)
  const [usageError, setUsageError] = useState('')
  const [busy, setBusy] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [applying, setApplying] = useState(false)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(null)
  const jobIdRef = useRef(null)

  const connected = Boolean(settings?.deeplConnected)

  useEffect(() => {
    if (!connected) return undefined
    let cancelled = false
    api
      .deeplUsage()
      .then((result) => {
        if (!cancelled) {
          setUsage(result.usage)
          setUsageError('')
        }
      })
      .catch((err) => {
        if (!cancelled) setUsageError(err.message || 'No se pudo consultar el saldo de DeepL.')
      })
    api
      .deeplLanguages()
      .then((result) => {
        if (!cancelled && result) {
          setLanguages(normalizeLanguages(result.source, result.target))
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [connected])

  useEffect(() => {
    if (!connected) return
    if (!languages.target.some((language) => language.code === targetLang)) {
      const preferred =
        languages.target.find((language) => language.code === 'EN-US') || languages.target[0]
      if (preferred) setTargetLang(preferred.code)
    }
  }, [connected, languages, targetLang])

  const sourceOptions = languages.source.some((language) => language.code === '')
    ? languages.source
    : [{ code: '', label: 'Detectar automáticamente' }, ...languages.source]
  const targetOptions = languages.target.length ? languages.target : TARGET_LANGUAGES
  const selectedTarget =
    targetOptions.find((language) => language.code === targetLang) || targetOptions[0]
  const effectiveTarget = selectedTarget?.code || targetLang
  const targetLabel = selectedTarget?.label || languageLabel(targetLang)
  const supportsFormality = Boolean(selectedTarget?.supportsFormality)
  const effectiveFormality = supportsFormality ? formality : ''

  async function refreshUsage() {
    setUsageError('')
    setUsage(null)
    try {
      const result = await api.deeplUsage()
      setUsage(result.usage)
    } catch (err) {
      setUsageError(err.message || 'No se pudo consultar el saldo de DeepL.')
    }
  }

  function rememberTarget(value) {
    setTargetLang(value)
    setError('')
    try {
      localStorage.setItem('ss:translateTarget', value)
    } catch {
      // Local storage is optional.
    }
  }

  async function handleTranslate() {
    if (busy || applying) return
    setError('')
    const markdown = String(article.markdown || '')
    const title = String(article.title || '')
    const subtitle = String(article.subtitle || '')
    const hasContent =
      markdown.trim().length > 0 ||
      (translateMeta && (title.trim().length > 0 || subtitle.trim().length > 0))
    if (!hasContent) {
      setError('Este artículo no tiene texto para traducir.')
      return
    }
    if (sourceLang && baseLanguage(sourceLang) === baseLanguage(effectiveTarget)) {
      setError('El idioma original y el idioma de destino son el mismo. Elige otro idioma.')
      return
    }
    const jobId = uuid()
    jobIdRef.current = jobId
    setBusy(true)
    setCancelling(false)
    try {
      const result = await api.translateArticle({
        article: { title, subtitle, markdown },
        targetLang: effectiveTarget,
        sourceLang: sourceLang || null,
        translateMeta,
        formality: effectiveFormality || null,
        context: context.trim() || null,
        jobId
      })
      jobIdRef.current = null
      setPending({
        result,
        meta: {
          mode,
          targetLang: effectiveTarget,
          targetLabel,
          translateMeta,
          detectedSourceLanguage: result.detectedSourceLanguage || null
        }
      })
      setBusy(false)
      api
        .deeplUsage()
        .then((response) => {
          setUsage(response.usage)
          setUsageError('')
        })
        .catch((err) => setUsageError(err.message || 'No se pudo consultar el saldo de DeepL.'))
    } catch (err) {
      jobIdRef.current = null
      setBusy(false)
      setCancelling(false)
      if (err.code === 'ABORTED') setError('Traducción cancelada.')
      else setError(err.message || 'No se pudo traducir el artículo con DeepL.')
    }
  }

  async function handleCancelTranslation() {
    if (!busy) return
    setCancelling(true)
    const jobId = jobIdRef.current
    if (jobId) {
      api.cancelTranslation(jobId).catch(() => {})
    }
  }

  async function handleApply() {
    if (!pending || applying) return
    setApplying(true)
    setError('')
    try {
      await onApply(pending.result, pending.meta)
      onClose()
    } catch (err) {
      setApplying(false)
      setError(err.message || 'No se pudo aplicar la traducción.')
    }
  }

  function handleBack() {
    if (busy || applying) return
    setPending(null)
    setError('')
  }

  if (!connected) {
    return (
      <Modal
        title="Traducir con DeepL"
        subtitle="Conecta tu clave de API de DeepL para traducir artículos completos."
        onClose={onClose}
        width={520}
        footer={
          <>
            <button type="button" className="secondary-btn" onClick={onClose}>
              Cerrar
            </button>
            <button type="button" className="primary-btn" onClick={onOpenSettings}>
              Ir a Ajustes → DeepL
            </button>
          </>
        }
      >
        <div className="publish-copy">
          <p>
            DeepL necesita una <strong>API key</strong> (no el email y contraseña de tu cuenta). Las claves del plan
            Free terminan en <code>:fx</code> y la app detecta automáticamente si es Free o Pro.
          </p>
          <p className="muted">
            Puedes obtenerla en la página de la API de DeepL, en tu cuenta → API Keys, y pegarla en Ajustes. La
            clave se guarda solo en este equipo.
          </p>
        </div>
      </Modal>
    )
  }

  const detectedCode = pending?.meta?.detectedSourceLanguage || null
  const detectedLabel = detectedCode
    ? sourceOptions.find((language) => language.code === detectedCode)?.label || detectedCode
    : ''

  const usageText = usage
    ? usage.characterLimit > 0
      ? `${Math.max(0, usage.characterLimit - usage.characterCount).toLocaleString('es-ES')} de ${usage.characterLimit.toLocaleString('es-ES')} caracteres disponibles`
      : `${usage.characterCount.toLocaleString('es-ES')} caracteres usados`
    : 'Consultando saldo de DeepL…'

  return (
    <Modal
      title={pending ? 'Revisa la traducción' : 'Traducir con DeepL'}
      subtitle={
        pending
          ? 'Comprueba el resultado antes de aplicarlo. Puedes volver y cambiar las opciones.'
          : 'El código, las URLs y los destinos de los enlaces se conservan sin cambios.'
      }
      onClose={busy || applying ? () => {} : onClose}
      width={640}
      footer={
        pending ? (
          <>
            <button type="button" className="secondary-btn" onClick={handleBack} disabled={applying}>
              Volver
            </button>
            <button type="button" className="primary-btn" onClick={handleApply} disabled={applying}>
              {applying
                ? 'Aplicando…'
                : pending.meta.mode === 'copy'
                  ? 'Crear artículo nuevo'
                  : 'Reemplazar artículo'}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="secondary-btn"
              onClick={busy ? handleCancelTranslation : onClose}
              disabled={cancelling}
            >
              {busy ? (cancelling ? 'Cancelando…' : 'Cancelar traducción') : 'Cancelar'}
            </button>
            <button
              type="button"
              className="primary-btn"
              onClick={handleTranslate}
              disabled={busy}
            >
              {busy ? 'Traduciendo…' : `Traducir a ${targetLabel}`}
            </button>
          </>
        )
      }
    >
      {pending ? (
        <div className="translate-form">
          <div className="translate-preview-head">
            <span className={`status-badge ${pending.meta.mode === 'copy' ? 'draft' : 'local'}`}>
              {pending.meta.mode === 'copy' ? 'Nuevo artículo' : 'Reemplaza el artículo actual'}
            </span>
            <span className="muted">
              Destino: {pending.meta.targetLabel}
              {detectedLabel ? ` · Origen detectado: ${detectedLabel}` : ''}
            </span>
          </div>
          <div className="translate-preview">
            <h2>{pending.result.title?.trim() || 'Sin título'}</h2>
            {pending.result.subtitle?.trim() ? (
              <p className="translate-preview-subtitle">{pending.result.subtitle}</p>
            ) : null}
            {pending.result.markdown?.trim() ? (
              <div
                className="prose"
                dangerouslySetInnerHTML={{ __html: renderMarkdown(pending.result.markdown) }}
              />
            ) : (
              <p className="muted">El cuerpo traducido está vacío.</p>
            )}
          </div>
          {pending.meta.mode === 'replace' ? (
            <p className="inline-note warning">
              Al aplicar se sustituirá el contenido actual de «{String(article.title || '').trim() || 'Sin título'}».
              Antes se guardará una copia de seguridad local del artículo original.
            </p>
          ) : null}
          {error ? <div className="form-error">{error}</div> : null}
        </div>
      ) : (
        <div className="translate-form">
          <div className="translate-languages">
            <div className="form-field">
              <label htmlFor="translate-source">Idioma original</label>
              <select
                id="translate-source"
                value={sourceLang}
                onChange={(event) => {
                  setSourceLang(event.target.value)
                  setError('')
                }}
                disabled={busy}
              >
                {sourceOptions.map((language) => (
                  <option key={language.code || 'auto'} value={language.code}>
                    {language.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="translate-target">Traducir a</label>
              <select
                id="translate-target"
                value={effectiveTarget}
                onChange={(event) => rememberTarget(event.target.value)}
                disabled={busy}
              >
                {targetOptions.map((language) => (
                  <option key={language.code} value={language.code}>
                    {language.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="translate-options-row">
            <div className="form-field">
              <label htmlFor="translate-formality">Tono</label>
              <select
                id="translate-formality"
                value={effectiveFormality}
                onChange={(event) => setFormality(event.target.value)}
                disabled={busy || !supportsFormality}
              >
                <option value="">Automático</option>
                <option value="prefer_more">Más formal</option>
                <option value="prefer_less">Más informal</option>
              </select>
              <span className="field-hint">
                {supportsFormality
                  ? 'DeepL aplicará el tono si el idioma de destino lo permite.'
                  : 'El idioma de destino seleccionado no admite ajuste de tono.'}
              </span>
            </div>
            <div className="form-field">
              <label htmlFor="translate-context">Contexto para DeepL (opcional)</label>
              <textarea
                id="translate-context"
                rows={2}
                value={context}
                onChange={(event) => setContext(event.target.value)}
                maxLength={2000}
                disabled={busy}
                placeholder="Ej.: artículo de opinión para una newsletter de tecnología…"
              />
              <span className="field-hint">Ayuda a desambiguar el significado; no se traduce ni se publica.</span>
            </div>
          </div>

          <div className="deepl-usage-line">
            {usageError ? (
              <>
                Saldo DeepL no disponible.{' '}
                <button type="button" className="link-btn" onClick={refreshUsage}>
                  Reintentar
                </button>
              </>
            ) : (
              <>Saldo DeepL: {usageText}</>
            )}
          </div>

          <label className={`checkbox-card ${translateMeta ? 'checked' : ''}`}>
            <input
              type="checkbox"
              checked={translateMeta}
              onChange={(event) => setTranslateMeta(event.target.checked)}
              disabled={busy}
            />
            <span>
              <strong>Traducir también el título y el subtítulo</strong>
              <small>Si lo desactivas, solo se traduce el cuerpo del artículo.</small>
            </span>
          </label>

          <div className="mode-cards" role="radiogroup" aria-label="Resultado de la traducción">
            <label className={`mode-card ${mode === 'copy' ? 'selected' : ''}`}>
              <input
                type="radio"
                name="translate-mode"
                value="copy"
                checked={mode === 'copy'}
                onChange={() => setMode('copy')}
                disabled={busy}
              />
              <span>
                <strong>Crear un artículo nuevo</strong>
                <small>Se crea una copia traducida en local sin enlace a WriteFreely. El artículo original no cambia.</small>
              </span>
            </label>
            <label className={`mode-card ${mode === 'replace' ? 'selected' : ''}`}>
              <input
                type="radio"
                name="translate-mode"
                value="replace"
                checked={mode === 'replace'}
                onChange={() => setMode('replace')}
                disabled={busy}
              />
              <span>
                <strong>Reemplazar este artículo</strong>
                <small>Se sustituyen el texto (y título/subtítulo si está marcado) en este mismo artículo.</small>
              </span>
            </label>
          </div>

          {mode === 'replace' ? (
            <p className="inline-note warning">
              Se reemplazará el contenido actual de «{String(article.title || '').trim() || 'Sin título'}». Verás una
              vista previa antes de aplicar y se guardará una copia de seguridad local del original.
            </p>
          ) : null}

          {error ? <div className="form-error">{error}</div> : null}

          <p className="security-note">
            Artículo actual: <strong>{String(article.title || '').trim() || 'Sin título'}</strong>. Se traducirán
            párrafos, encabezados, citas, listas, tablas, leyendas y texto con formato. El código, las URLs y los
            destinos de los enlaces permanecen intactos.
          </p>
        </div>
      )}
    </Modal>
  )
}

import { useDeferredValue, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  CheckIcon,
  CloudIcon,
  ExternalIcon,
  ImageIcon,
  LinkIcon
} from './Icons'
import { api } from '../lib/api'
import {
  countChars,
  countWords,
  formatRelative,
  formatTime,
  mediaUrl,
  readingMinutes,
  renderMarkdown,
  slugify,
  STATUS_LABELS
} from '../lib/utils'

function ToolButton({ label, title, onClick, className = '' }) {
  return (
    <button
      type="button"
      className={`tool-btn ${className}`}
      title={title}
      aria-label={title}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
    >
      {label}
    </button>
  )
}

export default function Editor({
  article,
  settings,
  connected,
  saveState,
  lastSavedAt,
  viewMode,
  onViewModeChange,
  onChange,
  onTitleChange,
  onSlugChange,
  onNotify,
  onOpenExternal,
  onFlush,
  onRefresh,
  refreshing,
  hasLocalChanges,
  onOpenTranslate,
  onOpenMastodon,
  onRestoreBackup,
  busy
}) {
  const textareaRef = useRef(null)
  const pendingSelection = useRef(null)
  const escapeTabRef = useRef(false)
  const [coverBusy, setCoverBusy] = useState(false)
  const deferredMarkdown = useDeferredValue(article.markdown)

  const html = useMemo(() => {
    try {
      return renderMarkdown(deferredMarkdown)
    } catch {
      return ''
    }
  }, [deferredMarkdown])

  const words = useMemo(() => countWords(article.markdown), [article.markdown])
  const chars = useMemo(() => countChars(article.markdown), [article.markdown])
  const minutes = readingMinutes(words)

  useLayoutEffect(() => {
    if (pendingSelection.current && textareaRef.current) {
      const { start, end } = pendingSelection.current
      pendingSelection.current = null
      const textarea = textareaRef.current
      textarea.focus()
      textarea.setSelectionRange(start, end)
    }
  }, [article.markdown])

  function setPending(start, end = start) {
    pendingSelection.current = { start, end }
  }

  function replaceRange(start, end, replacement, nextStart, nextEnd = nextStart) {
    const textarea = textareaRef.current
    if (!textarea) return
    const value = textarea.value
    const next = value.slice(0, start) + replacement + value.slice(end)
    setPending(nextStart, nextEnd)
    onChange({ markdown: next })
  }

  function wrapSelection(prefix, suffix, placeholder) {
    const textarea = textareaRef.current
    if (!textarea) return
    const start = textarea.selectionStart
    const end = textarea.selectionEnd
    const selected = textarea.value.slice(start, end)
    const inner = selected || placeholder
    replaceRange(start, end, prefix + inner + suffix, start + prefix.length, start + prefix.length + inner.length)
  }

  function transformLines(mutator) {
    const textarea = textareaRef.current
    if (!textarea) return
    const value = textarea.value
    const start = textarea.selectionStart
    const end = textarea.selectionEnd
    const lineStart = value.lastIndexOf('\n', start - 1) + 1
    let lineEnd = value.indexOf('\n', end)
    if (lineEnd === -1) lineEnd = value.length
    const lines = value.slice(lineStart, lineEnd).split('\n')
    const changed = lines.map(mutator).join('\n')
    const next = value.slice(0, lineStart) + changed + value.slice(lineEnd)
    setPending(lineStart, lineStart + changed.length)
    onChange({ markdown: next })
  }

  function insertText(text) {
    const textarea = textareaRef.current
    if (!textarea) return
    const start = textarea.selectionStart
    const end = textarea.selectionEnd
    replaceRange(start, end, text, start + text.length)
  }

  function insertBlock(text) {
    const textarea = textareaRef.current
    if (!textarea) return
    const value = textarea.value
    const start = textarea.selectionStart
    const end = textarea.selectionEnd
    const before = value.slice(0, start)
    const after = value.slice(end)
    let prefix = ''
    if (before.length) {
      prefix = before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n'
    }
    let suffix = ''
    if (after.length) {
      suffix = after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n'
    } else {
      suffix = '\n'
    }
    const next = before + prefix + text + suffix + after
    const cursor = before.length + prefix.length + text.length
    setPending(cursor, cursor)
    onChange({ markdown: next })
  }

  function addLink() {
    const textarea = textareaRef.current
    if (!textarea) return
    const value = textarea.value
    const start = textarea.selectionStart
    const end = textarea.selectionEnd
    const selected = value.slice(start, end)
    const label = selected || 'texto del enlace'
    const url = 'https://'
    const replacement = `[${label}](${url})`
    const next = value.slice(0, start) + replacement + value.slice(end)
    if (selected) {
      const urlStart = start + label.length + 3
      setPending(urlStart, urlStart + url.length)
    } else {
      setPending(start + 1, start + 1 + label.length)
    }
    onChange({ markdown: next })
  }

  function insertCodeBlock() {
    const textarea = textareaRef.current
    if (!textarea) return
    const value = textarea.value
    const start = textarea.selectionStart
    const end = textarea.selectionEnd
    const selected = value.slice(start, end)
    const replacement = `\`\`\`\n${selected}\n\`\`\``
    const innerStart = start + 4
    replaceRange(start, end, replacement, innerStart, innerStart + selected.length)
  }

  function toggleHeading() {
    transformLines((line) =>
      line.startsWith('## ') ? line.slice(3) : `## ${line.replace(/^#{1,6}\s+/, '')}`
    )
  }

  function toggleHeading3() {
    transformLines((line) =>
      line.startsWith('### ') ? line.slice(4) : `### ${line.replace(/^#{1,6}\s+/, '')}`
    )
  }

  function toggleQuote() {
    transformLines((line) => (line.startsWith('> ') ? line.slice(2) : `> ${line.replace(/^>\s?/, '')}`))
  }

  function toggleBulletList() {
    transformLines((line) => {
      if (/^[-*+]\s+/.test(line)) return line.replace(/^[-*+]\s+/, '')
      return `- ${line.replace(/^\d+\.\s+/, '')}`
    })
  }

  function toggleOrderedList() {
    const textarea = textareaRef.current
    if (!textarea) return
    const value = textarea.value
    const start = textarea.selectionStart
    const end = textarea.selectionEnd
    const lineStart = value.lastIndexOf('\n', start - 1) + 1
    let lineEnd = value.indexOf('\n', end)
    if (lineEnd === -1) lineEnd = value.length
    const lines = value.slice(lineStart, lineEnd).split('\n')
    const allOrdered = lines.every((line) => /^\d+\.\s+/.test(line))
    const changed = lines
      .map((line, index) => {
        if (allOrdered) return line.replace(/^\d+\.\s+/, '')
        return `${index + 1}. ${line.replace(/^(\d+\.\s+|[-*+]\s+)/, '')}`
      })
      .join('\n')
    const next = value.slice(0, lineStart) + changed + value.slice(lineEnd)
    setPending(lineStart, lineStart + changed.length)
    onChange({ markdown: next })
  }

  function dedentLines() {
    transformLines((line) => line.replace(/^ {1,2}/, ''))
  }

  async function insertImageFiles(files) {
    const images = Array.from(files).filter(
      (file) => file.type?.startsWith('image/') || /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i.test(file.name || '')
    )
    if (!images.length) return
    const imported = []
    for (const file of images) {
      const buffer = await file.arrayBuffer()
      const stored = await api.importImageBuffer({
        name: file.name || 'imagen.png',
        mime: file.type,
        data: new Uint8Array(buffer)
      })
      imported.push(stored)
    }
    const markdown = imported.map((item) => `![](${item.relPath})`).join('\n\n')
    insertBlock(markdown)
  }

  async function handlePickInlineImages() {
    try {
      const files = await api.pickImages({ multiple: true })
      if (!files.length) return
      const markdown = files.map((item) => `![](${item.relPath})`).join('\n\n')
      insertBlock(markdown)
    } catch (error) {
      onNotify('error', error.message || 'No se pudo importar la imagen.')
    }
  }

  async function handlePickCover() {
    setCoverBusy(true)
    try {
      const files = await api.pickImages({ multiple: false })
      if (files[0]) onChange({ coverPath: files[0].relPath, coverUrl: '' })
    } catch (error) {
      onNotify('error', error.message || 'No se pudo importar la portada.')
    } finally {
      setCoverBusy(false)
    }
  }

  function handlePaste(event) {
    const clipboard = event.clipboardData
    if (!clipboard) return
    let images = clipboard.files ? Array.from(clipboard.files).filter((file) => file.type?.startsWith('image/')) : []
    if (!images.length && clipboard.items) {
      images = []
      for (const item of Array.from(clipboard.items)) {
        if (item.kind === 'file' && item.type?.startsWith('image/')) {
          const file = item.getAsFile()
          if (file) images.push(file)
        }
      }
    }
    if (!images.length) return
    event.preventDefault()
    insertImageFiles(images).catch((error) =>
      onNotify('error', error.message || 'No se pudo pegar la imagen.')
    )
  }

  function handleDrop(event) {
    const files = event.dataTransfer?.files
    if (!files || !files.length) return
    event.preventDefault()
    const images = Array.from(files).filter((file) => file.type?.startsWith('image/'))
    if (!images.length) return
    insertImageFiles(images).catch((error) =>
      onNotify('error', error.message || 'No se pudo soltar la imagen.')
    )
  }

  function handleKeyDown(event) {
    if (event.key === 'Escape') {
      escapeTabRef.current = true
      return
    }
    const mod = event.ctrlKey || event.metaKey
    if (mod && !event.altKey) {
      const key = event.key.toLowerCase()
      if (key === 'b') {
        event.preventDefault()
        wrapSelection('**', '**', 'texto en negrita')
        return
      }
      if (key === 'i') {
        event.preventDefault()
        wrapSelection('*', '*', 'texto en cursiva')
        return
      }
      if (key === 'k') {
        event.preventDefault()
        addLink()
        return
      }
      if (key === 's') {
        event.preventDefault()
        if (onFlush) {
          onFlush().then((ok) => {
            if (ok) onNotify('success', 'Guardado localmente.', 2000)
          })
        }
        return
      }
    }
    if (event.key === 'Tab') {
      if (escapeTabRef.current) {
        escapeTabRef.current = false
        return
      }
      event.preventDefault()
      if (event.shiftKey) dedentLines()
      else insertText('  ')
    }
  }

  const status = article.status || 'local'
  const isPublished = status === 'published'
  const statusLabel = STATUS_LABELS[status] || STATUS_LABELS.local

  return (
    <div className="editor-column">
      <div className="doc-header">
        <div className="doc-header-main">
          <input
            className="title-input"
            value={article.title}
            onChange={(event) => onTitleChange(event.target.value)}
            placeholder="Título del artículo"
            aria-label="Título del artículo"
            spellCheck
          />
          <input
            className="subtitle-input"
            value={article.subtitle}
            onChange={(event) => onChange({ subtitle: event.target.value })}
            placeholder="Subtítulo o entradilla (opcional)"
            aria-label="Subtítulo"
            spellCheck
          />

          <details className="publish-options">
            <summary>Opciones de publicación</summary>
            <div className="publish-options-body">
              <div className="option-row">
                <label htmlFor="slug-input">Slug (URL)</label>
                <div className="slug-field">
                  <span className="slug-prefix">
                    {settings?.publicationUrl ? `${settings.publicationUrl.replace(/^https?:\/\//, '')}/p/` : '/p/'}
                  </span>
                  <input
                    id="slug-input"
                    value={article.slug}
                    onChange={(event) => onSlugChange(event.target.value)}
                    placeholder={slugify(article.title) || 'mi-articulo'}
                    spellCheck={false}
                  />
                </div>
              </div>
              <div className="option-row option-inline">
                <span className={`status-badge ${status}`}>{statusLabel}</span>
                {article.substackId ? <span className="muted">ID en Substack: {article.substackId}</span> : null}
                {article.lastSyncedAt ? (
                  <span className="muted">Sincronizado {formatRelative(article.lastSyncedAt)}</span>
                ) : null}
              </div>
              {article.slugConflict ? (
                <p className="inline-note warning">
                  El último slug no se pudo aplicar porque ya está en uso en otra entrada. Escribe otro slug y
                  vuelve a guardar.
                </p>
              ) : null}
              {hasLocalChanges ? (
                <p className="inline-note">
                  Hay cambios locales que aún no se han enviado a Substack. Usa «Guardar borrador» o «Publicar».
                </p>
              ) : null}
              {isPublished && article.hasUnpublishedChanges ? (
                <p className="inline-note">
                  Hay cambios guardados como borrador en Substack que todavía no son visibles en la web.
                </p>
              ) : null}
              {!connected ? (
                <p className="inline-note">Conecta tu publicación en Ajustes para guardar borradores y publicar.</p>
              ) : null}
              <div className="option-links">
                {article.editUrl ? (
                  <button type="button" className="link-btn" onClick={() => onOpenExternal(article.editUrl)}>
                    Abrir en Substack <ExternalIcon width={13} height={13} />
                  </button>
                ) : null}
                {article.publishedUrl ? (
                  <button type="button" className="link-btn" onClick={() => onOpenExternal(article.publishedUrl)}>
                    Ver publicado <ExternalIcon width={13} height={13} />
                  </button>
                ) : null}
                {article.substackId ? (
                  <button
                    type="button"
                    className="link-btn"
                    onClick={onRefresh}
                    disabled={refreshing || busy}
                  >
                    <CloudIcon width={13} height={13} />
                    {refreshing ? 'Comprobando…' : 'Comprobar estado en Substack'}
                  </button>
                ) : null}
                {article.mastodonUrl ? (
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => onOpenExternal(article.mastodonUrl)}
                  >
                    Ver en Mastodon <ExternalIcon width={13} height={13} />
                  </button>
                ) : null}
                <button type="button" className="link-btn" onClick={onRestoreBackup}>
                  Restaurar última copia
                </button>
              </div>
            </div>
          </details>
        </div>

        <div className={`cover-box ${article.coverPath ? 'has-cover' : ''}`}>
          {article.coverPath ? (
            <>
              <img src={mediaUrl(article.coverPath)} alt="Portada del artículo" />
              <div className="cover-actions">
                <button type="button" className="mini-btn" onClick={handlePickCover} disabled={coverBusy}>
                  {coverBusy ? 'Importando…' : 'Cambiar'}
                </button>
                <button
                  type="button"
                  className="mini-btn danger"
                  onClick={() => onChange({ coverPath: '', coverUrl: '' })}
                >
                  Quitar
                </button>
              </div>
            </>
          ) : (
            <button type="button" className="cover-empty" onClick={handlePickCover} disabled={coverBusy}>
              <ImageIcon width={18} height={18} />
              <span>{coverBusy ? 'Importando…' : 'Añadir portada'}</span>
            </button>
          )}
        </div>
      </div>

      <div className="editor-toolbar">
        <div className="toolbar-group">
          <ToolButton label="B" title="Negrita (Ctrl+B)" className="bold" onClick={() => wrapSelection('**', '**', 'texto en negrita')} />
          <ToolButton label="I" title="Cursiva (Ctrl+I)" className="italic" onClick={() => wrapSelection('*', '*', 'texto en cursiva')} />
          <ToolButton label="Tachado" title="Texto tachado" onClick={() => wrapSelection('~~', '~~', 'texto tachado')} />
        </div>
        <div className="toolbar-sep" />
        <div className="toolbar-group">
          <ToolButton label="H2" title="Encabezado grande" onClick={toggleHeading} />
          <ToolButton label="H3" title="Encabezado pequeño" onClick={toggleHeading3} />
        </div>
        <div className="toolbar-sep" />
        <div className="toolbar-group">
          <ToolButton
            label={<LinkIcon width={15} height={15} />}
            title="Insertar enlace (Ctrl+K)"
            onClick={addLink}
          />
          <ToolButton label="Cita" title="Cita" onClick={toggleQuote} />
          <ToolButton label="Código" title="Código en línea" onClick={() => wrapSelection('`', '`', 'código')} />
          <ToolButton label="```" title="Bloque de código" className="mono" onClick={insertCodeBlock} />
        </div>
        <div className="toolbar-sep" />
        <div className="toolbar-group">
          <ToolButton label="Lista" title="Lista con viñetas" onClick={toggleBulletList} />
          <ToolButton label="1. Lista" title="Lista numerada" onClick={toggleOrderedList} />
          <ToolButton
            label={<ImageIcon width={16} height={16} />}
            title="Insertar imagen (también puedes pegarla o arrastrarla)"
            onClick={handlePickInlineImages}
          />
          <ToolButton label="—" title="Separador horizontal" onClick={() => insertBlock('---')} />
        </div>

        <div className="toolbar-spacer" />

        <button
          type="button"
          className="toolbar-translate-btn toolbar-mastodon-btn"
          onClick={onOpenMastodon}
          disabled={Boolean(busy)}
          title="Publicar un estado en Mastodon"
        >
          Mastodon
        </button>

        <button
          type="button"
          className="toolbar-translate-btn"
          onClick={onOpenTranslate}
          disabled={Boolean(busy)}
          title="Traducir este artículo con DeepL"
        >
          Traducir
        </button>

        <div className="view-switch" role="group" aria-label="Modo de vista">
          {[
            ['write', 'Escribir'],
            ['split', 'Dividir'],
            ['preview', 'Vista previa']
          ].map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              className={viewMode === mode ? 'active' : ''}
              onClick={() => onViewModeChange(mode)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className={`editor-panes mode-${viewMode}`}>
        {viewMode !== 'preview' && (
          <div className="pane editor-pane">
            <textarea
              ref={textareaRef}
              className="markdown-input"
              value={article.markdown}
              onChange={(event) => onChange({ markdown: event.target.value })}
              onKeyDown={handleKeyDown}
              onBlur={() => {
                escapeTabRef.current = false
              }}
              onPaste={handlePaste}
              onDrop={handleDrop}
              onDragOver={(event) => {
                if (event.dataTransfer?.types?.includes('Files')) event.preventDefault()
              }}
              placeholder="Escribe aquí en Markdown…&#10;&#10;Puedes pegar o arrastrar imágenes directamente."
              spellCheck
              aria-label="Editor Markdown"
            />
          </div>
        )}
        {viewMode !== 'write' && (
          <div className="pane preview-pane">
            <div className="preview-sheet">
              <h1 className="preview-title">{article.title?.trim() || 'Sin título'}</h1>
              {article.subtitle?.trim() ? <p className="preview-subtitle">{article.subtitle}</p> : null}
              {html ? (
                <div className="prose" dangerouslySetInnerHTML={{ __html: html }} />
              ) : (
                <div className="preview-empty">
                  La vista previa de tu artículo aparecerá aquí mientras escribes.
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <footer className="statusbar">
        <div className="status-left">
          <span>{words} palabras</span>
          <span className="dot-sep">·</span>
          <span>{chars} caracteres</span>
          <span className="dot-sep">·</span>
          <span>{minutes} min de lectura</span>
        </div>
        <div className={`save-state ${saveState}`}>
          {saveState === 'saving' ? (
            <>
              <CloudIcon width={15} height={15} /> Guardando…
            </>
          ) : saveState === 'dirty' ? (
            <>
              <CloudIcon width={15} height={15} /> Cambios sin guardar
            </>
          ) : (
            <>
              <CheckIcon width={14} height={14} /> Guardado localmente
              {lastSavedAt ? ` · ${formatTime(lastSavedAt)}` : ''}
            </>
          )}
        </div>
      </footer>
    </div>
  )
}

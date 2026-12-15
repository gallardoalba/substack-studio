import { useState } from 'react'
import Modal from './Modal'
import { slugify } from '../lib/utils'

export default function PublishModal({ dialog, article, settings, busy, onCancel, onConfirm }) {
  const [sendEmail, setSendEmail] = useState(false)
  const isUpdate = dialog.mode === 'update'
  const close = busy ? () => {} : onCancel
  const title = String(article.title || '').trim() || 'Sin título'
  const slug = slugify(article.slug || article.title || '') || 'mi-articulo'
  const url = `${settings?.publicationUrl || ''}/p/${slug}`

  return (
    <Modal
      title={isUpdate ? 'Actualizar publicación' : 'Publicar en Substack'}
      subtitle={
        isUpdate
          ? 'Los lectores verán la versión actual de tu artículo.'
          : 'Tu artículo se publicará ahora mismo en tu newsletter.'
      }
      onClose={close}
      width={540}
      footer={
        <>
          <button type="button" className="secondary-btn" onClick={onCancel} disabled={busy}>
            Cancelar
          </button>
          <button
            type="button"
            className="primary-btn"
            onClick={() => onConfirm(sendEmail)}
            disabled={busy}
          >
            {busy
              ? isUpdate
                ? 'Actualizando…'
                : 'Publicando…'
              : isUpdate
                ? 'Actualizar publicación'
                : sendEmail
                  ? 'Publicar y enviar email'
                  : 'Publicar sin email'}
          </button>
        </>
      }
    >
      <div className="publish-summary">
        <div className="publish-summary-title">{title}</div>
        <div className="publish-summary-meta">
          <span>{settings?.publicationName || 'Tu publicación'}</span>
          <span className="dot-sep">·</span>
          <span className="publish-url">
            {settings?.publicationUrl?.replace(/^https?:\/\//, '')}/p/{slug}
          </span>
        </div>
      </div>

      {isUpdate ? (
        <div className="publish-copy">
          <p>
            Se reemplazará el contenido público de esta entrada por la versión actual del editor. No se enviará
            ningún email a tus suscriptores ni cambiará la fecha de publicación.
          </p>
          {article.hasUnpublishedChanges ? (
            <p className="inline-note">
              Hay cambios guardados como borrador en Substack que se publicarán ahora junto con la versión actual.
            </p>
          ) : null}
          <p className="muted">
            Si la entrada tiene bloques nativos de Substack (vídeos, incrustaciones, botones…) creados desde la
            web, se reemplazarán por el contenido Markdown de este editor.
          </p>
        </div>
      ) : (
        <>
          <div className="publish-copy">
            <p>
              El artículo será visible en <strong>{url}</strong> inmediatamente. Podrás seguir editándolo desde
              esta app o abrirlo en Substack.
            </p>
          </div>

          <label className={`checkbox-card ${sendEmail ? 'checked' : ''}`}>
            <input
              type="checkbox"
              checked={sendEmail}
              onChange={(event) => setSendEmail(event.target.checked)}
              disabled={busy}
            />
            <span>
              <strong>Enviar también por email a mis suscriptores</strong>
              <small>
                Si lo dejas desmarcado, el post se publica en la web pero nadie recibe un correo.
              </small>
            </span>
          </label>
        </>
      )}

      <p className="publish-footnote">
        {article.substackId
          ? 'Se actualizará la entrada existente enlazada a este artículo.'
          : 'Se creará una entrada nueva en tu publicación.'}
      </p>
    </Modal>
  )
}

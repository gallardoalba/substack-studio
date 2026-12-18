import Modal from './Modal'
import { slugify } from '../lib/utils'

export default function PublishModal({ dialog, article, settings, busy, onCancel, onConfirm }) {
  const isUpdate = dialog.mode === 'update'
  const close = busy ? () => {} : onCancel
  const title = String(article.title || '').trim() || 'Sin título'
  const slug = slugify(article.slug || article.title || '') || 'mi-articulo'
  const alias = settings?.collectionAlias ? `${settings.collectionAlias}/` : ''
  const url = `${settings?.instanceUrl || ''}/${alias}${slug}`

  return (
    <Modal
      title={isUpdate ? 'Actualizar publicación' : 'Publicar en WriteFreely'}
      subtitle={
        isUpdate
          ? 'Los lectores verán la versión actual de tu artículo.'
          : 'Tu artículo se publicará ahora mismo en tu blog.'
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
            onClick={() => onConfirm()}
            disabled={busy}
          >
            {busy
              ? isUpdate
                ? 'Actualizando…'
                : 'Publicando…'
              : isUpdate
                ? 'Actualizar publicación'
                : 'Publicar'}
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
            {settings?.instanceUrl?.replace(/^https?:\/\//, '')}/{alias}{slug}
          </span>
        </div>
      </div>

      {isUpdate ? (
        <div className="publish-copy">
          <p>
            Se reemplazará el contenido público de esta entrada por la versión actual del editor.
          </p>
        </div>
      ) : (
        <>
          <div className="publish-copy">
            <p>
              El artículo será visible en <strong>{url}</strong> inmediatamente. Podrás seguir editándolo desde
              esta app o abrirlo en WriteFreely.
            </p>
          </div>

        </>
      )}

      <p className="publish-footnote">
        {article.writeFreelyId
          ? 'Se actualizará la entrada existente enlazada a este artículo.'
          : 'Se creará una entrada nueva en tu publicación.'}
      </p>
    </Modal>
  )
}

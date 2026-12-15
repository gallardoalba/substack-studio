import { CheckIcon, CloseIcon, InfoIcon, WarningIcon } from './Icons'

export default function Toasts({ toasts, onDismiss }) {
  return (
    <div className="toast-stack" aria-live="polite">
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast ${toast.type || 'info'}`}>
          <span className="toast-icon">
            {toast.type === 'success' ? (
              <CheckIcon width={16} height={16} />
            ) : toast.type === 'error' || toast.type === 'warning' ? (
              <WarningIcon width={16} height={16} />
            ) : (
              <InfoIcon width={16} height={16} />
            )}
          </span>
          <div className="toast-message">{toast.message}</div>
          <button
            type="button"
            className="toast-close"
            onClick={() => onDismiss(toast.id)}
            aria-label="Cerrar notificación"
          >
            <CloseIcon width={14} height={14} />
          </button>
        </div>
      ))}
    </div>
  )
}

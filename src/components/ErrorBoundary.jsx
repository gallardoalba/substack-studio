import { Component } from 'react'

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error) {
    try {
      console.error('Error de interfaz:', error)
    } catch {}
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="splash" role="alert">
        <div className="empty-card" style={{ maxWidth: 520, textAlign: 'center' }}>
          <h1>Algo ha fallado en la interfaz</h1>
          <p>
            Tus artículos siguen guardados en disco. Puedes recargar la ventana para continuar; si el
            problema se repite, revisa la consola de la aplicación.
          </p>
          <p className="muted" style={{ fontSize: 12 }}>
            {String(this.state.error?.message || this.state.error)}
          </p>
          <div className="empty-actions" style={{ justifyContent: 'center' }}>
            <button
              type="button"
              className="primary-btn"
              onClick={() => window.location.reload()}
            >
              Recargar aplicación
            </button>
          </div>
        </div>
      </div>
    )
  }
}

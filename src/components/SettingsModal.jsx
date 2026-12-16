import { useEffect, useState } from 'react'
import Modal from './Modal'
import { api } from '../lib/api'
import { CheckIcon } from './Icons'

export default function SettingsModal({
  settings,
  appInfo,
  initialTab = 'substack',
  onClose,
  onConnected,
  onDisconnected,
  onSettingsChange,
  onOpenExternal
}) {
  const [url, setUrl] = useState(settings?.publicationUrl || '')
  const [cookie, setCookie] = useState('')
  const [showCookie, setShowCookie] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [showForm, setShowForm] = useState(!settings?.connected)
  const [deeplKey, setDeeplKey] = useState('')
  const [showDeeplKey, setShowDeeplKey] = useState(false)
  const [deeplBusy, setDeeplBusy] = useState(false)
  const [deeplError, setDeeplError] = useState('')
  const [deeplUsage, setDeeplUsage] = useState(null)
  const [showDeeplForm, setShowDeeplForm] = useState(!settings?.deeplConnected)
  const [mastodonInstance, setMastodonInstance] = useState(settings?.mastodonInstanceUrl || '')
  const [mastodonToken, setMastodonToken] = useState('')
  const [showMastodonToken, setShowMastodonToken] = useState(false)
  const [mastodonBusy, setMastodonBusy] = useState(false)
  const [mastodonError, setMastodonError] = useState('')
  const [showMastodonForm, setShowMastodonForm] = useState(!settings?.mastodonConnected)
  const [activeTab, setActiveTab] = useState(initialTab)
  const [substackLoginOpen, setSubstackLoginOpen] = useState(false)
  const [magicLink, setMagicLink] = useState('')
  const [loginChecking, setLoginChecking] = useState(false)
  const [loginFeedback, setLoginFeedback] = useState('')

  useEffect(() => {
    let cancelled = false
    if (!settings?.deeplConnected) {
      setDeeplUsage(null)
      return () => {
        cancelled = true
      }
    }
    if (deeplUsage) {
      return () => {
        cancelled = true
      }
    }
    api
      .deeplUsage()
      .then((result) => {
        if (!cancelled) {
          setDeeplUsage(result.usage)
          setDeeplError('')
        }
      })
      .catch((err) => {
        if (!cancelled) setDeeplError(err.message || 'No se pudo consultar el uso de DeepL.')
      })
    return () => {
      cancelled = true
    }
  }, [settings?.deeplConnected, deeplUsage])

  useEffect(() => {
    api.onSubstackLogin((result) => {
      setSubstackLoginOpen(false)
      setMagicLink('')
      setLoginFeedback('')
      if (result && result.ok && result.settings) {
        setCookie('')
        onConnected(result.settings)
      } else if (result && result.cancelled) {
        setLoginFeedback(result.message || 'Inicio de sesión cancelado.')
      } else {
        setLoginFeedback((result && result.message) || 'No se pudo iniciar sesión en Substack.')
      }
    })
    return () => {
      api.onSubstackLogin(null)
      api.cancelSubstackLogin().catch(() => {})
    }
  }, [onConnected])

  async function handleOpenSubstackLogin() {
    setError('')
    if (!url.trim()) {
      setError('Escribe primero la URL de tu publicación de Substack.')
      return
    }
    try {
      await api.loginSubstack(url)
      setLoginFeedback('')
      setSubstackLoginOpen(true)
    } catch (err) {
      setError(err.message || 'No se pudo abrir la ventana de inicio de sesión.')
    }
  }

  async function handleCancelSubstackLogin() {
    try {
      await api.cancelSubstackLogin()
    } catch {
      // Si la ventana ya se cerró, no hay nada que cancelar.
    }
    setSubstackLoginOpen(false)
    setLoginFeedback('')
  }

  async function handleCheckSubstackLogin() {
    setLoginChecking(true)
    setError('')
    setLoginFeedback('Comprobando sesión en la ventana y en Firefox…')
    try {
      const result = await api.checkSubstackLogin()
      if (result && result.connected) return
      setLoginFeedback((result && result.message) || 'No se pudo comprobar la sesión.')
    } catch (err) {
      setLoginFeedback(err.message || 'No se pudo comprobar la sesión.')
    } finally {
      setLoginChecking(false)
    }
  }

  async function handleOpenMagicLink() {
    if (!magicLink.trim()) {
      setError('Pega el enlace de acceso que recibiste por email.')
      return
    }
    setError('')
    try {
      await api.openSubstackLoginUrl(magicLink.trim())
      setMagicLink('')
    } catch (err) {
      setError(err.message || 'No se pudo abrir el enlace de acceso.')
    }
  }

  async function handleConnectDeepL() {
    setDeeplError('')
    if (!deeplKey.trim()) {
      setDeeplError('Pega tu clave de API de DeepL.')
      return
    }
    setDeeplBusy(true)
    try {
      const result = await api.connectDeepL({ apiKey: deeplKey })
      setDeeplKey('')
      setShowDeeplKey(false)
      setDeeplUsage(result.usage)
      setShowDeeplForm(false)
      onSettingsChange(result.settings)
    } catch (err) {
      setDeeplError(err.message || 'No se pudo conectar con DeepL.')
    } finally {
      setDeeplBusy(false)
    }
  }

  async function refreshDeeplUsage() {
    setDeeplError('')
    try {
      const result = await api.deeplUsage()
      setDeeplUsage(result.usage)
    } catch (err) {
      setDeeplError(err.message || 'No se pudo consultar el uso de DeepL.')
    }
  }

  async function handleDisconnectDeepL() {
    setDeeplError('')
    setDeeplBusy(true)
    try {
      const result = await api.disconnectDeepL()
      setDeeplUsage(null)
      setDeeplKey('')
      setShowDeeplForm(true)
      onSettingsChange(result.settings)
    } catch (err) {
      setDeeplError(err.message || 'No se pudo desconectar DeepL.')
    } finally {
      setDeeplBusy(false)
    }
  }

  async function handleConnectMastodon() {
    setMastodonError('')
    if (!mastodonInstance.trim()) {
      setMastodonError('Escribe la URL de tu servidor Mastodon.')
      return
    }
    if (!mastodonToken.trim()) {
      setMastodonError('Pega el token de acceso de Mastodon.')
      return
    }
    setMastodonBusy(true)
    try {
      const result = await api.connectMastodon({
        instanceUrl: mastodonInstance,
        token: mastodonToken
      })
      setMastodonToken('')
      setShowMastodonToken(false)
      setShowMastodonForm(false)
      onSettingsChange(result.settings)
    } catch (err) {
      setMastodonError(err.message || 'No se pudo conectar con Mastodon.')
    } finally {
      setMastodonBusy(false)
    }
  }

  async function handleDisconnectMastodon() {
    setMastodonError('')
    setMastodonBusy(true)
    try {
      const result = await api.disconnectMastodon()
      setMastodonToken('')
      setShowMastodonForm(true)
      onSettingsChange(result.settings)
    } catch (err) {
      setMastodonError(err.message || 'No se pudo desconectar Mastodon.')
    } finally {
      setMastodonBusy(false)
    }
  }

  function mastodonHost(url) {
    try {
      return new URL(url).hostname
    } catch {
      return url
    }
  }

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')
    if (!url.trim()) {
      setError('Escribe la URL de tu publicación de Substack.')
      return
    }
    if (!cookie.trim()) {
      setError('Pega el valor de la cookie connect.sid.')
      return
    }
    setBusy(true)
    try {
      const next = await api.connect({ publicationUrl: url, cookie })
      setCookie('')
      onConnected(next)
    } catch (err) {
      setError(err.message || 'No se pudo conectar con Substack.')
    } finally {
      setBusy(false)
    }
  }

  async function handleDisconnect() {
    setError('')
    setBusy(true)
    try {
      const next = await api.disconnect()
      setCookie('')
      setShowForm(true)
      onDisconnected(next)
    } catch (err) {
      setError(err.message || 'No se pudo desconectar.')
    } finally {
      setBusy(false)
    }
  }

  const connected = Boolean(settings?.connected)
  const showingForm = !connected || showForm
  const modalBusy = busy || deeplBusy || mastodonBusy

  return (
    <Modal
      title="Ajustes de conexión"
      subtitle="Configura Substack, DeepL y Mastodon. Los secretos se guardan solo en este equipo."
      onClose={modalBusy ? () => {} : onClose}
      width={620}
      footer={
        activeTab !== 'substack' ? (
          <button type="button" className="primary-btn" onClick={onClose} disabled={modalBusy}>
            Volver al editor
          </button>
        ) : showingForm ? (
          <>
            {connected ? (
              <button
                type="button"
                className="secondary-btn"
                disabled={busy}
                onClick={() => {
                  setShowForm(false)
                  setError('')
                  setCookie('')
                }}
              >
                Cancelar
              </button>
            ) : (
              <button type="button" className="secondary-btn" disabled={busy} onClick={onClose}>
                Cerrar
              </button>
            )}
            <button type="submit" form="settings-form" className="primary-btn" disabled={busy}>
              {busy ? 'Comprobando…' : 'Conectar y verificar'}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="secondary-btn danger-text" disabled={busy} onClick={handleDisconnect}>
              {busy ? 'Desconectando…' : 'Desconectar'}
            </button>
            <button type="button" className="secondary-btn" onClick={() => setShowForm(true)}>
              Cambiar cookie
            </button>
            <button type="button" className="primary-btn" onClick={onClose}>
              Volver al editor
            </button>
          </>
        )
      }
    >
      {settings?.decryptionFailed ? (
        <div className="settings-warning" role="alert">
          No se pudieron descifrar algunos secretos guardados con el llavero del sistema. Vuelve a
          introducir la cookie, la clave de DeepL o el token de Mastodon que necesites; los demás
          secretos no se borrarán.
        </div>
      ) : null}
      <div className="settings-tabs" role="tablist" aria-label="Servicios">
        {[
          { id: 'substack', label: 'Substack', connected: Boolean(settings?.connected) },
          { id: 'deepl', label: 'DeepL', connected: Boolean(settings?.deeplConnected) },
          { id: 'mastodon', label: 'Mastodon', connected: Boolean(settings?.mastodonConnected) }
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            className={`settings-tab ${activeTab === tab.id ? 'active' : ''}`}
            onClick={() => setActiveTab(tab.id)}
            disabled={modalBusy}
          >
            <span className={`tab-dot ${tab.connected ? 'online' : ''}`} />
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === 'substack' ? (
        connected && !showForm ? (
        <div className="connected-card">
          <div className="connected-icon">
            <CheckIcon width={22} height={22} />
          </div>
          <div>
            <h3>{settings.publicationName || 'Publicación conectada'}</h3>
            <p className="connected-url">{settings.publicationUrl}</p>
            <p className="muted">
              Cookie guardada {settings.encrypted ? 'cifrada con el llavero del sistema' : 'en un archivo local con permisos restringidos (0600)'}.
              Caduca cada 2–4 semanas; si deja de funcionar, vuelve a copiar connect.sid.
            </p>
          </div>
        </div>
      ) : (
        <form id="settings-form" className="settings-form" onSubmit={handleSubmit}>
          {connected ? (
            <div className="inline-success">
              <CheckIcon width={15} height={15} /> Conectado a {settings.publicationName || settings.publicationUrl}.
              Pega una cookie nueva solo si quieres reconectar.
            </div>
          ) : null}

          <div className="form-field">
            <label htmlFor="publication-url">URL de tu publicación</label>
            <input
              id="publication-url"
              type="text"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://tu-publicacion.substack.com"
              disabled={busy}
              spellCheck={false}
              autoComplete="off"
            />
            <span className="field-hint">También sirve tu dominio personalizado si lo tienes configurado.</span>
          </div>

          <div className="substack-login-box">
            <div className="substack-login-text">
              <strong>Iniciar sesión sin copiar la cookie</strong>
              <span className="muted">
                Abre una ventana de Substack; al entrar con contraseña o proveedor, la app guarda la cookie
                automáticamente. Si usas enlace mágico por email, pégalo en la ventana.
              </span>
            </div>
            {substackLoginOpen ? (
              <div className="login-waiting-wrap">
                <div className="login-waiting">
                  <span>Esperando inicio de sesión…</span>
                  <button
                    type="button"
                    className="secondary-btn small"
                    onClick={handleCheckSubstackLogin}
                    disabled={busy || loginChecking}
                  >
                    {loginChecking ? 'Comprobando…' : 'Comprobar ahora'}
                  </button>
                  <button
                    type="button"
                    className="secondary-btn small"
                    onClick={handleCancelSubstackLogin}
                    disabled={busy}
                  >
                    Cancelar
                  </button>
                </div>
                <div className="magic-link-row">
                  <input
                    type="text"
                    value={magicLink}
                    onChange={(event) => setMagicLink(event.target.value)}
                    placeholder="Si recibiste un enlace por email, pégalo aquí"
                    aria-label="Enlace de acceso de Substack"
                    disabled={busy}
                    spellCheck={false}
                  />
                  <button
                    type="button"
                    className="secondary-btn small"
                    onClick={handleOpenMagicLink}
                    disabled={busy || !magicLink.trim()}
                  >
                    Abrir enlace
                  </button>
                </div>
                <p className="login-feedback">
                  {loginFeedback ||
                    'Si abres el enlace de acceso en Firefox, la cookie se importará automáticamente al detectarla.'}
                </p>
              </div>
            ) : (
              <button
                type="button"
                className="secondary-btn"
                onClick={handleOpenSubstackLogin}
                disabled={busy}
              >
                Iniciar sesión en Substack
              </button>
            )}
          </div>

          <div className="form-field">
            <label htmlFor="cookie-input">Cookie de sesión connect.sid</label>
            <div className="cookie-field">
              <input
                id="cookie-input"
                type={showCookie ? 'text' : 'password'}
                value={cookie}
                onChange={(event) => setCookie(event.target.value)}
                placeholder="s%3A…"
                disabled={busy}
                spellCheck={false}
                autoComplete="off"
              />
              <button
                type="button"
                className="cookie-toggle"
                onClick={() => setShowCookie((value) => !value)}
                disabled={busy}
              >
                {showCookie ? 'Ocultar' : 'Mostrar'}
              </button>
            </div>
          </div>

          <div className="cookie-help">
            <p className="cookie-help-title">¿Dónde consigo la cookie?</p>
            <ol>
              <li>Abre tu publicación en el navegador con tu sesión iniciada.</li>
              <li>
                Pulsa <kbd>F12</kbd> → <strong>Aplicación</strong> (Chrome, Brave, Edge) o{' '}
                <strong>Almacenamiento</strong> (Firefox) → <strong>Cookies</strong>.
              </li>
              <li>Selecciona el dominio de tu publicación y copia el valor de <code>connect.sid</code>.</li>
              <li>Pégalo arriba. Empieza por <code>s%3A</code> y es largo.</li>
            </ol>
          </div>

          {error ? <div className="form-error">{error}</div> : null}

          <p className="security-note">
            La cookie funciona como tu contraseña de sesión. Solo se guarda en este equipo y solo se envía a tu
            publicación de Substack. Nunca se muestra de vuelta en la interfaz.
          </p>
        </form>
        )
      ) : null}

      {activeTab === 'deepl' ? (
      <section className="deepl-section">
        <div className="deepl-heading">
          <div>
            <h3>Traducción con DeepL</h3>
            <p className="muted">Opcional. Traduce artículos completos desde el editor.</p>
          </div>
          {settings?.deeplConnected ? (
            <span className="status-badge draft">DeepL {settings.deeplPlan || ''}</span>
          ) : null}
        </div>

        {settings?.deeplConnected && !showDeeplForm ? (
          <>
            <div className="deepl-card">
              <div className="connected-icon small">
                <CheckIcon width={18} height={18} />
              </div>
              <div className="deepl-info">
                <strong>DeepL conectado</strong>
                <span className="muted">
                  {deeplUsage
                    ? `${deeplUsage.characterCount.toLocaleString('es-ES')} / ${deeplUsage.characterLimit.toLocaleString('es-ES')} caracteres usados`
                    : 'Consultando uso…'}
                </span>
                <span className="muted small-text">
                  Clave guardada{' '}
                  {settings.deeplEncrypted
                    ? 'cifrada con el llavero del sistema'
                    : 'en un archivo local con permisos restringidos (0600)'}
                  .
                </span>
              </div>
              <div className="deepl-card-actions">
                <button
                  type="button"
                  className="secondary-btn small"
                  onClick={refreshDeeplUsage}
                  disabled={deeplBusy || !deeplUsage}
                >
                  Actualizar uso
                </button>
                <button
                  type="button"
                  className="secondary-btn small"
                  onClick={() => {
                    setShowDeeplForm(true)
                    setDeeplError('')
                    setDeeplKey('')
                  }}
                  disabled={deeplBusy}
                >
                  Cambiar clave
                </button>
                <button
                  type="button"
                  className="secondary-btn small danger-text"
                  onClick={handleDisconnectDeepL}
                  disabled={deeplBusy}
                >
                  {deeplBusy ? 'Desconectando…' : 'Desconectar'}
                </button>
              </div>
            </div>
            {deeplError ? (
              <div className="form-error deepl-error">
                {deeplError}{' '}
                <button
                  type="button"
                  className="link-btn retry-link"
                  onClick={refreshDeeplUsage}
                  disabled={deeplBusy}
                >
                  Reintentar
                </button>
              </div>
            ) : null}
          </>
        ) : (
          <div className="deepl-form">
            <div className="form-field">
              <label htmlFor="deepl-key">API key de DeepL</label>
              <div className="cookie-field">
                <input
                  id="deepl-key"
                  type={showDeeplKey ? 'text' : 'password'}
                  value={deeplKey}
                  onChange={(event) => setDeeplKey(event.target.value)}
                  placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx:fx"
                  disabled={deeplBusy}
                  spellCheck={false}
                  autoComplete="off"
                />
                <button
                  type="button"
                  className="cookie-toggle"
                  onClick={() => setShowDeeplKey((value) => !value)}
                  disabled={deeplBusy}
                >
                  {showDeeplKey ? 'Ocultar' : 'Mostrar'}
                </button>
              </div>
              <span className="field-hint">
                Las claves del plan Free terminan en <code>:fx</code>; la app elige sola el endpoint Free o Pro.
                También puedes pegar <code>DeepL-Auth-Key: …</code>.
              </span>
            </div>
            {deeplError ? <div className="form-error">{deeplError}</div> : null}
            <div className="deepl-form-actions">
              {settings?.deeplConnected ? (
                <button
                  type="button"
                  className="secondary-btn small"
                  onClick={() => {
                    setShowDeeplForm(false)
                    setDeeplError('')
                    setDeeplKey('')
                  }}
                  disabled={deeplBusy}
                >
                  Cancelar
                </button>
              ) : null}
              <button
                type="button"
                className="primary-btn small"
                onClick={handleConnectDeepL}
                disabled={deeplBusy}
              >
                {deeplBusy ? 'Comprobando…' : 'Conectar DeepL'}
              </button>
              <button
                type="button"
                className="link-btn"
                onClick={() => onOpenExternal('https://www.deepl.com/pro-api')}
              >
                Obtener una clave de DeepL
              </button>
            </div>
            <p className="security-note">
              La clave solo se guarda en este equipo y solo se envía a la API de DeepL. Nunca se muestra de vuelta
              en la interfaz.
            </p>
          </div>
        )}
      </section>
      ) : null}

      {activeTab === 'mastodon' ? (
      <section className="deepl-section mastodon-section">
        <div className="deepl-heading">
          <div>
            <h3>Mastodon</h3>
            <p className="muted">Publica estados cortos desde el editor.</p>
          </div>
          {settings?.mastodonConnected ? (
            <span className="status-badge published">Mastodon conectado</span>
          ) : null}
        </div>

        {settings?.mastodonConnected && !showMastodonForm ? (
          <div className="deepl-card">
            <div className="connected-icon small">
              <CheckIcon width={18} height={18} />
            </div>
            <div className="deepl-info">
              <strong>
                @{settings.mastodonAcct}@{mastodonHost(settings.mastodonInstanceUrl)}
              </strong>
              {settings.mastodonDisplayName ? (
                <span className="muted">{settings.mastodonDisplayName}</span>
              ) : null}
              <span className="muted small-text">{settings.mastodonInstanceUrl}</span>
              <span className="muted small-text">
                Token guardado{' '}
                {settings.mastodonTokenEncrypted
                  ? 'cifrado con el llavero del sistema'
                  : 'en un archivo local con permisos restringidos (0600)'}
                .
              </span>
            </div>
            <div className="deepl-card-actions">
              {settings.mastodonAccountUrl ? (
                <button
                  type="button"
                  className="secondary-btn small"
                  onClick={() => onOpenExternal(settings.mastodonAccountUrl)}
                >
                  Ver perfil
                </button>
              ) : null}
              <button
                type="button"
                className="secondary-btn small"
                onClick={() => {
                  setShowMastodonForm(true)
                  setMastodonError('')
                  setMastodonToken('')
                }}
                disabled={mastodonBusy}
              >
                Cambiar token
              </button>
              <button
                type="button"
                className="secondary-btn small danger-text"
                onClick={handleDisconnectMastodon}
                disabled={mastodonBusy}
              >
                {mastodonBusy ? 'Desconectando…' : 'Desconectar'}
              </button>
            </div>
          </div>
        ) : (
          <div className="deepl-form">
            <div className="form-field">
              <label htmlFor="mastodon-instance">URL del servidor Mastodon</label>
              <input
                id="mastodon-instance"
                type="text"
                value={mastodonInstance}
                onChange={(event) => setMastodonInstance(event.target.value)}
                placeholder="https://tu-servidor.example"
                disabled={mastodonBusy}
                spellCheck={false}
                autoComplete="off"
              />
              <span className="field-hint">
                Puedes pegar la URL de tu perfil; la app usa solo el dominio.
              </span>
            </div>
            <div className="form-field">
              <label htmlFor="mastodon-token">Token de acceso</label>
              <div className="cookie-field">
                <input
                  id="mastodon-token"
                  type={showMastodonToken ? 'text' : 'password'}
                  value={mastodonToken}
                  onChange={(event) => setMastodonToken(event.target.value)}
                  placeholder="Token de tu aplicación de Mastodon"
                  disabled={mastodonBusy}
                  spellCheck={false}
                  autoComplete="off"
                />
                <button
                  type="button"
                  className="cookie-toggle"
                  onClick={() => setShowMastodonToken((value) => !value)}
                  disabled={mastodonBusy}
                >
                  {showMastodonToken ? 'Ocultar' : 'Mostrar'}
                </button>
              </div>
              <span className="field-hint">
                Crea una aplicación en Preferencias → Desarrollo con los permisos <code>read:accounts</code>,{' '}
                <code>write:statuses</code> y <code>write:media</code> (o simplemente <code>read</code> y{' '}
                <code>write</code>) y pega aquí el token de acceso. No necesitas la clave de cliente ni el
                secreto.
              </span>
            </div>
            {mastodonError ? <div className="form-error">{mastodonError}</div> : null}
            <div className="deepl-form-actions">
              {settings?.mastodonConnected ? (
                <button
                  type="button"
                  className="secondary-btn small"
                  onClick={() => {
                    setShowMastodonForm(false)
                    setMastodonError('')
                    setMastodonToken('')
                  }}
                  disabled={mastodonBusy}
                >
                  Cancelar
                </button>
              ) : null}
              <button
                type="button"
                className="primary-btn small"
                onClick={handleConnectMastodon}
                disabled={mastodonBusy}
              >
                {mastodonBusy ? 'Comprobando…' : 'Conectar Mastodon'}
              </button>
            </div>
            <p className="security-note">
              El token se guarda solo en este equipo y nunca se envía al renderer. Para publicar basta con el token
              de acceso; no pegues tu contraseña ni el secreto de cliente.
            </p>
          </div>
        )}
      </section>
      ) : null}

      {appInfo?.dataDir ? (
        <p className="data-dir">
          Biblioteca local: <code>{appInfo.dataDir}</code>
        </p>
      ) : null}
    </Modal>
  )
}

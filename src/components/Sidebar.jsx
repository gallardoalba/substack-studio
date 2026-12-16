import { useDeferredValue } from 'react'
import { FeatherIcon, MoonIcon, PlusIcon, SearchIcon, SettingsIcon, SunIcon, TrashIcon } from './Icons'
import { formatRelative, STATUS_LABELS } from '../lib/utils'
import { matchesStoredFingerprint } from '../lib/fingerprint'

export default function Sidebar({
  settings,
  articles,
  activeId,
  currentArticle,
  onSelect,
  onNew,
  onDelete,
  onOpenSettings,
  search,
  onSearchChange,
  theme,
  onToggleTheme
}) {
  const deferredSearch = useDeferredValue(search)
  const query = deferredSearch.trim().toLowerCase()
  const visible = articles
    .map((item) => (item.id === activeId && currentArticle ? { ...item, ...currentArticle } : item))
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
    .filter((item) => {
      if (!query) return true
      return (
        String(item.title || '').toLowerCase().includes(query) ||
        String(item.subtitle || '').toLowerCase().includes(query) ||
        String(item.markdown || '').toLowerCase().includes(query)
      )
    })

  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-main">
          <div className="brand-mark">
            <FeatherIcon width={18} height={18} />
          </div>
          <div className="brand-text">
            <strong>Substack Studio</strong>
            <span>Tu newsletter, en el escritorio</span>
          </div>
        </div>
        <button
          type="button"
          className="theme-toggle"
          onClick={onToggleTheme}
          title={
            theme === 'light'
              ? 'Cambiar a modo noche (Ctrl+Shift+L)'
              : 'Cambiar a modo día (Ctrl+Shift+L)'
          }
          aria-label={theme === 'light' ? 'Activar modo noche' : 'Activar modo día'}
          aria-pressed={theme === 'light'}
        >
          {theme === 'light' ? <MoonIcon width={16} height={16} /> : <SunIcon width={16} height={16} />}
        </button>
      </div>

      <button className="new-article-btn" onClick={onNew} title="Nuevo artículo (Ctrl+Shift+N)">
        <PlusIcon width={16} height={16} />
        Nuevo artículo
      </button>

      <div className="search-box">
        <SearchIcon width={15} height={15} />
        <input
          type="search"
          value={search}
          onChange={(event) => onSearchChange(event.target.value)}
          placeholder="Buscar artículos…"
          aria-label="Buscar artículos"
        />
      </div>

      <div className="list-heading">
        <span>Artículos</span>
        <span className="count-pill" title={query ? `${visible.length} de ${articles.length} artículos` : undefined}>
          {query ? `${visible.length}/${articles.length}` : articles.length}
        </span>
      </div>

      <div className="article-list">
        {visible.length === 0 && (
          <div className="list-empty">
            {articles.length === 0
              ? 'Aún no hay artículos. Crea el primero para empezar a escribir.'
              : 'No hay artículos que coincidan con la búsqueda.'}
          </div>
        )}

        {visible.map((item) => {
          const title = String(item.title || '').trim() || 'Sin título'
          const status = item.status || 'local'
          const hasLocalChanges = Boolean(
            status !== 'local' &&
              item.syncedFingerprint &&
              !matchesStoredFingerprint(item, item.syncedFingerprint)
          )
          return (
            <div key={item.id} className={`article-item ${item.id === activeId ? 'active' : ''}`}>
              <button
                type="button"
                className="article-select"
                onClick={() => onSelect(item.id)}
                aria-current={item.id === activeId ? 'page' : undefined}
              >
                <div className="article-item-top">
                  <span className={`status-dot ${status}`} />
                  <span className="article-item-title">{title}</span>
                </div>
                <div className="article-item-meta">
                  <span>{formatRelative(item.updatedAt)}</span>
                  <span className="dot-sep">·</span>
                  <span className="article-item-status">
                    {STATUS_LABELS[status] || STATUS_LABELS.local}
                    {hasLocalChanges
                      ? ' · cambios sin sincronizar'
                      : item.hasUnpublishedChanges
                        ? ' · cambios sin publicar'
                        : ''}
                  </span>
                </div>
              </button>
              <button
                type="button"
                className="icon-btn item-delete"
                title="Eliminar artículo local"
                aria-label={`Eliminar artículo local: ${title}`}
                onClick={() => onDelete(item)}
              >
                <TrashIcon width={14} height={14} />
              </button>
            </div>
          )
        })}
      </div>

      <button type="button" className="account-card" onClick={onOpenSettings}>
        <span className={`account-dot ${settings?.connected ? 'online' : ''}`} />
        <span className="account-info">
          <strong>
            {settings?.connected ? settings.publicationName || 'Publicación conectada' : 'Sin conexión'}
          </strong>
          <span>{settings?.connected ? 'Cuenta de Substack conectada' : 'Conectar para publicar'}</span>
        </span>
        <SettingsIcon width={17} height={17} />
      </button>
    </aside>
  )
}

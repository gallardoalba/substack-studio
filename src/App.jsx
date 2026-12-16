import { useCallback, useEffect, useRef, useState } from 'react'
import Sidebar from './components/Sidebar'
import Editor from './components/Editor'
import SettingsModal from './components/SettingsModal'
import PublishModal from './components/PublishModal'
import TranslateModal from './components/TranslateModal'
import MastodonComposeModal from './components/MastodonComposeModal'
import Modal from './components/Modal'
import Toasts from './components/Toasts'
import { ExternalIcon, FeatherIcon, PlusIcon } from './components/Icons'
import { formatRelative, slugify, STATUS_LABELS, uuid } from './lib/utils'
import { matchesStoredFingerprint } from './lib/fingerprint'
import { api } from './lib/api'

function EmptyWorkspace({ onNew, onOpenSettings, connected }) {
  return (
    <div className="empty-workspace">
      <div className="empty-card">
        <div className="empty-icon">
          <FeatherIcon width={30} height={30} />
        </div>
        <h1>Tu rincón de escritura para Substack</h1>
        <p>
          Escribe en Markdown, añade portada e imágenes y publica en tu newsletter sin abrir el navegador.
          Todo se guarda automáticamente en tu equipo.
        </p>
        <div className="empty-actions">
          <button type="button" className="primary-btn large" onClick={onNew}>
            <PlusIcon width={17} height={17} /> Empezar un artículo
          </button>
          {!connected ? (
            <button type="button" className="secondary-btn large" onClick={onOpenSettings}>
              Conectar con Substack
            </button>
          ) : null}
        </div>
        <ul className="empty-features">
          <li>Editor Markdown con vista previa en tiempo real</li>
          <li>Borradores, publicación y actualización directa en Substack</li>
          <li>Portada, imágenes locales y pegado desde el portapapeles</li>
          <li>Autoguardado local: nunca pierdes lo que escribes</li>
        </ul>
      </div>
    </div>
  )
}

function readThemePreference() {
  try {
    const saved = localStorage.getItem('ss:theme')
    if (saved === 'light' || saved === 'dark') return { theme: saved, explicit: true }
  } catch {
    // Local storage is optional.
  }
  const systemLight =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-color-scheme: light)').matches
  return { theme: systemLight ? 'light' : 'dark', explicit: false }
}

export default function App() {
  const [settings, setSettings] = useState(null)
  const [appInfo, setAppInfo] = useState(null)
  const [articles, setArticles] = useState([])
  const [activeId, setActiveId] = useState(null)
  const [article, setArticle] = useState(null)
  const [loading, setLoading] = useState(true)
  const [saveState, setSaveState] = useState('saved')
  const [lastSavedAt, setLastSavedAt] = useState(null)
  const [showSettings, setShowSettings] = useState(false)
  const [settingsTab, setSettingsTab] = useState('substack')
  const [publishDialog, setPublishDialog] = useState(null)
  const [showTranslate, setShowTranslate] = useState(false)
  const [showMastodon, setShowMastodon] = useState(false)
  const [articleToDelete, setArticleToDelete] = useState(null)
  const [restoreBackup, setRestoreBackup] = useState(null)
  const [conflictDialog, setConflictDialog] = useState(null)
  const [busy, setBusy] = useState(null)
  const [refreshing, setRefreshing] = useState(false)
  const [toasts, setToasts] = useState([])
  const [search, setSearch] = useState('')
  const [viewMode, setViewMode] = useState(() => {
    try {
      return localStorage.getItem('ss:viewMode') || 'split'
    } catch {
      return 'split'
    }
  })
  const themeInitRef = useRef(null)
  if (!themeInitRef.current) themeInitRef.current = readThemePreference()
  const [theme, setTheme] = useState(themeInitRef.current.theme)
  const hasExplicitThemeRef = useRef(themeInitRef.current.explicit)
  const [, setClockTick] = useState(0)

  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])

  useEffect(() => {
    const query =
      typeof window !== 'undefined' ? window.matchMedia?.('(prefers-color-scheme: light)') : null
    if (!query) return undefined
    const handleChange = (event) => {
      if (!hasExplicitThemeRef.current) setTheme(event.matches ? 'light' : 'dark')
    }
    query.addEventListener?.('change', handleChange)
    return () => query.removeEventListener?.('change', handleChange)
  }, [])

  useEffect(() => {
    const timer = setInterval(() => setClockTick((value) => value + 1), 60000)
    return () => clearInterval(timer)
  }, [])

  const toggleTheme = useCallback(() => {
    setTheme((previous) => {
      const next = previous === 'dark' ? 'light' : 'dark'
      hasExplicitThemeRef.current = true
      try {
        localStorage.setItem('ss:theme', next)
      } catch {
        // Local storage is optional.
      }
      return next
    })
  }, [])

  const openSettings = useCallback((tab = 'substack') => {
    setSettingsTab(tab)
    setShowSettings(true)
  }, [])

  const busyRef = useRef(false)
  const refreshingRef = useRef(false)
  const dirtyRef = useRef(false)
  const articleRef = useRef(null)
  const saveTimerRef = useRef(null)
  const saveChainRef = useRef(Promise.resolve())

  useEffect(() => {
    articleRef.current = article
  }, [article])

  const pushToast = useCallback((type, message, duration) => {
    const id = `${Date.now()}-${Math.random().toString(16).slice(2, 7)}`
    setToasts((previous) => {
      const withoutDuplicate = previous.filter((toast) => toast.message !== message)
      return [...withoutDuplicate.slice(-2), { id, type, message }]
    })
    const ms = duration ?? (type === 'error' ? 10000 : type === 'warning' ? 8000 : 4000)
    setTimeout(() => {
      setToasts((previous) => previous.filter((toast) => toast.id !== id))
    }, ms)
  }, [])

  const dismissToast = useCallback((id) => {
    setToasts((previous) => previous.filter((toast) => toast.id !== id))
  }, [])

  useEffect(() => {
    let cancelled = false
    async function boot() {
      try {
        const [loadedSettings, info, list] = await Promise.all([
          api.getSettings(),
          api.appInfo(),
          api.listArticles()
        ])
        if (cancelled) return
        setSettings(loadedSettings)
        setAppInfo(info)
        setArticles(list)
        if (list.length) {
          setActiveId(list[0].id)
          setArticle(list[0])
          setLastSavedAt(list[0].updatedAt ? new Date(list[0].updatedAt) : new Date())
        }
      } catch (error) {
        if (!cancelled) {
          setSettings({ connected: false })
          pushToast('error', `No se pudo cargar la biblioteca: ${error.message}`)
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    boot()
    return () => {
      cancelled = true
    }
  }, [pushToast])

  const syncListWithArticle = useCallback((value) => {
    if (!value || !value.id) return
    setArticles((previous) => {
      const exists = previous.some((item) => item.id === value.id)
      if (!exists) return [value, ...previous]
      return previous.map((item) => (item.id === value.id ? { ...item, ...value } : item))
    })
  }, [])

  const persistTarget = useCallback(
    async (target) => {
      const run = saveChainRef.current.catch(() => {}).then(() => api.saveArticle(target))
      saveChainRef.current = run.catch(() => {})
      await run
      setLastSavedAt(new Date())
      syncListWithArticle(target)
    },
    [syncListWithArticle]
  )

  useEffect(() => {
    if (!article || !dirtyRef.current) return
    setSaveState('dirty')
    const target = article
    clearTimeout(saveTimerRef.current)
    saveTimerRef.current = setTimeout(async () => {
      saveTimerRef.current = null
      try {
        setSaveState('saving')
        await persistTarget(target)
        if (articleRef.current === target) {
          dirtyRef.current = false
          setSaveState('saved')
        }
      } catch (error) {
        if (articleRef.current === target) setSaveState('dirty')
        pushToast('error', `No se pudo guardar en disco: ${error.message}`)
      }
    }, 650)
    return () => {
      clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
  }, [article, persistTarget, pushToast])

  const flushSave = useCallback(async () => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    if (!dirtyRef.current) {
      await saveChainRef.current.catch(() => {})
      return true
    }
    const target = articleRef.current
    if (!target) return true
    try {
      setSaveState('saving')
      await persistTarget(target)
      if (articleRef.current === target) {
        dirtyRef.current = false
        setSaveState('saved')
      }
      return true
    } catch (error) {
      pushToast('error', `No se pudo guardar en disco: ${error.message}`)
      return false
    }
  }, [persistTarget, pushToast])

  useEffect(() => {
    function handleBeforeUnload() {
      if (dirtyRef.current && articleRef.current) {
        api.saveArticleSync(articleRef.current)
        dirtyRef.current = false
      }
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [])

  const updateArticle = useCallback((patchOrUpdater) => {
    dirtyRef.current = true
    setArticle((previous) => {
      if (!previous) return previous
      const patch = typeof patchOrUpdater === 'function' ? patchOrUpdater(previous) : patchOrUpdater
      return {
        ...previous,
        ...patch,
        updatedAt: new Date().toISOString(),
        rev: Number(previous.rev || 0) + 1
      }
    })
  }, [])

  const handleTitleChange = useCallback(
    (value) => {
      const autoAfter = slugify(value)
      const hasLocalConflict = Boolean(
        autoAfter &&
          articles.some((item) => item.id !== activeId && item.slug === autoAfter)
      )
      updateArticle((previous) => {
        const autoBefore = slugify(previous.title)
        const shouldUpdateSlug = !previous.slug || previous.slug === autoBefore
        return {
          title: value,
          ...(shouldUpdateSlug
            ? { slug: autoAfter, slugConflict: hasLocalConflict }
            : {})
        }
      })
    },
    [activeId, articles, updateArticle]
  )

  const handleSlugChange = useCallback(
    (value) => {
      const slug = String(value || '')
        .toLowerCase()
        .replace(/\s+/g, '-')
        .replace(/[^a-z0-9-]/g, '')
      const hasLocalConflict = Boolean(
        slug && articles.some((item) => item.id !== activeId && item.slug === slug)
      )
      updateArticle({ slug, slugConflict: hasLocalConflict })
    },
    [activeId, articles, updateArticle]
  )

  const handleViewModeChange = useCallback((mode) => {
    setViewMode(mode)
    try {
      localStorage.setItem('ss:viewMode', mode)
    } catch {
      // Local storage is optional.
    }
  }, [])

  const handleNew = useCallback(async () => {
    const saved = await flushSave()
    if (!saved) return
    const now = new Date().toISOString()
    const fresh = {
      id: uuid(),
      title: '',
      subtitle: '',
      slug: '',
      markdown: '',
      coverPath: '',
      coverUrl: '',
      substackId: null,
      substackPublicationUrl: '',
      remoteUpdatedAt: '',
      status: 'local',
      publishedUrl: '',
      editUrl: '',
      publishedAt: null,
      hasUnpublishedChanges: false,
      slugConflict: false,
      syncedFingerprint: '',
      createdAt: now,
      updatedAt: now,
      rev: 1
    }
    try {
      await api.saveArticle(fresh)
    } catch (error) {
      pushToast('error', `No se pudo crear el artículo: ${error.message}`)
      return
    }
    dirtyRef.current = false
    setArticles((previous) => [fresh, ...previous])
    setActiveId(fresh.id)
    setArticle(fresh)
    setLastSavedAt(new Date(now))
    setSaveState('saved')
  }, [flushSave, pushToast])

  const handleSelect = useCallback(
    async (id) => {
      if (id === activeId) return
      const saved = await flushSave()
      if (!saved) return
      let latestList = articles
      try {
        latestList = await api.listArticles()
        setArticles(latestList)
      } catch {
        // Si falla la lectura, usamos la lista en memoria.
      }
      const found = latestList.find((item) => item.id === id) || articles.find((item) => item.id === id)
      if (!found) return
      dirtyRef.current = false
      setActiveId(id)
      setArticle(found)
      setLastSavedAt(found.updatedAt ? new Date(found.updatedAt) : null)
      setSaveState('saved')
    },
    [activeId, articles, flushSave]
  )

  const confirmDelete = useCallback(async () => {
    const target = articleToDelete
    setArticleToDelete(null)
    if (!target) return
    try {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current)
        saveTimerRef.current = null
      }
      // Esperamos a que terminen los guardados en vuelo antes de borrar para
      // que una escritura antigua no pueda resucitar el archivo.
      await saveChainRef.current.catch(() => {})
      await api.deleteArticle(target.id)
      let remaining
      try {
        remaining = await api.listArticles()
      } catch {
        remaining = articles.filter((item) => item.id !== target.id)
      }
      setArticles(remaining)
      if (activeId === target.id) {
        dirtyRef.current = false
        const next = remaining[0] || null
        setActiveId(next ? next.id : null)
        setArticle(next)
        setLastSavedAt(next && next.updatedAt ? new Date(next.updatedAt) : null)
        setSaveState('saved')
      }
      pushToast('info', 'Artículo eliminado de este equipo.')
    } catch (error) {
      pushToast('error', `No se pudo eliminar: ${error.message}`)
    }
  }, [activeId, articleToDelete, articles, pushToast])

  const openExternal = useCallback(
    async (url) => {
      try {
        await api.openExternal(url)
      } catch (error) {
        pushToast('error', error.message || 'No se pudo abrir el enlace.')
      }
    },
    [pushToast]
  )

  const openPublishDialog = useCallback(() => {
    if (!article) return
    if (!settings?.connected) {
      openSettings('substack')
      pushToast('info', 'Conecta tu publicación de Substack antes de publicar.')
      return
    }
    if (!String(article.title || '').trim()) {
      pushToast('warning', 'Pon un título al artículo antes de publicar.')
      return
    }
    if (article.slugConflict) {
      pushToast(
        'warning',
        'El slug actual está en uso en otra entrada. Cámbialo en «Opciones de publicación» antes de publicar.'
      )
      return
    }
    setPublishDialog({ mode: article.status === 'published' ? 'update' : 'publish' })
  }, [article, settings, pushToast])

  const requestRestoreBackup = useCallback(async () => {
    const current = articleRef.current
    if (!current) return
    try {
      const backup = await api.latestBackup(current.id)
      if (!backup) {
        pushToast('info', 'No hay copias de seguridad para este artículo.')
        return
      }
      setRestoreBackup({ ...backup, targetId: current.id })
    } catch (error) {
      pushToast('error', error.message || 'No se pudieron leer las copias de seguridad.')
    }
  }, [pushToast])

  const confirmRestoreBackup = useCallback(async () => {
    const entry = restoreBackup
    setRestoreBackup(null)
    if (!entry) return
    const current = articleRef.current
    if (!current || current.id !== entry.targetId) return
    try {
      await api.backupArticle(current)
    } catch {
      // La copia del estado actual es best-effort.
    }
    const restoredSlug = String(entry.article?.slug || '')
    const restoredSlugConflict = Boolean(
      restoredSlug && articles.some((item) => item.id !== current.id && item.slug === restoredSlug)
    )
    updateArticle({
      title: String(entry.article?.title || ''),
      subtitle: String(entry.article?.subtitle || ''),
      slug: restoredSlug,
      markdown: String(entry.article?.markdown || ''),
      coverPath: String(entry.article?.coverPath || ''),
      coverUrl: String(entry.article?.coverUrl || ''),
      slugConflict: restoredSlugConflict
    })
    pushToast('success', 'Copia de seguridad restaurada. Revisa el artículo antes de guardar o publicar.')
  }, [restoreBackup, pushToast, updateArticle, articles])

  const anyModalOpen = Boolean(
    showSettings ||
      showTranslate ||
      showMastodon ||
      publishDialog ||
      articleToDelete ||
      restoreBackup ||
      conflictDialog
  )

  useEffect(() => {
    function handleShortcut(event) {
      const modifier = event.ctrlKey || event.metaKey
      if (!modifier || !event.shiftKey || event.altKey) return
      if (anyModalOpen) return
      const key = event.key.toLowerCase()
      if (key === 'n') {
        event.preventDefault()
        if (!busyRef.current) handleNew()
      } else if (key === 'l') {
        event.preventDefault()
        toggleTheme()
      } else if (key === 'p') {
        event.preventDefault()
        if (!busyRef.current) openPublishDialog()
      }
    }
    window.addEventListener('keydown', handleShortcut)
    return () => window.removeEventListener('keydown', handleShortcut)
  }, [anyModalOpen, handleNew, toggleTheme, openPublishDialog])

  const handlePush = useCallback(
    async ({ publish = false, sendEmail = false, force = false } = {}) => {
      if (busyRef.current || refreshingRef.current) return
      const initial = articleRef.current
      if (!initial) return
      if (!settings?.connected) {
        openSettings('substack')
        pushToast('info', 'Conecta tu publicación de Substack para continuar.')
        return
      }
      if (!String(initial.title || '').trim()) {
        pushToast('warning', 'Pon un título al artículo antes de guardarlo en Substack.')
        return
      }
      busyRef.current = true
      setPublishDialog(null)
      setConflictDialog(null)
      setBusy(publish ? 'publish' : 'draft')
      const savedLocally = await flushSave()
      if (!savedLocally) {
        busyRef.current = false
        setBusy(null)
        return
      }
      const snapshot = articleRef.current || initial
      const applyRemoteUpdates = (updates) => {
        if (!updates || typeof updates !== 'object') return
        const current = articleRef.current
        const stillActive = Boolean(current && current.id === snapshot.id)
        if (stillActive) {
          const stillSame = current === snapshot
          setArticle((previous) =>
            previous && previous.id === snapshot.id ? { ...previous, ...updates } : previous
          )
          setArticles((previous) =>
            previous.map((item) =>
              item.id === snapshot.id ? { ...item, ...updates } : item
            )
          )
          if (stillSame) {
            dirtyRef.current = false
            setSaveState('saved')
            setLastSavedAt(new Date())
          } else {
            dirtyRef.current = true
            setSaveState('dirty')
          }
        } else {
          setArticles((previous) =>
            previous.map((item) =>
              item.id === snapshot.id ? { ...item, ...updates } : item
            )
          )
        }
      }
      try {
        const result = await api.pushArticle({ article: snapshot, publish, sendEmail, force })
        applyRemoteUpdates(result.updates)
        pushToast('success', result.message)
        for (const warning of result.warnings || []) {
          pushToast('warning', warning, 11000)
        }
      } catch (error) {
        if (error.code === 'REMOTE_CONFLICT') {
          setConflictDialog({ publish, sendEmail })
        } else {
          if (error.partial && typeof error.partial === 'object') {
            applyRemoteUpdates(error.partial)
          }
          pushToast('error', error.message || 'No se pudo conectar con Substack.', 12000)
          if (error.code === 'AUTH' || error.code === 'NOT_CONNECTED') openSettings('substack')
        }
      } finally {
        busyRef.current = false
        setBusy(null)
      }
    },
    [flushSave, pushToast, settings]
  )

  const handleRefresh = useCallback(async () => {
    const current = articleRef.current
    if (!current || refreshingRef.current || busyRef.current) return
    if (!settings?.connected) {
      openSettings('substack')
      pushToast('info', 'Conecta tu publicación de Substack para comprobar el estado.')
      return
    }
    if (!current.substackId) {
      pushToast('info', 'Guarda primero un borrador en Substack para poder comprobar su estado.')
      return
    }
    refreshingRef.current = true
    setRefreshing(true)
    try {
      const saved = await flushSave()
      if (!saved) return
      const target = articleRef.current || current
      const result = await api.refreshArticle({ article: target })
      if (articleRef.current && articleRef.current.id === target.id) {
        setArticle((previous) =>
          previous && previous.id === target.id ? { ...previous, ...result.updates } : previous
        )
      }
      setArticles((previous) =>
        previous.map((item) => (item.id === target.id ? { ...item, ...result.updates } : item))
      )
      pushToast(
        'success',
        result.updates.status === 'published'
          ? 'Estado actualizado: publicado en Substack.'
          : 'Estado actualizado: borrador en Substack.',
        3000
      )
    } catch (error) {
      pushToast('error', error.message || 'No se pudo comprobar el estado en Substack.', 10000)
      if (error.code === 'AUTH' || error.code === 'NOT_CONNECTED') openSettings('substack')
    } finally {
      refreshingRef.current = false
      setRefreshing(false)
    }
  }, [flushSave, pushToast, settings])

  const handleConnected = useCallback(
    (next) => {
      setSettings(next)
      setShowSettings(false)
      pushToast('success', `Conectado a ${next.publicationName || 'tu publicación de Substack'}.`)
    },
    [pushToast]
  )

  const handleDisconnected = useCallback(
    (next) => {
      setSettings(next)
      pushToast('info', 'Sesión de Substack desconectada. Puedes seguir escribiendo en local.')
    },
    [pushToast]
  )

  const handleSettingsChange = useCallback((next) => {
    setSettings(next)
  }, [])

  const handleMastodonPosted = useCallback((articleId, result) => {
    const updates = result && result.updates ? result.updates : {}
    setArticle((previous) =>
      previous && previous.id === articleId ? { ...previous, ...updates } : previous
    )
    setArticles((previous) =>
      previous.map((item) => (item.id === articleId ? { ...item, ...updates } : item))
    )
  }, [])

  const handleTranslationApplied = useCallback(
    async (translated, meta) => {
      const current = articleRef.current
      if (!current) throw new Error('No hay ningún artículo activo.')
      if (meta.mode === 'copy') {
        const saved = await flushSave()
        if (!saved) throw new Error('No se pudo guardar el artículo actual antes de crear la copia.')
        const now = new Date().toISOString()
        const copyTitle = meta.translateMeta ? translated.title : current.title
        const copySubtitle = meta.translateMeta ? translated.subtitle : current.subtitle
        const originalSlug = slugify(current.slug || current.title || '')
        let baseSlug = slugify(copyTitle || current.title || 'articulo') || 'articulo'
        if (baseSlug === originalSlug || baseSlug === slugify(current.title || '')) {
          const suffix = String(meta.targetLang || '').toLowerCase().replace(/[^a-z0-9]+/g, '-')
          baseSlug = `${baseSlug}-${suffix}`.replace(/-+$/g, '')
        }
        const copyHasSlugConflict = articles.some(
          (item) => item.id !== current.id && item.slug === baseSlug
        )
        const fresh = {
          id: uuid(),
          title: String(copyTitle || ''),
          subtitle: String(copySubtitle || ''),
          slug: baseSlug,
          markdown: translated.markdown,
          coverPath: current.coverPath || '',
          coverUrl: '',
          substackId: null,
          substackPublicationUrl: '',
          remoteUpdatedAt: '',
          status: 'local',
          publishedUrl: '',
          editUrl: '',
          publishedAt: null,
          hasUnpublishedChanges: false,
          slugConflict: copyHasSlugConflict,
          syncedFingerprint: '',
          createdAt: now,
          updatedAt: now,
          rev: 1
        }
        try {
          await api.saveArticle(fresh)
        } catch (error) {
          throw new Error(`No se pudo guardar el artículo nuevo: ${error.message}`)
        }
        dirtyRef.current = false
        setArticles((previous) => [fresh, ...previous])
        setActiveId(fresh.id)
        setArticle(fresh)
        setLastSavedAt(new Date(now))
        setSaveState('saved')
        pushToast('success', `Traducción creada como artículo nuevo (${meta.targetLabel || meta.targetLang}).`)
        return
      }

      let backup
      try {
        backup = await api.backupArticle(current)
      } catch (error) {
        throw new Error(
          `No se aplicó la traducción porque no se pudo crear la copia de seguridad: ${error.message}`
        )
      }
      const previousTitle = String(current.title || '')
      const wasAutoSlug = !current.slug || current.slug === slugify(previousTitle)
      const canAutoSlug =
        meta.translateMeta &&
        !current.substackId &&
        (current.status || 'local') === 'local' &&
        wasAutoSlug
      const candidateSlug = canAutoSlug ? slugify(translated.title || '') : ''
      const candidateConflict = Boolean(
        candidateSlug &&
          articles.some((item) => item.id !== current.id && item.slug === candidateSlug)
      )
      const slugUpdate =
        candidateSlug && candidateSlug !== current.slug
          ? { slug: candidateSlug, slugConflict: candidateConflict }
          : {}
      updateArticle((previous) => ({
        title: meta.translateMeta ? translated.title : previous.title,
        subtitle: meta.translateMeta ? translated.subtitle : previous.subtitle,
        markdown: translated.markdown,
        ...slugUpdate
      }))
      pushToast(
        'success',
        `Artículo traducido a ${meta.targetLabel || meta.targetLang}. Copia previa guardada en backups/${backup.fileName}.`,
        6500
      )
    },
    [articles, flushSave, pushToast, updateArticle]
  )

  if (loading) {
    return (
      <div className="splash">
        <div className="splash-mark">
          <FeatherIcon width={28} height={28} />
        </div>
        <span>Cargando Substack Studio…</span>
      </div>
    )
  }

  const status = article?.status || 'local'
  const isPublished = status === 'published'
  const connected = Boolean(settings?.connected)
  const hasLocalChanges = Boolean(
    article &&
      status !== 'local' &&
      article.syncedFingerprint &&
      !matchesStoredFingerprint(article, article.syncedFingerprint)
  )

  return (
    <div className="app">
      <Sidebar
        settings={settings}
        articles={articles}
        activeId={activeId}
        currentArticle={article}
        onSelect={handleSelect}
        onNew={handleNew}
        onDelete={setArticleToDelete}
        onOpenSettings={() => openSettings('substack')}
        search={search}
        onSearchChange={setSearch}
        theme={theme}
        onToggleTheme={toggleTheme}
      />

      <main className="workspace">
        {article ? (
          <>
            <header className="topbar">
              <div className="topbar-left">
                <span className={`status-badge ${status}`}>{STATUS_LABELS[status] || STATUS_LABELS.local}</span>
                <span className="topbar-meta">Editado {formatRelative(article.updatedAt)}</span>
                {hasLocalChanges ? (
                  <span className="sync-chip">Cambios sin sincronizar</span>
                ) : isPublished && article.hasUnpublishedChanges ? (
                  <span className="sync-chip">Cambios sin publicar</span>
                ) : null}
                {!connected ? (
                  <button type="button" className="connect-pill" onClick={() => openSettings('substack')}>
                    Conectar Substack
                  </button>
                ) : null}
              </div>
              <div className="topbar-actions">
                {article.editUrl ? (
                  <button
                    type="button"
                    className="ghost-btn"
                    title="Abrir en Substack"
                    onClick={() => openExternal(article.editUrl)}
                  >
                    <ExternalIcon width={15} height={15} />
                    <span>Substack</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  className="secondary-btn"
                  onClick={() => handlePush({ publish: false })}
                  disabled={Boolean(busy) || refreshing}
                  title="Guarda una copia en Substack como borrador (no visible en la web)"
                >
                  {busy === 'draft' ? 'Guardando…' : 'Guardar borrador'}
                </button>
                <button
                  type="button"
                  className="primary-btn"
                  onClick={openPublishDialog}
                  disabled={Boolean(busy) || refreshing}
                >
                  {busy === 'publish'
                    ? isPublished
                      ? 'Actualizando…'
                      : 'Publicando…'
                    : isPublished
                      ? 'Actualizar publicado'
                      : 'Publicar'}
                </button>
              </div>
            </header>

            <Editor
              article={article}
              settings={settings}
              connected={connected}
              saveState={saveState}
              lastSavedAt={lastSavedAt}
              viewMode={viewMode}
              onViewModeChange={handleViewModeChange}
              onChange={updateArticle}
              onTitleChange={handleTitleChange}
              onSlugChange={handleSlugChange}
              onNotify={pushToast}
              onOpenExternal={openExternal}
              onFlush={flushSave}
              onRefresh={handleRefresh}
              refreshing={refreshing}
              hasLocalChanges={hasLocalChanges}
              onOpenTranslate={() => setShowTranslate(true)}
              onOpenMastodon={() => setShowMastodon(true)}
              onRestoreBackup={requestRestoreBackup}
              busy={Boolean(busy)}
            />
          </>
        ) : (
          <EmptyWorkspace
            onNew={handleNew}
            onOpenSettings={() => openSettings('substack')}
            connected={connected}
          />
        )}
      </main>

      {showSettings && settings ? (
        <SettingsModal
          settings={settings}
          appInfo={appInfo}
          initialTab={settingsTab}
          onClose={() => setShowSettings(false)}
          onConnected={handleConnected}
          onDisconnected={handleDisconnected}
          onSettingsChange={handleSettingsChange}
          onOpenExternal={openExternal}
        />
      ) : null}

      {showTranslate && article && settings ? (
        <TranslateModal
          article={article}
          settings={settings}
          onClose={() => setShowTranslate(false)}
          onApply={handleTranslationApplied}
          onOpenSettings={() => {
            setShowTranslate(false)
            openSettings('deepl')
          }}
        />
      ) : null}

      {showMastodon && article && settings ? (
        <MastodonComposeModal
          article={article}
          settings={settings}
          onClose={() => setShowMastodon(false)}
          onOpenSettings={() => {
            setShowMastodon(false)
            openSettings('mastodon')
          }}
          onOpenExternal={openExternal}
          onPosted={(result) => handleMastodonPosted(article.id, result)}
        />
      ) : null}

      {publishDialog && article ? (
        <PublishModal
          dialog={publishDialog}
          article={article}
          settings={settings}
          busy={Boolean(busy)}
          onCancel={() => {
            if (!busyRef.current) setPublishDialog(null)
          }}
          onConfirm={(sendEmail) => handlePush({ publish: true, sendEmail })}
        />
      ) : null}

      {articleToDelete ? (
        <Modal
          title="Eliminar artículo"
          onClose={() => setArticleToDelete(null)}
          width={470}
          footer={
            <>
              <button type="button" className="secondary-btn" onClick={() => setArticleToDelete(null)}>
                Cancelar
              </button>
              <button type="button" className="danger-btn" onClick={confirmDelete}>
                Eliminar
              </button>
            </>
          }
        >
          <p className="confirm-copy">
            Se eliminará <strong>{String(articleToDelete.title || '').trim() || 'Sin título'}</strong> de este
            equipo.
            {articleToDelete.substackId
              ? ' La entrada en Substack no se borra: solo se elimina la copia local.'
              : ' Esta acción no se puede deshacer.'}
          </p>
        </Modal>
      ) : null}

      {restoreBackup ? (
        <Modal
          title="Restaurar copia de seguridad"
          onClose={() => setRestoreBackup(null)}
          width={470}
          footer={
            <>
              <button type="button" className="secondary-btn" onClick={() => setRestoreBackup(null)}>
                Cancelar
              </button>
              <button type="button" className="primary-btn" onClick={confirmRestoreBackup}>
                Restaurar
              </button>
            </>
          }
        >
          <p className="confirm-copy">
            Se restaurará el contenido de{' '}
            <strong>{String(restoreBackup.article?.title || '').trim() || 'Sin título'}</strong> tal como
            estaba {formatRelative(restoreBackup.backedUpAt)}. Antes se guardará una copia del estado actual.
          </p>
        </Modal>
      ) : null}

      {conflictDialog ? (
        <Modal
          title="La entrada cambió en Substack"
          onClose={() => setConflictDialog(null)}
          width={500}
          footer={
            <>
              <button
                type="button"
                className="secondary-btn"
                onClick={() => setConflictDialog(null)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="danger-btn"
                onClick={() => {
                  const options = conflictDialog
                  setConflictDialog(null)
                  handlePush({ ...options, force: true })
                }}
              >
                Sobrescribir con la versión local
              </button>
            </>
          }
        >
          <p className="confirm-copy">
            Esta entrada tiene cambios guardados en Substack desde la última sincronización. Si
            continúas, el contenido remoto se reemplazará por la versión local de este editor.
          </p>
          <p className="confirm-copy muted">
            También puedes cerrar este aviso, abrir la entrada en Substack con el botón «Substack» y
            revisar allí los cambios antes de decidir.
          </p>
        </Modal>
      ) : null}

      <Toasts toasts={toasts} onDismiss={dismissToast} />
    </div>
  )
}

const { app, BrowserWindow, Menu, ipcMain, shell, protocol, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const store = require('./store.cjs');
const settings = require('./settings.cjs');
const api = require('./api.cjs');
const deepl = require('./deepl.cjs');
const mastodon = require('./mastodon.cjs');
const { migrateLegacyUserData } = require('./user-data.cjs');
const { fingerprintArticle } = require('./fingerprint.cjs');
const { slugify, isValidSlug, findLocalImageReferences } = require('./markdown.cjs');
const { buildArticlePlan, estimatePlanCharacters, translateArticleWith } = require('./translate.cjs');

const isDev = process.argv.includes('--dev');
let mainWindow = null;

const MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp'
};

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'writefreely-local',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true }
  }
]);

const userDataMigration = migrateLegacyUserData(app);
if (userDataMigration.error) {
  console.error('No se pudo migrar los datos de Substack Studio.', userDataMigration.error);
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
}

function lockDownSession(targetSession) {
  if (!targetSession) return;
  try {
    targetSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
      callback(false);
    });
  } catch {}
  try {
    targetSession.setPermissionCheckHandler(() => false);
  } catch {}
}

function resolveAssetRef(reference) {
  let value = String(reference || '').trim();
  if (!value) return null;
  try {
    value = decodeURIComponent(value.replace(/^file:\/\//i, ''));
  } catch {
    // Keep the raw value.
  }
  const candidate = path.resolve(store.mediaRoot(), value);
  const assetsRoot = path.resolve(store.assetsDir());
  if (candidate !== assetsRoot && !candidate.startsWith(assetsRoot + path.sep)) {
    return null;
  }
  try {
    const realRoot = fs.realpathSync(assetsRoot);
    const realCandidate = fs.realpathSync(candidate);
    if (realCandidate !== realRoot && !realCandidate.startsWith(realRoot + path.sep)) {
      return null;
    }
    return realCandidate;
  } catch {
    return null;
  }
}

function fileExists(filePath) {
  try {
    return Boolean(filePath) && fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function publicationOrigin(settingsForApi) {
  try {
    return new URL(settingsForApi.instanceUrl).origin;
  } catch {
    return String(settingsForApi.instanceUrl || '');
  }
}

function buildPostUrl(settingsForApi, postId, slug) {
  const base = publicationOrigin(settingsForApi);
  const alias = settingsForApi.collectionAlias
    ? String(settingsForApi.collectionAlias).trim()
    : '';
  if (alias && slug) return `${base}/${alias}/${slug}`;
  return postId ? `${base}/${postId}.md` : '';
}

function writeFreelyFingerprint(article) {
  const subtitle = String(article && article.subtitle ? article.subtitle : '').trim();
  const markdown = String(article && article.markdown ? article.markdown : '');
  const body = subtitle ? `${subtitle}\n\n${markdown}` : markdown;
  return fingerprintArticle({
    title: String(article && article.title ? article.title : ''),
    subtitle: '',
    markdown: body,
    slug: String(article && article.slug ? article.slug : '')
  });
}

function remoteWriteFreelyFingerprint(remote) {
  if (!remote || typeof remote !== 'object') return '';
  return fingerprintArticle({
    title: String(remote.title || ''),
    subtitle: '',
    markdown: String(remote.body || ''),
    slug: String(remote.slug || '')
  });
}

function linkedPublicationOrigin(article) {
  if (article && article.writeFreelyPublicationUrl) {
    return String(article.writeFreelyPublicationUrl);
  }
  for (const candidate of [article && article.editUrl, article && article.publishedUrl]) {
    if (!candidate) continue;
    try {
      return new URL(candidate).origin;
    } catch {
      // Probamos con la siguiente URL.
    }
  }
  return '';
}

function remoteRevision(remote) {
  if (!remote || typeof remote !== 'object') return '';
  for (const key of ['updated', 'updated_at', 'updatedAt', 'last_updated_at']) {
    const value = remote[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

async function recoverAfterFailure(settingsForApi, article, postId, error) {
  const partial = {
    writeFreelyId: postId,
    writeFreelyPublicationUrl: publicationOrigin(settingsForApi)
  };
  let remote = null;
  try {
    remote = await api.getPost(settingsForApi, postId);
  } catch {
    remote = null;
  }
  if (remote) {
    partial.status = 'published';
    if (remote.slug) partial.slug = remote.slug;
    const remoteUrl =
      remote.url || buildPostUrl(settingsForApi, postId, remote.slug || article.slug || '');
    partial.editUrl = remoteUrl || article.editUrl || '';
    partial.publishedUrl = remoteUrl || article.publishedUrl || '';
    partial.publishedAt = remote.created || article.publishedAt || null;
    const rev = remoteRevision(remote);
    if (rev) partial.remoteUpdatedAt = rev;
    partial.writeFreelyFingerprint = remoteWriteFreelyFingerprint(remote);
  }
  try {
    store.updateArticleFields(article.id, partial);
  } catch {
    // Si el artículo aún no está en disco, el renderer guardará las actualizaciones parciales.
  }
  if (error && typeof error === 'object') error.partial = partial;
}

async function pushArticle(article, options = {}) {
  const force = Boolean(options.force);
  const settingsForApi = settings.requireApiSettings();
  const warnings = [];
  const currentPublication = publicationOrigin(settingsForApi);
  const linkedPublication = linkedPublicationOrigin(article);

  const title = String(article.title || '').trim() || 'Sin título';
  const subtitle = String(article.subtitle || '').trim();
  const markdown = String(article.markdown || '');
  const localImages = findLocalImageReferences(markdown);
  if (localImages.length) {
    throw new api.WriteFreelyError(
      `WriteFreely requiere URLs públicas para las imágenes. Reemplaza estas referencias locales antes de publicar: ${localImages.slice(0, 4).join(', ')}`,
      { code: 'LOCAL_MEDIA' }
    );
  }
  const payload = {
    title,
    body: subtitle ? `${subtitle}\n\n${markdown}` : markdown,
    slug: isValidSlug(article.slug || '') ? article.slug : slugify(article.slug || title)
  };

  let postId = article.writeFreelyId ? String(article.writeFreelyId) : '';
  if (postId && linkedPublication && linkedPublication !== currentPublication) {
    postId = '';
    warnings.push(
      'Este artículo estaba enlazado a otra instancia de WriteFreely; se creará una entrada nueva.'
    );
  }
  let created = false;
  let remoteBefore = null;
  let remoteUrl = '';
  let remoteSlug = '';

  try {
    if (!postId) {
      const response = await api.createPost(settingsForApi, payload);
      postId = String(response.id || '');
      if (!postId) {
        throw new api.WriteFreelyError('WriteFreely creó la entrada pero no devolvió su id.', {
          code: 'UNEXPECTED'
        });
      }
      created = true;
      remoteUrl = String(response.url || '');
      remoteSlug = String(response.slug || '');
      try {
        store.updateArticleFields(article.id, {
          writeFreelyId: postId,
          writeFreelyPublicationUrl: currentPublication,
          editUrl: response.url || '',
          publishedUrl: response.url || ''
        });
      } catch {
        // El renderer guardará las actualizaciones parciales.
      }
    } else {
      try {
        remoteBefore = await api.getPost(settingsForApi, postId);
      } catch {
        remoteBefore = null;
      }
      const remoteRev = remoteRevision(remoteBefore);
      const remoteFingerprint = remoteWriteFreelyFingerprint(remoteBefore);
      const remoteChanged =
        (remoteRev &&
          article.remoteUpdatedAt &&
          String(article.remoteUpdatedAt) !== remoteRev) ||
        (remoteFingerprint &&
          article.writeFreelyFingerprint &&
          remoteFingerprint !== article.writeFreelyFingerprint);
      if (!force && remoteChanged) {
        throw new api.WriteFreelyError(
          'La entrada cambió en WriteFreely desde la última sincronización. Para no perder cambios remotos no se ha sobrescrito; puedes revisarla o forzar la sobrescritura.',
          { code: 'REMOTE_CONFLICT', status: 409 }
        );
      }
      const response = await api.updatePost(settingsForApi, postId, payload);
      remoteUrl = String(response.url || '');
      remoteSlug = String(response.slug || '');
    }

    let fresh = null;
    try {
      fresh = await api.getPost(settingsForApi, postId);
    } catch {
      fresh = null;
    }

    const actualSlug = (fresh && fresh.slug) || remoteSlug || payload.slug || article.slug || '';
    remoteUrl =
      (fresh && fresh.url) ||
      remoteUrl ||
      buildPostUrl(settingsForApi, postId, actualSlug);
    if (actualSlug && actualSlug !== payload.slug) {
      warnings.push(
        `WriteFreely asignó el slug «${actualSlug}» en lugar de «${payload.slug}».`
      );
    }
    const now = new Date().toISOString();
    const updates = {
      writeFreelyId: postId,
      writeFreelyPublicationUrl: currentPublication,
      remoteUpdatedAt: remoteRevision(fresh) || remoteRevision(remoteBefore) || article.remoteUpdatedAt || '',
      status: 'published',
      slug: actualSlug,
      editUrl: remoteUrl,
      publishedUrl: remoteUrl,
      publishedAt: (fresh && fresh.created) || article.publishedAt || null,
      writeFreelyFingerprint: writeFreelyFingerprint(article),
      slugConflict: false,
      lastSyncedAt: now
    };
    updates.syncedFingerprint = fingerprintArticle({ ...article, ...updates });

    try {
      store.updateArticleFields(article.id, updates);
    } catch {
      // The renderer will persist the returned updates with its next autosave.
    }

    const message = created
      ? 'Publicado en WriteFreely.'
      : 'Publicación actualizada en WriteFreely.';
    return { updates, warnings, created, postId, message };
  } catch (error) {
    if (postId && (!error || error.code !== 'REMOTE_CONFLICT')) {
      await recoverAfterFailure(settingsForApi, article, postId, error);
    }
    if (error && error.code === 'SLUG_CONFLICT') {
      const partial = { ...(error.partial || {}), slugConflict: true };
      try {
        store.updateArticleFields(article.id, partial);
      } catch {
        // El renderer guardará el conflicto si el artículo aún no está en disco.
      }
      error.partial = partial;
    }
    throw error;
  }
}

const activeTranslationJobs = new Map();

function baseLanguage(code) {
  return String(code || '').trim().toUpperCase().split('-')[0];
}

function cancelTranslation(jobId) {
  if (typeof jobId !== 'string' || !jobId) return { cancelled: false };
  const controller = activeTranslationJobs.get(jobId);
  if (!controller) return { cancelled: false };
  controller.abort();
  return { cancelled: true };
}

async function translateArticle(article, options = {}) {
  if (!article || typeof article !== 'object') {
    throw new Error('Artículo no válido.');
  }
  const key = settings.getDeepLKey();
  const targetLang = String(options.targetLang || '').trim().toUpperCase();
  const sourceLang = options.sourceLang ? String(options.sourceLang).trim().toUpperCase() : '';
  const translateMeta = options.translateMeta !== false;
  if (!targetLang) {
    throw new deepl.DeepLError('Selecciona un idioma de destino.', { code: 'BAD_LANGUAGE' });
  }
  if (sourceLang && baseLanguage(sourceLang) === baseLanguage(targetLang)) {
    throw new deepl.DeepLError('El idioma original y el idioma de destino son el mismo.', {
      code: 'SAME_LANGUAGE'
    });
  }
  const formality = options.formality ? String(options.formality).trim() : '';
  if (formality && !deepl.VALID_FORMALITIES.has(formality)) {
    throw new deepl.DeepLError('La opción de tono de DeepL no es válida.', { code: 'BAD_REQUEST' });
  }
  const context = options.context ? String(options.context).trim().slice(0, 10000) : '';

  const jobId = typeof options.jobId === 'string' && options.jobId ? options.jobId : null;
  const controller = new AbortController();
  if (jobId) activeTranslationJobs.set(jobId, controller);
  const ensureNotAborted = () => {
    if (controller.signal.aborted) {
      throw new deepl.DeepLError('Traducción cancelada.', { code: 'ABORTED' });
    }
  };

  try {
    ensureNotAborted();
    const plan = buildArticlePlan(article, { translateMeta });
    if (!plan.units.length) {
      throw new deepl.DeepLError('Este artículo no tiene texto que se pueda traducir.', {
        code: 'EMPTY'
      });
    }

    let usageInfo = null;
    try {
      usageInfo = await settings.getDeepLUsage(controller.signal);
    } catch (error) {
      if (controller.signal.aborted) {
        throw new deepl.DeepLError('Traducción cancelada.', { code: 'ABORTED' });
      }
      // Si no se puede consultar el saldo, seguimos: DeepL avisará si se agota la cuota.
      usageInfo = null;
    }
    ensureNotAborted();

    const estimate = estimatePlanCharacters(plan);
    if (usageInfo && usageInfo.usage.characterLimit > 0) {
      const remaining = usageInfo.usage.characterLimit - usageInfo.usage.characterCount;
      // La estimación no es exacta (DeepL omite etiquetas y cuenta de otra forma):
      // solo bloqueamos cuando el saldo queda claramente por debajo de lo necesario.
      if (remaining < Math.floor(estimate * 0.85)) {
        throw new deepl.DeepLError(
          `El texto podría necesitar aproximadamente ${estimate.toLocaleString('es-ES')} caracteres y a tu plan de DeepL le quedan ${Math.max(0, remaining).toLocaleString('es-ES')}. Amplía el plan o reduce el texto.`,
          { code: 'QUOTA_PREFLIGHT' }
        );
      }
    }

    let detectedSourceLanguage = null;
    const result = await translateArticleWith(
      article,
      async (xmlTexts, opts) => {
        ensureNotAborted();
        const detailed = await deepl.translateXmlBatchDetailed(key, xmlTexts, {
          targetLang: opts.targetLang,
          sourceLang: opts.sourceLang,
          context: opts.context,
          formality: opts.formality,
          signal: controller.signal
        });
        if (detailed.detectedSourceLanguage) {
          detectedSourceLanguage = detailed.detectedSourceLanguage;
        }
        return detailed.translations;
      },
      {
        targetLang,
        sourceLang: sourceLang || null,
        translateMeta,
        context: context || undefined,
        formality: formality || undefined,
        signal: controller.signal
      }
    );
    return {
      ...result,
      detectedSourceLanguage,
      estimatedCharacters: estimate,
      usage: usageInfo ? usageInfo.usage : null
    };
  } catch (error) {
    if (controller.signal.aborted) {
      throw new deepl.DeepLError('Traducción cancelada.', { code: 'ABORTED' });
    }
    throw error;
  } finally {
    if (jobId && activeTranslationJobs.get(jobId) === controller) {
      activeTranslationJobs.delete(jobId);
    }
  }
}

async function publishMastodonStatus(payload = {}) {
  const mastodonSettings = settings.requireMastodonSettings();
  const config = await mastodon.getInstanceConfig(mastodonSettings);
  const statusText = String(payload.text ?? '');
  const spoilerText = String(payload.spoilerText ?? '').trim();
  const visibility = String(payload.visibility || 'public');
  const coverPath = payload.coverPath ? String(payload.coverPath) : '';
  if (!statusText.trim() && !coverPath) {
    throw new mastodon.MastodonError('Escribe el texto del estado o adjunta una imagen.', {
      code: 'BAD_REQUEST'
    });
  }
  if (!mastodon.VISIBILITIES.has(visibility)) {
    throw new mastodon.MastodonError('La visibilidad seleccionada no es válida.', {
      code: 'BAD_REQUEST'
    });
  }
  const length = mastodon.weightedLength(spoilerText + statusText, config.reservedPerUrl);
  if (length > config.maxCharacters) {
    throw new mastodon.MastodonError(
      `El estado y su aviso de contenido ocupan ${length} caracteres (los enlaces cuentan como ${config.reservedPerUrl}) y tu servidor permite ${config.maxCharacters}. Acórtalo antes de publicar.`,
      { code: 'TOO_LONG' }
    );
  }

  let media = null;
  if (coverPath) {
    const filePath = resolveAssetRef(coverPath);
    if (!filePath) {
      throw new mastodon.MastodonError('No se encontró la imagen de portada para Mastodon.', {
        code: 'IMAGE_NOT_FOUND'
      });
    }
    media = await mastodon.uploadMedia(mastodonSettings, filePath, {
      description: payload.coverAlt || ''
    });
  }

  let posted;
  try {
    posted = await mastodon.postStatus(mastodonSettings, {
      status: statusText,
      visibility,
      spoilerText,
      mediaIds: media ? [media.id] : [],
      idempotencyKey: typeof payload.idempotencyKey === 'string' ? payload.idempotencyKey : ''
    });
  } catch (error) {
    if (media) {
      try {
        await mastodon.deleteMedia(mastodonSettings, media.id);
      } catch {
        // La limpieza del medio adjunto es best-effort.
      }
    }
    throw error;
  }

  const updates = {
    mastodonUrl: posted.url,
    mastodonStatusId: posted.id,
    mastodonPostedAt: posted.createdAt || new Date().toISOString()
  };
  if (payload.articleId && typeof payload.articleId === 'string') {
    try {
      store.updateArticleFields(payload.articleId, updates);
    } catch {
      // El renderer aplicará las actualizaciones aunque el artículo aún no esté en disco.
    }
  }
  return { updates, status: posted };
}

async function refreshArticle(article) {
  const settingsForApi = settings.requireApiSettings();
  const postId = article && article.writeFreelyId ? String(article.writeFreelyId) : '';
  if (!postId) {
    throw new api.WriteFreelyError('Este artículo todavía no existe en WriteFreely.', {
      code: 'NO_REMOTE'
    });
  }
  const currentPublication = publicationOrigin(settingsForApi);
  const linkedPublication = linkedPublicationOrigin(article);
  if (linkedPublication && linkedPublication !== currentPublication) {
    throw new api.WriteFreelyError(
      'Este artículo está enlazado a otra instancia de WriteFreely.',
      { code: 'PUBLICATION_MISMATCH' }
    );
  }
  const remote = await api.getPost(settingsForApi, postId);
  const liveSlug = remote.slug || article.slug || '';
  const remoteUrl =
    remote.url || buildPostUrl(settingsForApi, postId, liveSlug);
  const updates = {
    writeFreelyId: postId,
    writeFreelyPublicationUrl: currentPublication,
    remoteUpdatedAt: remoteRevision(remote) || article.remoteUpdatedAt || '',
    status: 'published',
    slug: liveSlug,
    editUrl: remoteUrl || article.editUrl || '',
    publishedUrl: remoteUrl || article.publishedUrl || '',
    publishedAt: remote.created || article.publishedAt || null,
    writeFreelyFingerprint: remoteWriteFreelyFingerprint(remote),
  };
  try {
    store.updateArticleFields(article.id, updates);
  } catch {
    // El renderer guardará las actualizaciones si el archivo aún no existe.
  }
  return {
    updates,
    remote: {
      isPublished: true,
      slug: remote.slug || '',
      title: remote.title || '',
      updatedAt: remote.updated || null
    }
  };
}

function wrap(handler) {
  return async (event, ...args) => {
    try {
      const data = await handler(event, ...args);
      return { ok: true, data };
    } catch (error) {
      return {
        ok: false,
        error: {
          message: error && error.message ? error.message : String(error),
          code: (error && error.code) || 'ERROR',
          status: (error && error.status) || null,
          partial: error && error.partial ? error.partial : undefined
        }
      };
    }
  };
}

function registerIpc() {
  ipcMain.handle('app:info', wrap(async () => ({
    version: app.getVersion(),
    dataDir: store.userDataDir(),
    articlesDir: store.articlesDir(),
    storage: settings.localStorageInfo()
  })));

  ipcMain.handle('settings:get', wrap(async () => settings.publicSettings()));
  ipcMain.handle('settings:connect', wrap(async (_event, payload) => settings.connect(payload || {})));
  ipcMain.handle('settings:disconnect', wrap(async () => settings.disconnect()));
  ipcMain.handle('settings:connectDeepL', wrap(async (_event, payload) => settings.connectDeepL(payload || {})));
  ipcMain.handle('settings:disconnectDeepL', wrap(async () => settings.disconnectDeepL()));
  ipcMain.handle('settings:connectMastodon', wrap(async (_event, payload) => settings.connectMastodon(payload || {})));
  ipcMain.handle('settings:disconnectMastodon', wrap(async () => settings.disconnectMastodon()));
  ipcMain.handle('mastodon:config', wrap(async () => mastodon.getInstanceConfig(settings.requireMastodonSettings())));
  ipcMain.handle('mastodon:publish', wrap(async (_event, payload = {}) => publishMastodonStatus(payload)));
  ipcMain.handle('deepl:usage', wrap(async () => settings.getDeepLUsage()));
  ipcMain.handle('deepl:languages', wrap(async () => settings.getDeepLLanguages()));
  ipcMain.handle('deepl:translate', wrap(async (_event, payload = {}) => {
    if (!payload.article || typeof payload.article !== 'object') {
      throw new Error('Artículo no válido.');
    }
    return translateArticle(payload.article, {
      targetLang: payload.targetLang,
      sourceLang: payload.sourceLang,
      translateMeta: payload.translateMeta,
      formality: payload.formality,
      context: payload.context,
      jobId: payload.jobId
    });
  }));
  ipcMain.handle('deepl:cancel', wrap(async (_event, payload = {}) => cancelTranslation(payload.jobId)));

  ipcMain.handle('articles:list', wrap(async () => store.listArticles()));
  ipcMain.handle('articles:save', wrap(async (_event, article) => store.saveArticle(article)));
  ipcMain.handle('articles:delete', wrap(async (_event, id) => store.deleteArticle(id)));
  ipcMain.handle('articles:backup', wrap(async (_event, article) => store.saveBackup(article)));
  ipcMain.handle('articles:latestBackup', wrap(async (_event, articleId) => store.getLatestBackup(articleId)));
  ipcMain.on('articles:save-sync', (event, article) => {
    try {
      event.returnValue = { ok: true, data: store.saveArticle(article) };
    } catch (error) {
      event.returnValue = { ok: false, error: { message: error.message } };
    }
  });

  ipcMain.handle('writefreely:push', wrap(async (_event, payload = {}) => {
    if (!payload.article || typeof payload.article !== 'object') {
      throw new Error('Artículo no válido.');
    }
    return pushArticle(payload.article, {
      force: Boolean(payload.force)
    });
  }));

  ipcMain.handle('writefreely:refresh', wrap(async (_event, payload = {}) => {
    if (!payload.article || typeof payload.article !== 'object') {
      throw new Error('Artículo no válido.');
    }
    return refreshArticle(payload.article);
  }));

  ipcMain.handle('shell:openExternal', wrap(async (_event, url) => {
    const parsed = new URL(String(url || ''));
    if (!/^https?:$/.test(parsed.protocol)) {
      throw new Error('Solo se pueden abrir enlaces http o https.');
    }
    await shell.openExternal(parsed.toString());
    return true;
  }));
}

function registerProtocol() {
  protocol.handle('writefreely-local', async (request) => {
    try {
      const url = new URL(request.url);
      let filePath = null;
      if (url.hostname === 'media') {
        const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
        filePath = resolveAssetRef(rel);
      } else if (url.hostname === 'file') {
        const abs = url.searchParams.get('path');
        if (abs && path.isAbsolute(abs)) {
          try {
            const assetsRoot = fs.realpathSync(store.assetsDir());
            const candidate = fs.realpathSync(abs);
            if (
              candidate === assetsRoot ||
              candidate.startsWith(assetsRoot + path.sep)
            ) {
              filePath = candidate;
            }
          } catch {
            filePath = null;
          }
        }
      }
      const mime = filePath ? MIME_BY_EXT[path.extname(filePath).toLowerCase()] : null;
      if (!filePath || !mime || !fileExists(filePath)) {
        return new Response('No encontrado', { status: 404 });
      }
      const data = await fs.promises.readFile(filePath);
      return new Response(data, {
        headers: { 'Content-Type': mime, 'Cache-Control': 'no-cache' }
      });
    } catch {
      return new Response('No encontrado', { status: 404 });
    }
  });
}

function buildMenu() {
  const template = [
    {
      label: 'Archivo',
      submenu: [{ role: 'quit', label: 'Salir' }]
    },
    {
      label: 'Editar',
      submenu: [
        { role: 'undo', label: 'Deshacer' },
        { role: 'redo', label: 'Rehacer' },
        { type: 'separator' },
        { role: 'cut', label: 'Cortar' },
        { role: 'copy', label: 'Copiar' },
        { role: 'paste', label: 'Pegar' },
        { role: 'selectAll', label: 'Seleccionar todo' }
      ]
    },
    {
      label: 'Ver',
      submenu: [
        { role: 'reload', label: 'Recargar' },
        ...(isDev || process.env.WRITEFREELY_STUDIO_DEVTOOLS === '1'
          ? [{ role: 'toggleDevTools', label: 'Herramientas de desarrollo' }]
          : []),
        { type: 'separator' },
        { role: 'resetZoom', label: 'Tamaño real' },
        { role: 'zoomIn', label: 'Acercar' },
        { role: 'zoomOut', label: 'Alejar' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Pantalla completa' }
      ]
    },
    {
      label: 'Ventana',
      submenu: [
        { role: 'minimize', label: 'Minimizar' },
        { role: 'close', label: 'Cerrar' }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1020,
    minHeight: 680,
    backgroundColor: '#14130f',
    title: 'WriteFreely Studio',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true
    }
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.maximize();
    mainWindow.show();
  });

  if (isDev) {
    mainWindow.loadURL('http://127.0.0.1:5173');
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    let allowed = false;
    try {
      const parsed = new URL(url);
      if (isDev) {
        allowed = parsed.origin === 'http://127.0.0.1:5173';
      } else if (parsed.protocol === 'file:') {
        const clean = new URL(parsed.href);
        clean.hash = '';
        clean.search = '';
        const appIndex = path.resolve(__dirname, '..', 'dist', 'index.html');
        allowed = path.resolve(fileURLToPath(clean)) === appIndex;
      }
    } catch {
      allowed = false;
    }
    if (!allowed) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    }
  });

  if (process.env.WRITEFREELY_STUDIO_SMOKE === '1') {
    mainWindow.webContents.on('console-message', (event) => {
      if (event.level === 'warning' || event.level === 'error') {
        console.log('RENDERER', event.level, event.message);
      }
    });
    mainWindow.webContents.on('did-finish-load', async () => {
      setTimeout(async () => {
        try {
          const info = await mainWindow.webContents.executeJavaScript(`({
            title: document.title,
            text: document.body.innerText.slice(0, 400),
            rootChildren: document.getElementById('root')?.children.length || 0
          })`);
          console.log('SMOKE', JSON.stringify(info));
        } catch (error) {
          console.log('SMOKE_FAIL', error.message);
        }
        app.quit();
      }, 1500);
    });
  }
}

if (hasSingleInstanceLock) {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    lockDownSession(session.defaultSession);
    registerProtocol();
    registerIpc();
    buildMenu();
    try {
      store.pruneUnusedAssets();
    } catch {
      // La limpieza de imágenes huérfanas es best-effort.
    }

    try {
      const available = session.defaultSession.availableSpellCheckerLanguages || [];
      const wanted = ['es-ES', 'es', 'en-US'].filter((lang) => available.includes(lang));
      if (wanted.length) session.defaultSession.setSpellCheckerLanguages(wanted);
    } catch {
      // Spellcheck dictionaries are optional.
    }

    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}

module.exports = { pushArticle };

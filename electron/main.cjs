const { app, BrowserWindow, Menu, dialog, ipcMain, shell, protocol, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const store = require('./store.cjs');
const settings = require('./settings.cjs');
const api = require('./api.cjs');
const deepl = require('./deepl.cjs');
const mastodon = require('./mastodon.cjs');
const firefoxCookies = require('./firefox-cookies.cjs');
const { fingerprintArticle } = require('./fingerprint.cjs');
const { convertMarkdown, slugify, isValidSlug } = require('./markdown.cjs');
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
    scheme: 'substack-local',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true }
  }
]);

if (process.env.SUBSTACK_STUDIO_USER_DATA) {
  app.setPath('userData', process.env.SUBSTACK_STUDIO_USER_DATA);
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
}

function isAllowedLoginUrl(input, publicationUrl) {
  let parsed;
  try {
    parsed = new URL(String(input || ''));
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  if (parsed.protocol === 'http:' && !api.isLoopbackHostname(parsed.hostname)) return false;
  const host = parsed.hostname.toLowerCase();
  let publicationOrigin = '';
  try {
    publicationOrigin = new URL(publicationUrl).origin;
  } catch {
    publicationOrigin = '';
  }
  return (
    host === 'substack.com' ||
    host.endsWith('.substack.com') ||
    host === 'google.com' ||
    host.endsWith('.google.com') ||
    host === 'apple.com' ||
    host.endsWith('.apple.com') ||
    (publicationOrigin && parsed.origin === publicationOrigin)
  );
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

function mediaUrlFor(relPath) {
  return `substack-local://media/${String(relPath).split('/').map(encodeURIComponent).join('/')}`;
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

async function ensureSlug(settingsForApi, postId, desired, isNew) {
  let wanted = isValidSlug(desired) ? desired : slugify(desired);
  if (!wanted) wanted = slugify(`articulo-${postId}`);
  if (!wanted) wanted = `articulo-${postId}`;
  if (wanted.length > 80) wanted = wanted.slice(0, 80).replace(/-+$/g, '');
  if (!isValidSlug(wanted)) wanted = `articulo-${postId}`;

  let liveSlug = null;
  if (!isNew) {
    try {
      const current = await api.getDraft(settingsForApi, postId);
      liveSlug = current.slug || null;
    } catch {
      liveSlug = null;
    }
  }
  if (liveSlug === wanted) return { wanted, liveSlug, failed: false };

  try {
    await api.updateDraft(settingsForApi, postId, { slug: wanted });
    return { wanted, liveSlug: wanted, failed: false };
  } catch (error) {
    if (error instanceof api.SubstackError && error.status === 400 && /slug/i.test(error.message)) {
      return { wanted, liveSlug, failed: true };
    }
    throw error;
  }
}

function buildPublishedUrl(settingsForApi, isPublished, slug) {
  return isPublished && slug ? `${settingsForApi.publicationUrl}/p/${slug}` : '';
}

function publicationOrigin(settingsForApi) {
  try {
    return new URL(settingsForApi.publicationUrl).origin;
  } catch {
    return String(settingsForApi.publicationUrl || '');
  }
}

function linkedPublicationOrigin(article) {
  if (article && article.substackPublicationUrl) return String(article.substackPublicationUrl);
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
  for (const key of ['draft_updated_at', 'updated_at', 'updatedAt', 'last_updated_at']) {
    const value = remote[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

async function recoverAfterFailure(settingsForApi, article, postId, coverUrl, error) {
  const partial = {
    substackId: postId,
    substackPublicationUrl: publicationOrigin(settingsForApi),
    editUrl: `${settingsForApi.publicationUrl}/publish/post/${postId}`,
    coverUrl: coverUrl || ''
  };
  let remote = null;
  try {
    remote = await api.getDraft(settingsForApi, postId);
  } catch {
    remote = null;
  }
  if (remote) {
    const nowPublished = typeof remote.is_published === 'boolean'
      ? remote.is_published
      : article.status === 'published' || Boolean(article.publishedAt);
    const liveSlug = remote.slug || article.slug || '';
    partial.status = nowPublished ? 'published' : 'draft';
    if (remote.slug) partial.slug = remote.slug;
    partial.publishedUrl = nowPublished ? buildPublishedUrl(settingsForApi, true, liveSlug) || article.publishedUrl || '' : '';
    partial.publishedAt = nowPublished ? remote.post_date || article.publishedAt || null : null;
    const rev = remoteRevision(remote);
    if (rev) partial.remoteUpdatedAt = rev;
  }
  if (error && (error.code === 'SLUG_CONFLICT' || (error.status === 400 && /slug/i.test(error.message || '')))) {
    partial.slugConflict = true;
  }
  try {
    store.updateArticleFields(article.id, partial);
  } catch {
    // Si el artículo aún no está en disco, el renderer guardará las actualizaciones parciales.
  }
  if (error && typeof error === 'object') error.partial = partial;
}

async function pushArticle(article, options = {}) {
  const publish = Boolean(options.publish);
  const sendEmail = Boolean(options.sendEmail);
  const force = Boolean(options.force);
  const settingsForApi = settings.requireApiSettings();
  const mediaRoot = store.mediaRoot();
  const warnings = [];
  const currentPublication = publicationOrigin(settingsForApi);
  const linkedPublication = linkedPublicationOrigin(article);

  const uploadNamespace = String(settingsForApi.publicationId || settingsForApi.publicationUrl);
  const uploadCached = async (filePath) => {
    const hash = store.imageFileHash(filePath);
    const cacheKey = `${uploadNamespace}:${hash}`;
    const cached = store.getCachedImageUrlByKey(cacheKey);
    if (cached) return cached;
    const url = await api.uploadImage(settingsForApi, filePath);
    store.setCachedImageUrlByKey(cacheKey, url);
    return url;
  };

  const { doc, warnings: conversionWarnings } = await convertMarkdown(article.markdown || '', {
    baseDir: mediaRoot,
    allowedRoot: store.assetsDir(),
    upload: uploadCached
  });
  warnings.push(...conversionWarnings);

  let coverUrl = article.coverUrl || null;
  if (article.coverPath) {
    if (!coverUrl) {
      const coverFile = resolveAssetRef(article.coverPath);
      if (fileExists(coverFile)) {
        coverUrl = await uploadCached(coverFile);
      } else {
        warnings.push(`No se encontró la imagen de portada: ${article.coverPath}`);
      }
    }
  } else {
    coverUrl = null;
  }

  const title = String(article.title || '').trim() || 'Sin título';
  const subtitle = String(article.subtitle || '').trim();
  const payload = {
    draft_title: title,
    draft_subtitle: subtitle,
    draft_body: JSON.stringify(doc)
  };

  let postId = article.substackId ? Number(article.substackId) : null;
  if (postId && linkedPublication && linkedPublication !== currentPublication) {
    postId = null;
    warnings.push(
      'Este artículo estaba enlazado a otra publicación de Substack; se creará una entrada nueva en la publicación actual.'
    );
  }
  let created = false;
  let remoteBefore = null;

  try {
    if (!postId) {
      if (coverUrl) payload.cover_image = coverUrl;
      payload.draft_bylines = [{ id: settingsForApi.userId, is_guest: false }];
      payload.type = 'newsletter';
      payload.audience = 'everyone';
      const response = await api.createDraft(settingsForApi, payload);
      postId = Number(response.id);
      if (!Number.isFinite(postId) || !postId) {
        throw new api.SubstackError('Substack creó la entrada pero no devolvió su id.', {
          code: 'UNEXPECTED'
        });
      }
      created = true;
      // Guardamos el id de inmediato: si un paso posterior falla, el siguiente
      // intento actualizará esta entrada en lugar de duplicarla.
      try {
        store.updateArticleFields(article.id, {
          substackId: postId,
          substackPublicationUrl: currentPublication,
          editUrl: `${settingsForApi.publicationUrl}/publish/post/${postId}`,
          coverUrl: coverUrl || ''
        });
      } catch {
        // El renderer recibirá las actualizaciones parciales si hay error.
      }
    } else {
      try {
        remoteBefore = await api.getDraft(settingsForApi, postId);
      } catch {
        remoteBefore = null;
      }
      const remoteRev = remoteRevision(remoteBefore);
      if (!force && remoteRev && article.remoteUpdatedAt && String(article.remoteUpdatedAt) !== remoteRev) {
        throw new api.SubstackError(
          'La entrada cambió en Substack desde la última sincronización. Para no perder cambios remotos no se ha sobrescrito; puedes revisarla en Substack o forzar la sobrescritura con la versión local.',
          { code: 'REMOTE_CONFLICT', status: 409 }
        );
      }
      payload.cover_image = coverUrl || null;
      await api.updateDraft(settingsForApi, postId, payload);
    }

    const slugResult = await ensureSlug(
      settingsForApi,
      postId,
      article.slug || title,
      created
    );
    let slugConflict = slugResult.failed;
    if (slugResult.failed) {
      warnings.push(
        `No se pudo fijar el slug «${slugResult.wanted}» porque ya está en uso en otra entrada. Cambia el slug en «Opciones de publicación» y vuelve a guardar.`
      );
    }

    const remoteBeforePublished =
      remoteBefore && typeof remoteBefore.is_published === 'boolean'
        ? remoteBefore.is_published
        : null;
    let wasPublished =
      remoteBeforePublished !== null
        ? remoteBeforePublished
        : Boolean(article.status === 'published' || article.publishedAt);

    if (publish && !created && !remoteBefore && postId) {
      // No pudimos leer el estado remoto antes de actualizar: comprobamos de nuevo
      // antes de publicar para no enviar un email duplicado a los suscriptores.
      try {
        const check = await api.getDraft(settingsForApi, postId);
        if (check && typeof check.is_published === 'boolean') {
          wasPublished = check.is_published;
        }
      } catch {
        if (sendEmail) {
          throw new api.SubstackError(
            'No se pudo comprobar el estado actual de la entrada en Substack. No se publicó para evitar un email duplicado; vuelve a intentarlo.',
            { code: 'REMOTE_CHECK_FAILED' }
          );
        }
      }
    }

    if (publish && !wasPublished && slugResult.failed) {
      throw new api.SubstackError(
        'No se puede publicar: el slug elegido ya está en uso en otra entrada. Cámbialo en «Opciones de publicación» y vuelve a intentarlo.',
        { code: 'SLUG_CONFLICT' }
      );
    }

    let publishedNow = false;
    if (publish) {
      if (wasPublished) {
        await api.publishDraft(settingsForApi, postId, { send: false });
      } else {
        await api.publishDraft(settingsForApi, postId, { send: sendEmail });
        publishedNow = true;
      }
    }

    let fresh = null;
    try {
      fresh = await api.getDraft(settingsForApi, postId);
    } catch {
      fresh = null;
    }

    const nowPublished = fresh && typeof fresh.is_published === 'boolean'
      ? fresh.is_published
      : wasPublished || publishedNow;
    const remoteSlug = fresh && fresh.slug ? String(fresh.slug) : '';
    let actualSlug = remoteSlug || slugResult.liveSlug || (slugResult.failed ? '' : slugResult.wanted) || article.slug || '';

    if (remoteSlug && remoteSlug !== slugResult.wanted) {
      warnings.push(
        slugResult.failed
          ? `El slug «${slugResult.wanted}» no se aplicó porque ya está en uso; la entrada conserva «${remoteSlug}».`
          : `Substack asignó el slug «${remoteSlug}» en lugar de «${slugResult.wanted}».`
      );
      actualSlug = remoteSlug;
      slugConflict = false;
    } else if (remoteSlug) {
      actualSlug = remoteSlug;
      slugConflict = false;
    }
    if (!actualSlug) actualSlug = article.slug || slugResult.wanted;

    const now = new Date().toISOString();
    const freshRevision = remoteRevision(fresh);
    const updates = {
      substackId: postId,
      substackPublicationUrl: currentPublication,
      remoteUpdatedAt:
        freshRevision || remoteRevision(remoteBefore) || article.remoteUpdatedAt || '',
      status: nowPublished ? 'published' : 'draft',
      slug: actualSlug,
      coverUrl: coverUrl || '',
      editUrl: `${settingsForApi.publicationUrl}/publish/post/${postId}`,
      publishedUrl: nowPublished ? buildPublishedUrl(settingsForApi, true, actualSlug) || article.publishedUrl || '' : '',
      publishedAt: nowPublished ? (fresh && fresh.post_date) || article.publishedAt || null : null,
      hasUnpublishedChanges: publish ? false : nowPublished,
      slugConflict,
      lastSyncedAt: now
    };
    updates.syncedFingerprint = fingerprintArticle({ ...article, ...updates });

    try {
      store.updateArticleFields(article.id, updates);
    } catch {
      // The renderer will persist the returned updates with its next autosave.
    }

    let message;
    if (publish && wasPublished) {
      message = 'Publicación actualizada en Substack. No se envió ningún email.';
    } else if (publish && nowPublished) {
      message = sendEmail
        ? 'Publicado en Substack y enviado por email a tus suscriptores.'
        : 'Publicado en Substack (sin enviar email).';
    } else if (created) {
      message = 'Borrador creado en Substack.';
    } else {
      message = nowPublished
        ? 'Cambios guardados como borrador en Substack. Aún no son visibles en la web.'
        : 'Borrador actualizado en Substack.';
    }

    return { updates, warnings, created, postId, message, publishedNow };
  } catch (error) {
    if (postId && (!error || error.code !== 'REMOTE_CONFLICT')) {
      await recoverAfterFailure(settingsForApi, article, postId, coverUrl, error);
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

const SUBSTACK_LOGIN_PARTITION = 'substack-login';
let substackLoginWindow = null;
let substackLoginContext = null;

function sendSubstackLoginResult(payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('substack:login-result', payload);
  }
}

function cancelSubstackLogin() {
  if (substackLoginWindow && !substackLoginWindow.isDestroyed()) {
    substackLoginWindow.close();
    return { cancelled: true };
  }
  return { cancelled: false };
}

async function checkSubstackLoginNow() {
  if (!substackLoginContext) {
    return {
      connected: false,
      message: 'No hay una ventana de inicio de sesión abierta.'
    };
  }
  return substackLoginContext.checkNow();
}

function openSubstackLoginUrl(input) {
  if (!substackLoginWindow || substackLoginWindow.isDestroyed()) {
    throw new api.SubstackError('No hay una ventana de inicio de sesión abierta.', {
      code: 'NO_LOGIN'
    });
  }
  let parsed;
  try {
    parsed = new URL(String(input || '').trim());
  } catch {
    throw new api.SubstackError('El enlace de acceso no es válido.', { code: 'BAD_URL' });
  }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol !== 'https:' || !(host === 'substack.com' || host.endsWith('.substack.com'))) {
    throw new api.SubstackError('Pega un enlace de acceso de Substack (substack.com).', {
      code: 'BAD_URL'
    });
  }
  substackLoginWindow.loadURL(parsed.toString()).catch(() => {});
  return { started: true };
}

function openSubstackLogin(input) {
  const publicationUrl = api.normalizePublicationUrl(input);
  if (substackLoginWindow && !substackLoginWindow.isDestroyed()) {
    substackLoginWindow.focus();
    return { started: true };
  }

  const loginSession = session.fromPartition(SUBSTACK_LOGIN_PARTITION);
  lockDownSession(loginSession);
  const win = new BrowserWindow({
    width: 1000,
    height: 800,
    minWidth: 720,
    minHeight: 560,
    parent: mainWindow || undefined,
    title: 'Iniciar sesión en Substack',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      partition: SUBSTACK_LOGIN_PARTITION,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  });
  substackLoginWindow = win;

  const context = {
    publicationUrl,
    session: loginSession,
    checking: false,
    succeeded: false,
    cancelled: false,
    redirected: false,
    rejectedCookies: new Set(),
    timer: null,
    pollTimer: null,
    checkNow: null
  };
  substackLoginContext = context;

  async function attemptCheck() {
    if (context.succeeded) return { connected: true };
    if (context.cancelled) return { connected: false, cancelled: true };
    if (context.checking) {
      return { connected: false, busy: true, message: 'Comprobando la sesión…' };
    }
    context.checking = true;
    let foundCookie = false;
    let lastError = null;
    try {
      const candidates = [];
      const addCandidate = (value, source) => {
        if (!value || candidates.some((item) => item.value === value)) return;
        candidates.push({ value, source });
      };
      for (const cookieName of ['connect.sid', 'substack.sid']) {
        const forUrl = await loginSession.cookies.get({ url: `${publicationUrl}/`, name: cookieName });
        for (const cookie of forUrl) addCandidate(cookie.value, 'ventana');
        const all = await loginSession.cookies.get({ name: cookieName });
        for (const cookie of all) addCandidate(cookie.value, 'ventana');
      }
      try {
        for (const cookie of firefoxCookies.getFirefoxSubstackCookies(publicationUrl)) {
          addCandidate(cookie.value, 'firefox');
        }
      } catch {
        // La lectura de cookies de Firefox es best-effort.
      }
      for (const candidate of candidates) {
        if (!candidate.value || context.succeeded) continue;
        foundCookie = true;
        if (context.rejectedCookies.has(candidate.value)) continue;
        try {
          const saved = await settings.connect({ publicationUrl, cookie: candidate.value });
          if (context.cancelled || context.succeeded) return { connected: context.succeeded };
          context.succeeded = true;
          sendSubstackLoginResult({ ok: true, settings: saved });
          if (!win.isDestroyed()) win.close();
          return { connected: true };
        } catch (error) {
          lastError = error;
          const invalidCookie =
            error &&
            (error.code === 'AUTH' ||
              (error.status === 404 && /abonnement|subscription/i.test(error.message || '')));
          if (invalidCookie) {
            context.rejectedCookies.add(candidate.value);
            continue;
          }
        }
      }
      return {
        connected: false,
        foundCookie,
        message: foundCookie
          ? context.rejectedCookies.size > 0
            ? 'Se encontró una cookie de sesión (en la ventana o en Firefox), pero Substack la rechazó. Prueba a abrir de nuevo la página de la publicación o pega la cookie manualmente.'
            : (lastError && lastError.message) || 'No se pudo verificar la sesión.'
          : 'Aún no se ha detectado ninguna cookie de sesión. Si abriste el enlace de acceso en Firefox, espera a que cargue la página: se importará automáticamente.'
      };
    } finally {
      context.checking = false;
    }
  }

  async function runCheck() {
    const result = await attemptCheck();
    if (
      !result.connected &&
      !context.succeeded &&
      !context.cancelled &&
      result.foundCookie &&
      !context.redirected
    ) {
      try {
        const current = win.webContents.getURL();
        const currentUrl = new URL(current);
        const publication = new URL(publicationUrl);
        if (currentUrl.origin !== publication.origin && !/\/sign-in/i.test(currentUrl.pathname)) {
          context.redirected = true;
          await win.loadURL(`${publicationUrl}/publish/home`);
        }
      } catch {
        // La navegación de vuelta es best-effort.
      }
    }
    return result;
  }
  context.checkNow = runCheck;

  const scheduleCheck = () => {
    if (context.succeeded || context.cancelled) return;
    clearTimeout(context.timer);
    context.timer = setTimeout(() => {
      runCheck().catch(() => {});
    }, 700);
  };

  const onCookieChanged = (_event, cookie, _cause, removed) => {
    if (!removed && cookie && cookie.name === 'connect.sid') scheduleCheck();
  };
  loginSession.cookies.on('changed', onCookieChanged);

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedLoginUrl(url, publicationUrl)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          parent: win,
          autoHideMenuBar: true,
          webPreferences: {
            partition: SUBSTACK_LOGIN_PARTITION,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true
          }
        }
      };
    }
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        shell.openExternal(parsed.toString()).catch(() => {});
      }
    } catch {
      // URL no válida: se deniega.
    }
    return { action: 'deny' };
  });
  const guardLoginNavigation = (event, url) => {
    if (isAllowedLoginUrl(url, publicationUrl)) return;
    event.preventDefault();
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        shell.openExternal(parsed.toString()).catch(() => {});
      }
    } catch {}
  };
  win.webContents.on('will-navigate', guardLoginNavigation);
  win.webContents.on('will-redirect', guardLoginNavigation);
  win.webContents.on('did-finish-load', scheduleCheck);
  win.webContents.on('did-navigate', scheduleCheck);
  win.webContents.on('did-navigate-in-page', scheduleCheck);
  context.pollTimer = setInterval(() => {
    if (context.succeeded || context.cancelled) return;
    runCheck().catch(() => {});
  }, 1500);
  win.on('closed', () => {
    context.cancelled = true;
    clearTimeout(context.timer);
    if (context.pollTimer) clearInterval(context.pollTimer);
    loginSession.cookies.removeListener('changed', onCookieChanged);
    if (substackLoginContext === context) substackLoginContext = null;
    if (substackLoginWindow === win) substackLoginWindow = null;
    loginSession
      .clearStorageData({
        storages: ['cookies', 'localstorage', 'indexdb', 'serviceworkers', 'cachestorage']
      })
      .catch(() => {});
    if (!context.succeeded) {
      sendSubstackLoginResult({
        ok: false,
        cancelled: true,
        message: 'Inicio de sesión cancelado.'
      });
    }
  });

  win.loadURL(`${publicationUrl}/publish/home`).catch(() => {});
  scheduleCheck();
  return { started: true };
}

async function refreshArticle(article) {
  const settingsForApi = settings.requireApiSettings();
  const postId = article && article.substackId ? Number(article.substackId) : null;
  if (!Number.isFinite(postId) || !postId) {
    throw new api.SubstackError('Este artículo todavía no existe en Substack.', { code: 'NO_REMOTE' });
  }
  const currentPublication = publicationOrigin(settingsForApi);
  const linkedPublication = linkedPublicationOrigin(article);
  if (linkedPublication && linkedPublication !== currentPublication) {
    throw new api.SubstackError(
      'Este artículo está enlazado a otra publicación de Substack. Vuelve a conectar esa publicación para comprobar su estado.',
      { code: 'PUBLICATION_MISMATCH' }
    );
  }
  const remote = await api.getDraft(settingsForApi, postId);
  const nowPublished = typeof remote.is_published === 'boolean' ? remote.is_published : false;
  const liveSlug = remote.slug || article.slug || '';
  const updates = {
    substackId: postId,
    substackPublicationUrl: currentPublication,
    remoteUpdatedAt: remoteRevision(remote) || article.remoteUpdatedAt || '',
    status: nowPublished ? 'published' : 'draft',
    slug: liveSlug,
    editUrl: `${settingsForApi.publicationUrl}/publish/post/${postId}`,
    publishedUrl: nowPublished ? buildPublishedUrl(settingsForApi, true, liveSlug) || article.publishedUrl || '' : '',
    publishedAt: nowPublished ? remote.post_date || article.publishedAt || null : null,
    hasUnpublishedChanges: nowPublished ? Boolean(article.hasUnpublishedChanges) : false
  };
  try {
    store.updateArticleFields(article.id, updates);
  } catch {
    // El renderer guardará las actualizaciones si el archivo aún no existe.
  }
  return {
    updates,
    remote: {
      isPublished: nowPublished,
      slug: remote.slug || '',
      title: remote.draft_title || remote.title || '',
      updatedAt: remote.draft_updated_at || null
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
  ipcMain.handle('settings:disconnect', wrap(async () => {
    cancelSubstackLogin();
    return settings.disconnect();
  }));
  ipcMain.handle('settings:loginSubstack', wrap(async (_event, payload = {}) => openSubstackLogin(payload.publicationUrl)));
  ipcMain.handle('settings:cancelSubstackLogin', wrap(async () => cancelSubstackLogin()));
  ipcMain.handle('settings:checkSubstackLogin', wrap(async () => checkSubstackLoginNow()));
  ipcMain.handle('settings:openSubstackLoginUrl', wrap(async (_event, payload = {}) => openSubstackLoginUrl(payload.url)));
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

  ipcMain.handle('media:pickImages', wrap(async (_event, options = {}) => {
    const multiple = options.multiple !== false;
    const result = await dialog.showOpenDialog(mainWindow, {
      title: multiple ? 'Elegir imágenes' : 'Elegir imagen',
      properties: multiple ? ['openFile', 'multiSelections'] : ['openFile'],
      filters: [
        {
          name: 'Imágenes',
          extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'bmp']
        }
      ]
    });
    if (result.canceled) return [];
    return result.filePaths.map((filePath) => {
      const imported = store.importImageFile(filePath);
      return { ...imported, localUrl: mediaUrlFor(imported.relPath) };
    });
  }));

  ipcMain.handle('media:importBuffer', wrap(async (_event, payload = {}) => {
    const imported = store.importImageBuffer(payload);
    return { ...imported, localUrl: mediaUrlFor(imported.relPath) };
  }));

  ipcMain.handle('media:prune', wrap(async () => store.pruneUnusedAssets()));

  ipcMain.handle('substack:push', wrap(async (_event, payload = {}) => {
    if (!payload.article || typeof payload.article !== 'object') {
      throw new Error('Artículo no válido.');
    }
    return pushArticle(payload.article, {
      publish: Boolean(payload.publish),
      sendEmail: Boolean(payload.sendEmail),
      force: Boolean(payload.force)
    });
  }));

  ipcMain.handle('substack:refresh', wrap(async (_event, payload = {}) => {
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
  protocol.handle('substack-local', async (request) => {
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
        ...(isDev || process.env.SUBSTACK_STUDIO_DEVTOOLS === '1'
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
    title: 'Substack Studio',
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

  if (process.env.SUBSTACK_STUDIO_SMOKE === '1') {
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

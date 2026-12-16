const fs = require('node:fs');
const path = require('node:path');

const USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TIMEOUT_MS = 60000;
const RETRY_STATUS = new Set([429, 500, 502, 503, 504]);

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

class SubstackError extends Error {
  constructor(message, { code = 'ERROR', status = null, body = null } = {}) {
    super(message);
    this.name = 'SubstackError';
    this.code = code;
    this.status = status;
    this.body = body;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function retryDelayMs(response, attempt) {
  const header = response?.headers?.get?.('retry-after');
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 5000);
    const date = Date.parse(header);
    if (!Number.isNaN(date)) return Math.min(Math.max(date - Date.now(), 0), 5000);
  }
  return 1000 * attempt;
}

function isLoopbackHostname(hostname) {
  const host = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '::1' ||
    /^127(?:\.\d{1,3}){3}$/.test(host)
  );
}

function normalizePublicationUrl(input) {
  let value = String(input || '').trim();
  if (!value) {
    throw new SubstackError('Escribe la URL de tu publicación de Substack.', { code: 'BAD_URL' });
  }
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = `https://${value}`;
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new SubstackError('La URL de la publicación no es válida.', { code: 'BAD_URL' });
  }
  if (!/^https?:$/.test(parsed.protocol)) {
    throw new SubstackError('La URL debe empezar por https://.', { code: 'BAD_URL' });
  }
  if (parsed.username || parsed.password) {
    throw new SubstackError('La URL de la publicación no debe incluir usuario ni contraseña.', {
      code: 'BAD_URL'
    });
  }
  if (parsed.protocol !== 'https:' && !isLoopbackHostname(parsed.hostname)) {
    throw new SubstackError(
      'Por seguridad, la publicación debe usar HTTPS. Solo se permite HTTP en localhost/127.0.0.1.',
      { code: 'BAD_URL' }
    );
  }
  return parsed.origin;
}

function normalizeCookie(input) {
  let value = String(input || '').trim();
  if (!value) {
    throw new SubstackError('Pega el valor de la cookie connect.sid.', { code: 'BAD_COOKIE' });
  }
  value = value.replace(/^cookie:\s*/i, '');
  const match = /(?:^|;\s*)connect\.sid=([^;]+)/.exec(value);
  if (match) value = match[1];
  value = value.trim().replace(/^['"]|['"]$/g, '');
  if (!value) {
    throw new SubstackError('No se encontró connect.sid en el texto pegado.', { code: 'BAD_COOKIE' });
  }
  if (/^s:/.test(value)) value = `s%3A${value.slice(2)}`;
  return value;
}

async function request(settings, method, apiPath, body) {
  const base = normalizePublicationUrl(settings.publicationUrl);
  const cookie = normalizeCookie(settings.cookie);
  const url = `${base}/api/v1${apiPath}`;
  const headers = {
    Cookie: `connect.sid=${cookie}`,
    'User-Agent': USER_AGENT,
    Accept: 'application/json',
    'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8'
  };
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const isPost = String(method).toUpperCase() === 'POST';
  let attempt = 0;
  for (;;) {
    let response;
    try {
      response = await fetch(url, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(TIMEOUT_MS),
        redirect: 'follow'
      });
    } catch (error) {
      if (!isPost && attempt < 2) {
        attempt += 1;
        await sleep(700 * attempt);
        continue;
      }
      throw new SubstackError(
        isPost
          ? 'No se pudo completar la operación con Substack. No se reintentó automáticamente para evitar duplicados; comprueba tu conexión y vuelve a intentarlo.'
          : 'No se pudo conectar con Substack. Comprueba tu conexión a internet.',
        { code: 'NETWORK' }
      );
    }

    let text = '';
    try {
      text = await response.text();
    } catch {
      if (!isPost && attempt < 2) {
        attempt += 1;
        await sleep(700 * attempt);
        continue;
      }
      throw new SubstackError(
        isPost
          ? 'No se pudo completar la operación con Substack. No se reintentó automáticamente para evitar duplicados; comprueba tu conexión y vuelve a intentarlo.'
          : 'No se pudo conectar con Substack. Comprueba tu conexión a internet.',
        { code: 'NETWORK' }
      );
    }
    let data = null;
    if (text.trim()) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }

    if (response.ok) return data ?? {};

    if (response.status === 401 || response.status === 403) {
      throw new SubstackError(
        'La cookie de sesión no es válida o ha caducado. Vuelve a copiar connect.sid de tu navegador.',
        { status: response.status, code: 'AUTH', body: text.slice(0, 300) }
      );
    }

    if (response.status === 429 && attempt < 2) {
      attempt += 1;
      await sleep(retryDelayMs(response, attempt));
      continue;
    }

    // Un POST (crear borrador, publicar, subir imagen) puede haber surtido efecto
    // aunque el servidor devuelva un 5xx; reintentarlo solo podría duplicarlo.
    if (!isPost && RETRY_STATUS.has(response.status) && attempt < 2) {
      attempt += 1;
      await sleep(retryDelayMs(response, attempt));
      continue;
    }

    const detail =
      (data && (data.error || data.message)) || (text ? text.slice(0, 300) : `HTTP ${response.status}`);
    throw new SubstackError(`Substack respondió ${response.status}: ${detail}`, {
      status: response.status,
      code: 'HTTP',
      body: text.slice(0, 600)
    });
  }
}

async function verifyConnection({ publicationUrl, cookie }) {
  const settings = {
    publicationUrl: normalizePublicationUrl(publicationUrl),
    cookie: normalizeCookie(cookie)
  };
  const subscription = await request(settings, 'GET', '/subscription');
  const publicationId = Number(subscription.publication_id || subscription.publicationId);
  const userId = Number(subscription.user_id || subscription.userId);
  if (!Number.isFinite(publicationId) || !Number.isFinite(userId) || !publicationId || !userId) {
    throw new SubstackError(
      'Substack no devolvió el id de la publicación o del usuario. Revisa la URL de la publicación.',
      { code: 'UNEXPECTED' }
    );
  }

  let publication = {};
  try {
    publication = await request(settings, 'GET', '/publication');
  } catch {
    publication = {};
  }

  return {
    publicationUrl: settings.publicationUrl,
    cookie: settings.cookie,
    publicationId,
    userId,
    publicationName: publication.name || subscription.publication_name || '',
    publicationSubdomain: publication.subdomain || ''
  };
}

async function getDraft(settings, postId) {
  return request(settings, 'GET', `/drafts/${Number(postId)}`);
}

async function createDraft(settings, payload) {
  return request(settings, 'POST', '/drafts', payload);
}

async function updateDraft(settings, postId, payload) {
  return request(settings, 'PUT', `/drafts/${Number(postId)}`, payload);
}

async function publishDraft(settings, postId, { send = false } = {}) {
  return request(settings, 'POST', `/drafts/${Number(postId)}/publish`, {
    send: Boolean(send),
    share_automatically: false
  });
}

async function listDrafts(settings) {
  const data = await request(
    settings,
    'GET',
    '/post_management/drafts?offset=0&limit=50&order_by=draft_updated_at&order_direction=desc'
  );
  return Array.isArray(data) ? data : data.posts || [];
}

const MAX_IMAGE_UPLOAD_BYTES = 25 * 1024 * 1024;

async function uploadImage(settings, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_BY_EXT[ext];
  if (!mime) {
    throw new SubstackError(
      `Formato de imagen no admitido: ${path.basename(filePath)}. Usa PNG, JPG, GIF, WEBP, AVIF, SVG o BMP.`,
      { code: 'IMAGE_TYPE' }
    );
  }
  let stat = null;
  try {
    stat = await fs.promises.stat(filePath);
  } catch {
    stat = null;
  }
  if (!stat || !stat.isFile()) {
    throw new SubstackError(`No se encontró la imagen ${path.basename(filePath)}.`, {
      code: 'IMAGE_NOT_FOUND'
    });
  }
  if (stat.size > MAX_IMAGE_UPLOAD_BYTES) {
    throw new SubstackError(
      `La imagen ${path.basename(filePath)} supera los 25 MB permitidos. Redúcela antes de publicar.`,
      { code: 'IMAGE_TOO_LARGE' }
    );
  }
  const bytes = await fs.promises.readFile(filePath);
  const payload = { image: `data:${mime};base64,${bytes.toString('base64')}` };
  const response = await request(settings, 'POST', '/image', payload);
  const url = typeof response === 'string' ? response : response.url;
  if (!url) {
    throw new SubstackError(
      `Substack aceptó la imagen ${path.basename(filePath)} pero no devolvió una URL.`,
      { code: 'UPLOAD_FAILED' }
    );
  }
  return url;
}

module.exports = {
  SubstackError,
  isLoopbackHostname,
  normalizePublicationUrl,
  normalizeCookie,
  request,
  verifyConnection,
  getDraft,
  createDraft,
  updateDraft,
  publishDraft,
  listDrafts,
  uploadImage,
  USER_AGENT
};

const USER_AGENT = 'WriteFreely Studio';
const TIMEOUT_MS = 60000;
const RETRY_STATUS = new Set([429, 500, 502, 503, 504]);

class WriteFreelyError extends Error {
  constructor(message, { code = 'ERROR', status = null, body = null } = {}) {
    super(message);
    this.name = 'WriteFreelyError';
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

function normalizeInstanceUrl(input) {
  let value = String(input || '').trim();
  if (!value) {
    throw new WriteFreelyError('Escribe la URL de tu instancia de WriteFreely.', {
      code: 'BAD_URL'
    });
  }
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = `https://${value}`;
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new WriteFreelyError('La URL de WriteFreely no es válida.', { code: 'BAD_URL' });
  }
  if (!/^https?:$/.test(parsed.protocol)) {
    throw new WriteFreelyError('La URL debe empezar por https://.', { code: 'BAD_URL' });
  }
  if (parsed.username || parsed.password) {
    throw new WriteFreelyError('La URL no debe incluir usuario ni contraseña.', {
      code: 'BAD_URL'
    });
  }
  if (parsed.protocol !== 'https:' && !isLoopbackHostname(parsed.hostname)) {
    throw new WriteFreelyError(
      'Por seguridad, WriteFreely debe usar HTTPS. Solo se permite HTTP en localhost/127.0.0.1.',
      { code: 'BAD_URL' }
    );
  }
  return parsed.origin;
}

function normalizeToken(input) {
  let value = String(input || '').trim();
  if (!value) {
    throw new WriteFreelyError('Pega tu token de acceso de WriteFreely.', {
      code: 'BAD_TOKEN'
    });
  }
  value = value.replace(/^bearer\s+/i, '').trim();
  if (!value) {
    throw new WriteFreelyError('El token de acceso no es válido.', { code: 'BAD_TOKEN' });
  }
  return value;
}

function normalizeCollectionAlias(input) {
  const value = String(input || '').trim().toLowerCase();
  if (!value) return '';
  if (!/^[a-z0-9-]+$/.test(value)) {
    throw new WriteFreelyError('El alias del blog solo puede contener letras, números y guiones.', {
      code: 'BAD_COLLECTION'
    });
  }
  return value;
}

async function request(settings, method, apiPath, body) {
  const base = normalizeInstanceUrl(settings.instanceUrl);
  const token = normalizeToken(settings.token);
  const url = `${base}${apiPath}`;
  const headers = {
    Authorization: token,
    'User-Agent': USER_AGENT,
    Accept: 'application/json'
  };
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const isPost = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(String(method).toUpperCase());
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
      throw new WriteFreelyError(
        isPost
          ? 'No se pudo completar la operación con WriteFreely. No se reintentó automáticamente para evitar duplicados.'
          : 'No se pudo conectar con WriteFreely. Comprueba la URL y tu conexión.',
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
      throw new WriteFreelyError(
        isPost
          ? 'No se pudo completar la operación con WriteFreely. No se reintentó automáticamente para evitar duplicados.'
          : 'No se pudo leer la respuesta de WriteFreely.',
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

    if (response.ok) {
      if (data && Object.prototype.hasOwnProperty.call(data, 'data')) return data.data ?? {};
      return data ?? {};
    }

    if (response.status === 401 || response.status === 403) {
      throw new WriteFreelyError(
        'El token de acceso no es válido o no tiene permiso. Revisa tu token en WriteFreely.',
        { status: response.status, code: 'AUTH', body: text.slice(0, 300) }
      );
    }

    const detail =
      (data && (data.error_msg || data.error || data.message)) ||
      (text ? text.slice(0, 300) : `HTTP ${response.status}`);
    if (
      response.status === 500 &&
      body &&
      body.slug &&
      detail === 'This is an unhelpful error message for a miscellaneous internal error.'
    ) {
      throw new WriteFreelyError(
        'El slug elegido ya está en uso. Cambia el slug y vuelve a publicar.',
        { status: response.status, code: 'SLUG_CONFLICT', body: text.slice(0, 600) }
      );
    }
    if (
      response.status === 400 &&
      /slug|already\s+(?:in\s+use|exists)|already\s+.*(?:use|exists)/i.test(detail)
    ) {
      throw new WriteFreelyError(
        'El slug elegido ya está en uso. Cambia el slug y vuelve a publicar.',
        { status: response.status, code: 'SLUG_CONFLICT', body: text.slice(0, 600) }
      );
    }

    if (response.status === 429 && attempt < 2) {
      attempt += 1;
      await sleep(retryDelayMs(response, attempt));
      continue;
    }

    if (!isPost && RETRY_STATUS.has(response.status) && attempt < 2) {
      attempt += 1;
      await sleep(retryDelayMs(response, attempt));
      continue;
    }

    throw new WriteFreelyError(`WriteFreely respondió ${response.status}: ${detail}`, {
      status: response.status,
      code: 'HTTP',
      body: text.slice(0, 600)
    });
  }
}

async function verifyConnection({ instanceUrl, token, collectionAlias = '' }) {
  const settings = {
    instanceUrl: normalizeInstanceUrl(instanceUrl),
    token: normalizeToken(token)
  };
  const me = await request(settings, 'GET', '/api/me');
  const username = String(me.username || '').trim();
  if (!username) {
    throw new WriteFreelyError('WriteFreely no devolvió el usuario conectado.', {
      code: 'UNEXPECTED'
    });
  }

  let alias = normalizeCollectionAlias(collectionAlias);
  let collections = [];
  try {
    const response = await request(settings, 'GET', '/api/me/collections');
    collections = Array.isArray(response) ? response : [];
  } catch (error) {
    if (error.code !== 'AUTH') throw error;
  }

  if (!alias && collections.length) alias = String(collections[0].alias || '').trim();
  if (alias && !collections.some((item) => String(item.alias || '') === alias)) {
    throw new WriteFreelyError(`No tienes acceso al blog «${alias}» en esta instancia.`, {
      code: 'BAD_COLLECTION'
    });
  }

  const selected = collections.find((item) => String(item.alias || '') === alias);
  return {
    instanceUrl: settings.instanceUrl,
    token: settings.token,
    collectionAlias: alias,
    publicationName: selected?.title || username,
    username
  };
}

async function getPost(settings, postId) {
  return request(settings, 'GET', `/api/posts/${encodeURIComponent(postId)}`);
}

async function createPost(settings, payload) {
  const alias = normalizeCollectionAlias(settings.collectionAlias);
  const apiPath = alias
    ? `/api/collections/${encodeURIComponent(alias)}/posts`
    : '/api/posts';
  return request(settings, 'POST', apiPath, payload);
}

async function updatePost(settings, postId, payload) {
  return request(settings, 'POST', `/api/posts/${encodeURIComponent(postId)}`, payload);
}

module.exports = {
  WriteFreelyError,
  isLoopbackHostname,
  normalizeInstanceUrl,
  normalizeToken,
  normalizeCollectionAlias,
  request,
  verifyConnection,
  getPost,
  createPost,
  updatePost,
  USER_AGENT
};

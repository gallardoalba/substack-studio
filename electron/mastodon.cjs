const fs = require('node:fs');
const path = require('node:path');

const TIMEOUT_MS = 60000;
const MEDIA_TIMEOUT_MS = 120000;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const DEFAULT_MAX_CHARACTERS = 500;
const DEFAULT_RESERVED_PER_URL = 23;
const VISIBILITIES = new Set(['public', 'unlisted', 'private', 'direct']);

const MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp'
};

class MastodonError extends Error {
  constructor(message, { code = 'ERROR', status = null } = {}) {
    super(message);
    this.name = 'MastodonError';
    this.code = code;
    this.status = status;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
    throw new MastodonError('Escribe la URL de tu servidor Mastodon.', { code: 'BAD_INSTANCE' });
  }
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = `https://${value}`;
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new MastodonError('La URL del servidor Mastodon no es válida.', { code: 'BAD_INSTANCE' });
  }
  if (!/^https?:$/.test(parsed.protocol) || !parsed.hostname) {
    throw new MastodonError('La URL debe empezar por https://.', { code: 'BAD_INSTANCE' });
  }
  if (parsed.username || parsed.password) {
    throw new MastodonError('La URL del servidor no debe incluir usuario ni contraseña.', {
      code: 'BAD_INSTANCE'
    });
  }
  if (parsed.protocol !== 'https:' && !isLoopbackHostname(parsed.hostname)) {
    throw new MastodonError(
      'Por seguridad, el servidor Mastodon debe usar HTTPS. Solo se permite HTTP en localhost/127.0.0.1.',
      { code: 'BAD_INSTANCE' }
    );
  }
  return parsed.origin;
}

function normalizeToken(input) {
  let value = String(input || '').trim();
  value = value
    .replace(/^Authorization:\s*/i, '')
    .replace(/^Bearer\s+/i, '')
    .trim()
    .replace(/^['"]|['"]$/g, '');
  if (!value) {
    throw new MastodonError('Pega el token de acceso de Mastodon.', { code: 'BAD_TOKEN' });
  }
  if (/\s/.test(value)) {
    throw new MastodonError('El token de acceso no puede contener espacios.', { code: 'BAD_TOKEN' });
  }
  return value;
}

function graphemeLength(value) {
  const source = String(value || '');
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    let count = 0;
    for (const _ of segmenter.segment(source)) count += 1;
    return count;
  }
  return Array.from(source).length;
}

function weightedLength(text, reservedPerUrl = DEFAULT_RESERVED_PER_URL) {
  const source = String(text || '');
  const reserved = Number(reservedPerUrl) || DEFAULT_RESERVED_PER_URL;
  let count = graphemeLength(source);

  const urlRe = /https?:\/\/[^\s]+/g;
  let match;
  while ((match = urlRe.exec(source)) !== null) {
    const core = match[0].replace(/[.,!?;:…)\]}'"]+$/u, '');
    if (!core) continue;
    count += reserved - graphemeLength(core);
  }

  const mentionRe = /(^|[^\p{L}\p{N}_])@([\p{L}\p{N}_]+)(?:@[A-Za-z0-9.-]+)/gu;
  while ((match = mentionRe.exec(source)) !== null) {
    const full = match[0].slice(match[1].length);
    const username = `@${match[2]}`;
    count += graphemeLength(username) - graphemeLength(full);
  }
  return count;
}

function errorForResponse(status, data, text) {
  const detail = (data && (data.error || data.error_description || data.message)) || (text ? text.slice(0, 300) : '');
  const suffix = detail ? `: ${detail}` : '';
  if (status === 401) {
    return new MastodonError(
      'El token de acceso de Mastodon no es válido. Revisa la configuración en Ajustes.',
      { status, code: 'AUTH' }
    );
  }
  if (status === 403) {
    const scopeIssue = /scope|permission/i.test(detail || '');
    return new MastodonError(
      scopeIssue
        ? 'El token de Mastodon no tiene los permisos necesarios. Crea la aplicación con los scopes read:accounts, write:statuses y write:media (o read y write) y pega un token nuevo.'
        : `Mastodon denegó la petición${suffix}. Revisa el estado de tu cuenta o la configuración en Ajustes.`,
      { status, code: 'AUTH' }
    );
  }
  if (status === 422) {
    return new MastodonError(`Mastodon rechazó la publicación${suffix}.`, {
      status,
      code: 'VALIDATION'
    });
  }
  if (status === 429) {
    return new MastodonError(
      'Mastodon está limitando las peticiones. Espera unos segundos y vuelve a intentarlo.',
      { status, code: 'RATE_LIMIT' }
    );
  }
  if (status === 404) {
    return new MastodonError('El recurso de Mastodon no existe. Revisa la URL del servidor.', {
      status,
      code: 'NOT_FOUND'
    });
  }
  if (status >= 500) {
    return new MastodonError('El servidor Mastodon no está disponible temporalmente. Vuelve a intentarlo.', {
      status,
      code: 'SERVER'
    });
  }
  return new MastodonError(`Mastodon respondió ${status}${suffix}.`, { status, code: 'HTTP' });
}

async function request(settings, method, apiPath, options = {}) {
  const base = normalizeInstanceUrl(settings.instanceUrl);
  const token = normalizeToken(settings.token);
  const { json, body, headers = {}, timeout = TIMEOUT_MS } = options;
  const requestHeaders = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
    ...headers
  };
  let finalBody = body;
  if (json !== undefined) {
    requestHeaders['Content-Type'] = 'application/json';
    finalBody = JSON.stringify(json);
  }
  let response;
  try {
    response = await fetch(`${base}${apiPath}`, {
      method,
      headers: requestHeaders,
      body: finalBody,
      signal: AbortSignal.timeout(timeout)
    });
  } catch {
    throw new MastodonError('No se pudo conectar con Mastodon. Comprueba tu conexión a internet.', {
      code: 'NETWORK'
    });
  }
  let text = '';
  try {
    text = await response.text();
  } catch {
    throw new MastodonError('No se pudo conectar con Mastodon. Comprueba tu conexión a internet.', {
      code: 'NETWORK'
    });
  }
  let data = null;
  if (text.trim()) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!response.ok) throw errorForResponse(response.status, data, text);
  return { status: response.status, data: data ?? {} };
}

async function verifyConnection({ instanceUrl, token }) {
  const settings = {
    instanceUrl: normalizeInstanceUrl(instanceUrl),
    token: normalizeToken(token)
  };
  const { data } = await request(settings, 'GET', '/api/v1/accounts/verify_credentials');
  if (!data || !data.id) {
    throw new MastodonError('Mastodon no devolvió los datos de tu cuenta.', { code: 'UNEXPECTED' });
  }
  return {
    instanceUrl: settings.instanceUrl,
    token: settings.token,
    accountId: String(data.id),
    username: String(data.username || ''),
    acct: String(data.acct || data.username || ''),
    displayName: String(data.display_name || ''),
    accountUrl: String(data.url || '')
  };
}

async function getInstanceConfig(settings) {
  let data = null;
  try {
    const result = await request(settings, 'GET', '/api/v2/instance');
    data = result.data;
  } catch (error) {
    if (error instanceof MastodonError && error.status === 404) {
      const fallback = await request(settings, 'GET', '/api/v1/instance');
      data = fallback.data;
    } else {
      throw error;
    }
  }
  const statuses = data?.configuration?.statuses || {};
  const maxCharacters =
    Number(statuses.max_characters || data?.max_toot_chars || DEFAULT_MAX_CHARACTERS) ||
    DEFAULT_MAX_CHARACTERS;
  const reservedPerUrl =
    Number(statuses.characters_reserved_per_url || DEFAULT_RESERVED_PER_URL) ||
    DEFAULT_RESERVED_PER_URL;
  const maxMediaAttachments = Number(statuses.max_media_attachments || 4) || 4;
  return {
    maxCharacters,
    reservedPerUrl,
    maxMediaAttachments,
    title: String(data?.title || '')
  };
}

async function uploadMedia(settings, filePath, options = {}) {
  const base = normalizeInstanceUrl(settings.instanceUrl);
  const token = normalizeToken(settings.token);
  const { description = '', pollIntervalMs = 500, maxPollAttempts = 40 } = options;

  let stat = null;
  try {
    stat = fs.statSync(filePath);
  } catch {
    stat = null;
  }
  if (!stat || !stat.isFile()) {
    throw new MastodonError('No se encontró la imagen para adjuntar a Mastodon.', {
      code: 'IMAGE_NOT_FOUND'
    });
  }
  if (stat.size > MAX_IMAGE_BYTES) {
    throw new MastodonError('La imagen supera los 25 MB permitidos por la aplicación.', {
      code: 'IMAGE_TOO_LARGE'
    });
  }
  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_BY_EXT[ext];
  if (!mime) {
    throw new MastodonError('Formato de imagen no admitido para Mastodon.', {
      code: 'IMAGE_TYPE'
    });
  }

  const bytes = await fs.promises.readFile(filePath);
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: mime }), path.basename(filePath));
  if (description && String(description).trim()) {
    form.append('description', String(description).trim().slice(0, 1500));
  }

  let response;
  try {
    response = await fetch(`${base}/api/v2/media`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      body: form,
      signal: AbortSignal.timeout(MEDIA_TIMEOUT_MS)
    });
  } catch {
    throw new MastodonError('No se pudo subir la imagen a Mastodon. Comprueba tu conexión.', {
      code: 'NETWORK'
    });
  }
  let text = '';
  try {
    text = await response.text();
  } catch {
    throw new MastodonError('No se pudo subir la imagen a Mastodon. Comprueba tu conexión.', {
      code: 'NETWORK'
    });
  }
  let data = null;
  if (text.trim()) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!response.ok) throw errorForResponse(response.status, data, text);

  let media = data || {};
  let processed = response.status !== 202 || Boolean(media.url);
  if (!processed && media.id) {
    for (let attempt = 0; attempt < maxPollAttempts; attempt += 1) {
      await sleep(pollIntervalMs);
      try {
        const poll = await fetch(`${base}/api/v1/media/${encodeURIComponent(media.id)}`, {
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(TIMEOUT_MS)
        });
        const pollText = await poll.text();
        let pollData = null;
        if (pollText.trim()) {
          try {
            pollData = JSON.parse(pollText);
          } catch {
            pollData = null;
          }
        }
        if (poll.ok && pollData) {
          media = { ...media, ...pollData };
          if (media.url) {
            processed = true;
            break;
          }
        } else if (!poll.ok && poll.status !== 202 && poll.status !== 206) {
          throw errorForResponse(poll.status, pollData, pollText);
        }
      } catch (error) {
        if (error instanceof MastodonError && error.code !== 'NETWORK') throw error;
      }
    }
  }
  if (!media || !media.id) {
    throw new MastodonError('Mastodon no devolvió el id de la imagen subida.', {
      code: 'UNEXPECTED'
    });
  }
  if (!processed && !media.url) {
    throw new MastodonError(
      'La imagen sigue procesándose en Mastodon. Espera unos segundos y vuelve a intentarlo.',
      { code: 'MEDIA_PROCESSING' }
    );
  }
  return { id: String(media.id), url: media.url || '', description: media.description || '' };
}

async function postStatus(settings, options = {}) {
  const visibility = String(options.visibility || 'public');
  if (!VISIBILITIES.has(visibility)) {
    throw new MastodonError('La visibilidad seleccionada no es válida.', { code: 'BAD_REQUEST' });
  }
  const status = String(options.status || '');
  const spoilerText = String(options.spoilerText || '').trim().slice(0, 1000);
  const mediaIds = Array.isArray(options.mediaIds)
    ? options.mediaIds.map((id) => String(id)).filter(Boolean)
    : [];
  if (!status.trim() && !mediaIds.length) {
    throw new MastodonError('Escribe el texto del estado o adjunta una imagen.', {
      code: 'BAD_REQUEST'
    });
  }
  const payload = {
    status,
    visibility
  };
  if (spoilerText) payload.spoiler_text = spoilerText;
  if (mediaIds.length) payload.media_ids = mediaIds;
  const headers = {};
  if (options.idempotencyKey) headers['Idempotency-Key'] = String(options.idempotencyKey);
  const retryDelayMs = Number.isFinite(Number(options.retryDelayMs))
    ? Math.max(0, Number(options.retryDelayMs))
    : 600;

  let response = null;
  let attempts = 0;
  for (;;) {
    try {
      response = await request(settings, 'POST', '/api/v1/statuses', {
        json: payload,
        headers,
        timeout: 90000
      });
      break;
    } catch (error) {
      const ambiguous =
        error instanceof MastodonError && (error.code === 'NETWORK' || error.code === 'SERVER');
      // Con Idempotency-Key, Mastodon deduplica el reintento y evita publicar dos veces.
      if (ambiguous && options.idempotencyKey && attempts < 1) {
        attempts += 1;
        await sleep(retryDelayMs);
        continue;
      }
      if (ambiguous) {
        throw new MastodonError(
          'No se pudo confirmar si el estado se publicó en Mastodon. Comprueba tu perfil antes de reintentar para no duplicarlo.',
          { code: error.code, status: error.status }
        );
      }
      throw error;
    }
  }
  const data = response ? response.data : null;
  if (!data || !data.id) {
    throw new MastodonError('Mastodon no devolvió el estado publicado.', { code: 'UNEXPECTED' });
  }
  return {
    id: String(data.id),
    url: String(data.url || data.uri || ''),
    uri: String(data.uri || ''),
    visibility: String(data.visibility || visibility),
    createdAt: data.created_at || null
  };
}

async function deleteMedia(settings, mediaId) {
  if (!mediaId) return false;
  await request(settings, 'DELETE', `/api/v1/media/${encodeURIComponent(String(mediaId))}`);
  return true;
}

module.exports = {
  MastodonError,
  isLoopbackHostname,
  normalizeInstanceUrl,
  normalizeToken,
  graphemeLength,
  weightedLength,
  verifyConnection,
  getInstanceConfig,
  uploadMedia,
  deleteMedia,
  postStatus,
  DEFAULT_MAX_CHARACTERS,
  DEFAULT_RESERVED_PER_URL,
  VISIBILITIES
};

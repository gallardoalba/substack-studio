const FREE_BASE = 'https://api-free.deepl.com';
const PRO_BASE = 'https://api.deepl.com';
const TIMEOUT_MS = 60000;
const MAX_BATCH_TEXTS = 20;
const MAX_BATCH_BYTES = 90000;
const MAX_SINGLE_TEXT_BYTES = 100000;
const MAX_RETRIES_429 = 2;
const VALID_FORMALITIES = new Set(['prefer_more', 'prefer_less']);

class DeepLError extends Error {
  constructor(message, { status = null, code = 'ERROR' } = {}) {
    super(message);
    this.name = 'DeepLError';
    this.status = status;
    this.code = code;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sleepWithSignal(ms, signal) {
  if (!signal) return sleep(ms);
  if (signal.aborted) {
    return Promise.reject(new DeepLError('Traducción cancelada.', { code: 'ABORTED' }));
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      cleanup();
      reject(new DeepLError('Traducción cancelada.', { code: 'ABORTED' }));
    };
    const cleanup = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function normalizeApiKey(input) {
  let value = String(input || '').trim();
  value = value
    .replace(/^Authorization:\s*/i, '')
    .replace(/^DeepL-Auth-Key:?\s*/i, '');
  value = value.trim().replace(/^['"]|['"]$/g, '');
  if (!value) {
    throw new DeepLError('Escribe la clave de API de DeepL.', { code: 'BAD_KEY' });
  }
  if (/\s/.test(value)) {
    throw new DeepLError('La clave de API de DeepL no puede contener espacios.', { code: 'BAD_KEY' });
  }
  return value;
}

function isFreeKey(apiKey) {
  return /:fx$/i.test(String(apiKey || ''));
}

function planFor(apiKey) {
  return isFreeKey(apiKey) ? 'Free' : 'Pro';
}

const resolvedEndpoints = new Map();

function endpointOverride() {
  const override = String(process.env.WRITEFREELY_STUDIO_DEEPL_BASE || '').trim();
  return override ? override.replace(/\/+$/, '') : '';
}

function baseCandidates(apiKey) {
  const override = endpointOverride();
  if (override) return [override];
  const primary = isFreeKey(apiKey) ? FREE_BASE : PRO_BASE;
  const alternate = primary === FREE_BASE ? PRO_BASE : FREE_BASE;
  const resolved = resolvedEndpoints.get(apiKey);
  if (resolved) {
    const list = [resolved];
    for (const base of [primary, alternate]) {
      if (!list.includes(base)) list.push(base);
    }
    return list;
  }
  return [primary, alternate];
}

function baseUrlFor(apiKey) {
  return baseCandidates(apiKey)[0];
}

function currentPlan(apiKey) {
  if (!endpointOverride()) {
    const resolved = resolvedEndpoints.get(apiKey);
    if (resolved === FREE_BASE) return 'Free';
    if (resolved === PRO_BASE) return 'Pro';
  }
  return planFor(apiKey);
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

function errorForResponse(status, data, text) {
  const detail = (data && (data.message || data.error)) || (text ? text.slice(0, 300) : '');
  const suffix = detail ? ` (${detail})` : '';
  if (status === 400) {
    return new DeepLError(
      `DeepL rechazó la petición${suffix}. Revisa el idioma y las opciones seleccionadas y vuelve a intentarlo.`,
      { status, code: 'BAD_REQUEST' }
    );
  }
  if (status === 401 || status === 403) {
    return new DeepLError(
      'La clave de API de DeepL no es válida o no corresponde al plan seleccionado (Free/Pro). Revisa la clave en Ajustes.',
      { status, code: 'AUTH' }
    );
  }
  if (status === 404) {
    return new DeepLError('El recurso de DeepL no existe. Revisa la clave y el endpoint configurados.', {
      status,
      code: 'NOT_FOUND'
    });
  }
  if (status === 429) {
    return new DeepLError(
      'DeepL está recibiendo demasiadas peticiones. Espera unos segundos y vuelve a intentarlo.',
      { status, code: 'RATE_LIMIT' }
    );
  }
  if (status === 456) {
    return new DeepLError(
      'Se agotó la cuota de caracteres de tu plan de DeepL. Amplía el plan o espera al próximo periodo.',
      { status, code: 'QUOTA' }
    );
  }
  if (status >= 500) {
    return new DeepLError('DeepL no está disponible temporalmente. Vuelve a intentarlo en unos minutos.', {
      status,
      code: 'SERVER'
    });
  }
  return new DeepLError(`DeepL respondió ${status}${suffix}.`, { status, code: 'HTTP' });
}

async function deeplRequest(apiKey, method, apiPath, body, options = {}) {
  const key = normalizeApiKey(apiKey);
  const { signal = null } = options;
  const candidates = baseCandidates(key);
  let authError = null;

  for (let baseIndex = 0; baseIndex < candidates.length; baseIndex += 1) {
    const base = candidates[baseIndex];
    let attempt = 0;

    for (;;) {
      if (signal?.aborted) {
        throw new DeepLError('Traducción cancelada.', { code: 'ABORTED' });
      }
      const timeoutSignal = AbortSignal.timeout(TIMEOUT_MS);
      const combinedSignal = signal ? AbortSignal.any([timeoutSignal, signal]) : timeoutSignal;
      const headers = {
        Authorization: `DeepL-Auth-Key ${key}`,
        Accept: 'application/json'
      };
      if (body !== undefined) headers['Content-Type'] = 'application/json';

      let response;
      try {
        response = await fetch(`${base}${apiPath}`, {
          method,
          headers,
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: combinedSignal
        });
      } catch (error) {
        if (signal?.aborted || error?.name === 'AbortError') {
          throw new DeepLError('Traducción cancelada.', { code: 'ABORTED' });
        }
        if (error?.name === 'TimeoutError') {
          throw new DeepLError('DeepL tardó demasiado en responder. Vuelve a intentarlo.', {
            code: 'TIMEOUT'
          });
        }
        throw new DeepLError('No se pudo conectar con DeepL. Comprueba tu conexión a internet.', {
          code: 'NETWORK'
        });
      }

      let text = '';
      try {
        text = await response.text();
      } catch (error) {
        if (signal?.aborted || error?.name === 'AbortError') {
          throw new DeepLError('Traducción cancelada.', { code: 'ABORTED' });
        }
        if (error?.name === 'TimeoutError') {
          throw new DeepLError('DeepL tardó demasiado en responder. Vuelve a intentarlo.', {
            code: 'TIMEOUT'
          });
        }
        throw new DeepLError('No se pudo conectar con DeepL. Comprueba tu conexión a internet.', {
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

      if (response.ok) {
        if (!endpointOverride()) resolvedEndpoints.set(key, base);
        return data ?? {};
      }

      if (response.status === 429 && attempt < MAX_RETRIES_429) {
        attempt += 1;
        await sleepWithSignal(retryDelayMs(response, attempt), signal);
        continue;
      }

      if ((response.status === 401 || response.status === 403) && baseIndex < candidates.length - 1) {
        // Puede ser una clave Free/Pro en el endpoint equivocado: probamos el otro una vez.
        authError = errorForResponse(response.status, data, text);
        break;
      }

      throw errorForResponse(response.status, data, text);
    }
  }

  throw authError || new DeepLError('No se pudo conectar con DeepL.', { code: 'NETWORK' });
}

async function getUsage(apiKey, options = {}) {
  const key = normalizeApiKey(apiKey);
  const data = await deeplRequest(key, 'GET', '/v2/usage', undefined, options);
  return {
    plan: currentPlan(key),
    characterCount: Number(data.character_count || 0),
    characterLimit: Number(data.character_limit || 0)
  };
}

const languagesCache = new Map();

async function getLanguages(apiKey, { force = false, signal = null } = {}) {
  const key = normalizeApiKey(apiKey);
  const cacheKey = endpointOverride() || resolvedEndpoints.get(key) || baseUrlFor(key);
  if (!force && languagesCache.has(cacheKey)) return languagesCache.get(cacheKey);
  const [sourceData, targetData] = await Promise.all([
    deeplRequest(key, 'GET', '/v2/languages?type=source', undefined, { signal }),
    deeplRequest(key, 'GET', '/v2/languages?type=target', undefined, { signal })
  ]);
  const mappedCacheKey = endpointOverride() || resolvedEndpoints.get(key) || baseUrlFor(key);
  const mapList = (list) =>
    (Array.isArray(list) ? list : []).map((item) => ({
      code: String(item.language || ''),
      name: String(item.name || item.language || ''),
      supportsFormality: Boolean(item.supports_formality)
    }));
  const result = {
    source: mapList(sourceData),
    target: mapList(targetData)
  };
  languagesCache.set(mappedCacheKey, result);
  return result;
}

function baseLanguage(code) {
  return String(code || '').trim().toUpperCase().split('-')[0];
}

async function translateXmlBatchDetailed(apiKey, xmlTexts, options = {}) {
  const key = normalizeApiKey(apiKey);
  const target = String(options.targetLang || '').trim().toUpperCase();
  if (!target) throw new DeepLError('Selecciona un idioma de destino.', { code: 'BAD_LANGUAGE' });
  const source = options.sourceLang ? String(options.sourceLang).trim().toUpperCase() : '';
  if (source && baseLanguage(source) === baseLanguage(target)) {
    throw new DeepLError('El idioma original y el idioma de destino son el mismo.', {
      code: 'SAME_LANGUAGE'
    });
  }
  const formality = options.formality ? String(options.formality).trim() : '';
  if (formality && !VALID_FORMALITIES.has(formality)) {
    throw new DeepLError('La opción de tono de DeepL no es válida.', { code: 'BAD_REQUEST' });
  }
  const context = options.context ? String(options.context).trim().slice(0, 10000) : '';
  const signal = options.signal || null;

  if (!Array.isArray(xmlTexts) || !xmlTexts.length) {
    return { translations: [], detectedSourceLanguage: null };
  }

  const chunks = [];
  let current = [];
  let currentBytes = 0;
  for (const raw of xmlTexts) {
    const value = String(raw ?? '');
    const bytes = Buffer.byteLength(value, 'utf8');
    if (bytes > MAX_SINGLE_TEXT_BYTES) {
      throw new DeepLError('Uno de los textos es demasiado largo para traducirlo con DeepL.', {
        code: 'TOO_LONG'
      });
    }
    if (current.length && (current.length >= MAX_BATCH_TEXTS || currentBytes + bytes > MAX_BATCH_BYTES)) {
      chunks.push(current);
      current = [];
      currentBytes = 0;
    }
    current.push(value);
    currentBytes += bytes;
  }
  if (current.length) chunks.push(current);

  const results = [];
  const detectedCounts = new Map();
  for (const chunk of chunks) {
    let data = null;
    let attempts = 0;
    for (;;) {
      const payload = {
        text: chunk,
        target_lang: target,
        tag_handling: 'xml',
        preserve_formatting: true,
        ignore_tags: ['code']
      };
      if (source) payload.source_lang = source;
      if (formality) payload.formality = formality;
      if (context) payload.context = context;
      try {
        data = await deeplRequest(key, 'POST', '/v2/translate', payload, { signal });
        break;
      } catch (error) {
        const retryable =
          error instanceof DeepLError &&
          (error.code === 'NETWORK' || error.code === 'SERVER' || error.code === 'TIMEOUT');
        if (retryable && attempts < 1 && !signal?.aborted) {
          attempts += 1;
          await sleepWithSignal(600, signal);
          continue;
        }
        throw error;
      }
    }
    const translations = Array.isArray(data.translations) ? data.translations : [];
    if (translations.length !== chunk.length) {
      throw new DeepLError('DeepL devolvió un número inesperado de traducciones.', {
        code: 'UNEXPECTED'
      });
    }
    for (const item of translations) {
      results.push(String(item.text ?? ''));
      if (item.detected_source_language) {
        const detected = String(item.detected_source_language).toUpperCase();
        detectedCounts.set(detected, (detectedCounts.get(detected) || 0) + 1);
      }
    }
  }

  let detectedSourceLanguage = null;
  let best = 0;
  for (const [language, count] of detectedCounts.entries()) {
    if (count > best) {
      best = count;
      detectedSourceLanguage = language;
    }
  }
  return { translations: results, detectedSourceLanguage };
}

async function translateXmlBatch(apiKey, xmlTexts, options = {}) {
  const result = await translateXmlBatchDetailed(apiKey, xmlTexts, options);
  return result.translations;
}

module.exports = {
  DeepLError,
  normalizeApiKey,
  isFreeKey,
  planFor,
  currentPlan,
  baseUrlFor,
  getUsage,
  getLanguages,
  translateXmlBatch,
  translateXmlBatchDetailed,
  MAX_BATCH_TEXTS,
  MAX_BATCH_BYTES,
  MAX_SINGLE_TEXT_BYTES,
  VALID_FORMALITIES
};

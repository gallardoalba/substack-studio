const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const deepl = require('../electron/deepl.cjs');

function withServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, base: `http://127.0.0.1:${server.address().port}` });
    });
  });
}

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return null;
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

test('normaliza la clave y detecta plan Free/Pro', () => {
  assert.equal(deepl.normalizeApiKey('  DeepL-Auth-Key: abc:fx  '), 'abc:fx');
  assert.equal(deepl.normalizeApiKey('Authorization: DeepL-Auth-Key abc:fx'), 'abc:fx');
  assert.equal(deepl.normalizeApiKey('DeepL-Auth-Key abc'), 'abc');
  assert.equal(deepl.normalizeApiKey('"abc"'), 'abc');
  assert.throws(() => deepl.normalizeApiKey('   '), /clave de API/);
  assert.throws(() => deepl.normalizeApiKey('abc def'), /espacios/);
  assert.equal(deepl.isFreeKey('abc:fx'), true);
  assert.equal(deepl.planFor('abc:fx'), 'Free');
  assert.equal(deepl.planFor('abc'), 'Pro');
});

test('getUsage usa el header de autorización y devuelve el consumo', async () => {
  let seen = null;
  const { server, base } = await withServer((req, res) => {
    seen = { method: req.method, url: req.url, auth: req.headers.authorization };
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ character_count: 120, character_limit: 500000 }));
  });
  process.env.WRITEFREELY_STUDIO_DEEPL_BASE = base;
  try {
    const usage = await deepl.getUsage('clave:fx');
    assert.deepEqual(usage, { plan: 'Free', characterCount: 120, characterLimit: 500000 });
    assert.equal(seen.method, 'GET');
    assert.equal(seen.url, '/v2/usage');
    assert.equal(seen.auth, 'DeepL-Auth-Key clave:fx');
  } finally {
    delete process.env.WRITEFREELY_STUDIO_DEEPL_BASE;
    server.close();
  }
});

test('translateXmlBatch envía XML por lotes de como máximo 20 textos', async () => {
  const requests = [];
  const { server, base } = await withServer(async (req, res) => {
    const body = await readJson(req);
    requests.push({ auth: req.headers.authorization, body });
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        translations: body.text.map((text, index) => ({
          detected_source_language: 'ES',
          text: `T${index}:${text}`
        }))
      })
    );
  });
  process.env.WRITEFREELY_STUDIO_DEEPL_BASE = base;
  try {
    const inputs = Array.from({ length: 25 }, (_, index) => `<root>Hola ${index}</root>`);
    const output = await deepl.translateXmlBatch('clave:fx', inputs, {
      targetLang: 'en-us',
      sourceLang: 'es'
    });
    assert.equal(output.length, 25);
    assert.equal(output[0], 'T0:<root>Hola 0</root>');
    assert.equal(output[24], 'T4:<root>Hola 24</root>');
    assert.equal(requests.length, 2);
    assert.equal(requests[0].body.text.length, 20);
    assert.equal(requests[1].body.text.length, 5);
    assert.equal(requests[0].body.target_lang, 'EN-US');
    assert.equal(requests[0].body.source_lang, 'ES');
    assert.equal(requests[0].body.tag_handling, 'xml');
    assert.equal(requests[0].body.preserve_formatting, true);
    assert.deepEqual(requests[0].body.ignore_tags, ['code']);
    assert.equal(requests[0].auth, 'DeepL-Auth-Key clave:fx');
  } finally {
    delete process.env.WRITEFREELY_STUDIO_DEEPL_BASE;
    server.close();
  }
});

test('translateXmlBatch omite source_lang si es automático', async () => {
  let body = null;
  const { server, base } = await withServer(async (req, res) => {
    body = await readJson(req);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ translations: [{ text: body.text[0] }] }));
  });
  process.env.WRITEFREELY_STUDIO_DEEPL_BASE = base;
  try {
    await deepl.translateXmlBatch('clave', ['<root>Hola</root>'], { targetLang: 'DE' });
    assert.equal('source_lang' in body, false);
    assert.equal(body.target_lang, 'DE');
  } finally {
    delete process.env.WRITEFREELY_STUDIO_DEEPL_BASE;
    server.close();
  }
});

test('mapea errores de DeepL a mensajes y códigos claros', async () => {
  const cases = [
    [401, 'AUTH'],
    [456, 'QUOTA'],
    [429, 'RATE_LIMIT'],
    [500, 'SERVER'],
    [400, 'BAD_REQUEST']
  ];
  for (const [status, code] of cases) {
    const { server, base } = await withServer((req, res) => {
      res.statusCode = status;
      if (status === 429) res.setHeader('Retry-After', '0');
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ message: 'detalle' }));
    });
    process.env.WRITEFREELY_STUDIO_DEEPL_BASE = base;
    try {
      await assert.rejects(
        () => deepl.getUsage('clave'),
        (error) => error.code === code && error.status === status && /DeepL/.test(error.message)
      );
    } finally {
      delete process.env.WRITEFREELY_STUDIO_DEEPL_BASE;
      server.close();
    }
  }
});

test('translateXmlBatchDetailed envía opciones y devuelve el idioma detectado', async () => {
  let body = null;
  const { server, base } = await withServer(async (req, res) => {
    body = await readJson(req);
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        translations: [{ detected_source_language: 'ES', text: '<root>Hola</root>' }]
      })
    );
  });
  process.env.WRITEFREELY_STUDIO_DEEPL_BASE = base;
  try {
    const result = await deepl.translateXmlBatchDetailed('clave:fx', ['<root>Hola</root>'], {
      targetLang: 'EN-US',
      sourceLang: '',
      context: 'Artículo sobre pesca',
      formality: 'prefer_more'
    });
    assert.equal(result.translations[0], '<root>Hola</root>');
    assert.equal(result.detectedSourceLanguage, 'ES');
    assert.equal(body.target_lang, 'EN-US');
    assert.equal('source_lang' in body, false);
    assert.equal(body.context, 'Artículo sobre pesca');
    assert.equal(body.formality, 'prefer_more');
    assert.deepEqual(body.ignore_tags, ['code']);
  } finally {
    delete process.env.WRITEFREELY_STUDIO_DEEPL_BASE;
    server.close();
  }
});

test('rechaza origen y destino equivalentes y opciones de tono inválidas', async () => {
  await assert.rejects(
    () => deepl.translateXmlBatch('clave', ['<root>Hola</root>'], { targetLang: 'ES', sourceLang: 'es' }),
    (error) => error.code === 'SAME_LANGUAGE'
  );
  await assert.rejects(
    () => deepl.translateXmlBatch('clave', ['<root>Hola</root>'], { targetLang: 'EN-US', formality: 'otro' }),
    (error) => error.code === 'BAD_REQUEST'
  );
});

test('reintenta 429 respetando Retry-After y termina con éxito', async () => {
  let calls = 0;
  const { server, base } = await withServer(async (req, res) => {
    calls += 1;
    res.setHeader('Content-Type', 'application/json');
    if (calls === 1) {
      res.statusCode = 429;
      res.setHeader('Retry-After', '0');
      res.end(JSON.stringify({ message: 'slow down' }));
    } else {
      res.end(JSON.stringify({ translations: [{ text: '<root>Hola</root>' }] }));
    }
  });
  process.env.WRITEFREELY_STUDIO_DEEPL_BASE = base;
  try {
    const result = await deepl.translateXmlBatch('clave:fx', ['<root>Hola</root>'], {
      targetLang: 'EN-US'
    });
    assert.equal(result[0], '<root>Hola</root>');
    assert.equal(calls, 2);
  } finally {
    delete process.env.WRITEFREELY_STUDIO_DEEPL_BASE;
    server.close();
  }
});

test('reintenta solo el lote fallido y conserva los lotes anteriores', async () => {
  const requests = [];
  let failedSecond = false;
  const { server, base } = await withServer(async (req, res) => {
    const body = await readJson(req);
    requests.push(body.text.length);
    res.setHeader('Content-Type', 'application/json');
    if (requests.length === 2 && !failedSecond) {
      failedSecond = true;
      res.statusCode = 500;
      res.end(JSON.stringify({ message: 'fallo temporal' }));
      return;
    }
    res.end(
      JSON.stringify({
        translations: body.text.map((text, index) => ({ text: `${body.text.length}:${text}:${index}` }))
      })
    );
  });
  process.env.WRITEFREELY_STUDIO_DEEPL_BASE = base;
  try {
    const inputs = Array.from({ length: 25 }, (_, index) => `<root>Hola ${index}</root>`);
    const output = await deepl.translateXmlBatch('clave:fx', inputs, { targetLang: 'EN-US' });
    assert.equal(output.length, 25);
    assert.deepEqual(requests, [20, 5, 5]);
    assert.equal(output[0], '20:<root>Hola 0</root>:0');
    assert.equal(output[24], '5:<root>Hola 24</root>:4');
  } finally {
    delete process.env.WRITEFREELY_STUDIO_DEEPL_BASE;
    server.close();
  }
});

test('agrupa por bytes UTF-8 además de por número de textos', async () => {
  const requests = [];
  const { server, base } = await withServer(async (req, res) => {
    const body = await readJson(req);
    requests.push(body.text.length);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ translations: body.text.map((text) => ({ text })) }));
  });
  process.env.WRITEFREELY_STUDIO_DEEPL_BASE = base;
  try {
    const chinese = `<root>${'中'.repeat(10000)}</root>`;
    const output = await deepl.translateXmlBatch('clave:fx', [chinese, chinese, chinese, chinese], {
      targetLang: 'EN-US'
    });
    assert.equal(output.length, 4);
    assert.deepEqual(requests, [2, 2]);
  } finally {
    delete process.env.WRITEFREELY_STUDIO_DEEPL_BASE;
    server.close();
  }
});

test('getLanguages devuelve idiomas y soporte de tono, con caché', async () => {
  let calls = 0;
  const { server, base } = await withServer((req, res) => {
    calls += 1;
    res.setHeader('Content-Type', 'application/json');
    if (req.url.includes('type=source')) {
      res.end(JSON.stringify([{ language: 'ES', name: 'Spanish' }]));
    } else {
      res.end(
        JSON.stringify([
          { language: 'ES', name: 'Spanish', supports_formality: true },
          { language: 'EN-US', name: 'English (American)', supports_formality: false }
        ])
      );
    }
  });
  process.env.WRITEFREELY_STUDIO_DEEPL_BASE = base;
  try {
    const first = await deepl.getLanguages('clave:fx');
    assert.equal(first.source[0].code, 'ES');
    assert.equal(first.target[0].supportsFormality, true);
    assert.equal(first.target[1].supportsFormality, false);
    const second = await deepl.getLanguages('clave:fx');
    assert.deepEqual(second, first);
    assert.equal(calls, 2, 'la segunda llamada debe salir de la caché');
  } finally {
    delete process.env.WRITEFREELY_STUDIO_DEEPL_BASE;
    server.close();
  }
});

test('la señal de cancelación aborta antes de llamar a la API', async () => {
  let calls = 0;
  const { server, base } = await withServer((req, res) => {
    calls += 1;
    res.end(JSON.stringify({ translations: [] }));
  });
  process.env.WRITEFREELY_STUDIO_DEEPL_BASE = base;
  const controller = new AbortController();
  controller.abort();
  try {
    await assert.rejects(
      () =>
        deepl.translateXmlBatch(
          'clave:fx',
          ['<root>Hola</root>'],
          { targetLang: 'EN-US', signal: controller.signal }
        ),
      (error) => error.code === 'ABORTED'
    );
    assert.equal(calls, 0);
  } finally {
    delete process.env.WRITEFREELY_STUDIO_DEEPL_BASE;
    server.close();
  }
});

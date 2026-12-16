const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const mastodon = require('../electron/mastodon.cjs');

function withServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, base: `http://127.0.0.1:${server.address().port}` });
    });
  });
}

async function readRaw(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

function json(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(data));
}

test('normaliza instancia y token', () => {
  assert.equal(mastodon.normalizeInstanceUrl('freiburg.social/@Obdachloser'), 'https://freiburg.social');
  assert.equal(mastodon.normalizeInstanceUrl('https://freiburg.social/@Obdachloser'), 'https://freiburg.social');
  assert.equal(mastodon.normalizeInstanceUrl('http://127.0.0.1:3000'), 'http://127.0.0.1:3000');
  assert.throws(() => mastodon.normalizeInstanceUrl(''), /URL/);
  assert.equal(mastodon.normalizeToken('Bearer abc123'), 'abc123');
  assert.equal(mastodon.normalizeToken('Authorization: Bearer abc123'), 'abc123');
  assert.equal(mastodon.normalizeToken('"abc123"'), 'abc123');
  assert.throws(() => mastodon.normalizeToken('   '), /token/);
  assert.throws(() => mastodon.normalizeToken('abc def'), /espacios/);
});

test('calcula la longitud ponderada de Mastodon con URLs, grafemas y menciones', () => {
  assert.equal(mastodon.weightedLength('Hola', 23), 4);
  assert.equal(mastodon.weightedLength('Hola https://example.com/a/muy/larga', 23), 5 + 23);
  assert.equal(mastodon.weightedLength('https://x.co', 23), 23);
  assert.equal(mastodon.weightedLength('https://x.co.', 23), 23 + 1);
  assert.equal(mastodon.weightedLength('😀😀', 23), 2);
  assert.equal(mastodon.weightedLength('👨‍👩‍👧‍👦'), 1);
  assert.equal(mastodon.weightedLength('Hola @usuario@ejemplo.social'), 5 + 8);
});

test('verifyConnection valida el token y devuelve la cuenta', async () => {
  let seen = null;
  const { server, base } = await withServer((req, res) => {
    seen = { url: req.url, auth: req.headers.authorization };
    json(res, 200, {
      id: '117790551144029943',
      username: 'Obdachloser',
      acct: 'Obdachloser',
      display_name: 'Ein Obdachloser',
      url: 'https://freiburg.social/@Obdachloser'
    });
  });
  try {
    const result = await mastodon.verifyConnection({ instanceUrl: base, token: 'tok' });
    assert.equal(result.accountId, '117790551144029943');
    assert.equal(result.acct, 'Obdachloser');
    assert.equal(result.displayName, 'Ein Obdachloser');
    assert.equal(seen.url, '/api/v1/accounts/verify_credentials');
    assert.equal(seen.auth, 'Bearer tok');
  } finally {
    server.close();
  }
});

test('getInstanceConfig lee límites de v2 y tiene fallback a v1', async () => {
  const { server, base } = await withServer((req, res) => {
    if (req.url === '/api/v2/instance') {
      return json(res, 200, {
        title: 'freiburg.social',
        configuration: {
          statuses: {
            max_characters: 2500,
            max_media_attachments: 4,
            characters_reserved_per_url: 23
          }
        }
      });
    }
    return json(res, 404, { error: 'not found' });
  });
  try {
    const config = await mastodon.getInstanceConfig({ instanceUrl: base, token: 'tok' });
    assert.equal(config.maxCharacters, 2500);
    assert.equal(config.reservedPerUrl, 23);
    assert.equal(config.title, 'freiburg.social');
  } finally {
    server.close();
  }

  const fallback = await withServer((req, res) => {
    if (req.url === '/api/v2/instance') return json(res, 404, { error: 'not found' });
    return json(res, 200, { max_toot_chars: 777 });
  });
  try {
    const config = await mastodon.getInstanceConfig({ instanceUrl: fallback.base, token: 'tok' });
    assert.equal(config.maxCharacters, 777);
    assert.equal(config.reservedPerUrl, 23);
  } finally {
    fallback.server.close();
  }
});

test('postStatus envía texto, visibilidad, CW, medios e Idempotency-Key', async () => {
  let body = null;
  let headers = null;
  const { server, base } = await withServer(async (req, res) => {
    headers = req.headers;
    body = JSON.parse((await readRaw(req)).toString('utf8'));
    json(res, 200, {
      id: '999',
      url: 'https://freiburg.social/@Obdachloser/999',
      visibility: body.visibility,
      created_at: '2026-01-01T00:00:00.000Z'
    });
  });
  try {
    const posted = await mastodon.postStatus(
      { instanceUrl: base, token: 'tok' },
      {
        status: 'Hola mundo',
        visibility: 'unlisted',
        spoilerText: 'Aviso',
        mediaIds: ['m1'],
        idempotencyKey: 'key-1'
      }
    );
    assert.equal(posted.id, '999');
    assert.equal(posted.url, 'https://freiburg.social/@Obdachloser/999');
    assert.equal(body.status, 'Hola mundo');
    assert.equal(body.visibility, 'unlisted');
    assert.equal(body.spoiler_text, 'Aviso');
    assert.deepEqual(body.media_ids, ['m1']);
    assert.equal(headers['idempotency-key'], 'key-1');
    assert.equal(headers.authorization, 'Bearer tok');
  } finally {
    server.close();
  }
});

test('postStatus valida visibilidad y contenido vacío', async () => {
  await assert.rejects(
    () => mastodon.postStatus({ instanceUrl: 'http://127.0.0.1:1', token: 'tok' }, { status: '' }),
    (error) => error.code === 'BAD_REQUEST'
  );
  await assert.rejects(
    () =>
      mastodon.postStatus(
        { instanceUrl: 'http://127.0.0.1:1', token: 'tok' },
        { status: 'Hola', visibility: 'inventada' }
      ),
    (error) => error.code === 'BAD_REQUEST'
  );
});

test('mapea errores de Mastodon a mensajes y códigos claros', async () => {
  const cases = [
    [401, 'AUTH'],
    [422, 'VALIDATION'],
    [429, 'RATE_LIMIT'],
    [500, 'SERVER']
  ];
  for (const [status, code] of cases) {
    const { server, base } = await withServer((req, res) => {
      json(res, status, { error: 'detalle de error' });
    });
    try {
      await assert.rejects(
        () => mastodon.verifyConnection({ instanceUrl: base, token: 'tok' }),
        (error) => error.code === code && error.status === status
      );
    } finally {
      server.close();
    }
  }
});

test('uploadMedia envía multipart, descripción y sondea si devuelve 202', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-masto-'));
  const file = path.join(dir, 'portada.png');
  fs.writeFileSync(file, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  let uploadBody = '';
  let uploadContentType = '';
  let uploadDescription = '';
  let polls = 0;
  const { server, base } = await withServer(async (req, res) => {
    if (req.url === '/api/v2/media' && req.method === 'POST') {
      uploadContentType = req.headers['content-type'] || '';
      const raw = await readRaw(req);
      uploadBody = raw.toString('latin1');
      const match = /\r\n\r\n([\s\S]*?)\r\n--/.exec(uploadBody);
      uploadDescription = uploadBody;
      json(res, 202, { id: 'm1' });
      return;
    }
    if (req.url === '/api/v1/media/m1' && req.method === 'GET') {
      polls += 1;
      if (polls === 1) {
        res.statusCode = 206;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ id: 'm1' }));
      } else {
        json(res, 200, { id: 'm1', url: 'https://cdn.test/m1.png', description: 'Portada' });
      }
      return;
    }
    json(res, 404, { error: 'not found' });
  });
  try {
    const media = await mastodon.uploadMedia(
      { instanceUrl: base, token: 'tok' },
      file,
      { description: 'Portada', pollIntervalMs: 1, maxPollAttempts: 5 }
    );
    assert.equal(media.id, 'm1');
    assert.equal(media.url, 'https://cdn.test/m1.png');
    assert.match(uploadContentType, /^multipart\/form-data; boundary=/);
    assert.ok(uploadBody.includes('filename="portada.png"'));
    assert.ok(uploadBody.includes('Portada'));
    assert.equal(polls, 2);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('postStatus reintenta una vez con el mismo Idempotency-Key ante 5xx', async () => {
  let calls = 0;
  const keys = [];
  const { server, base } = await withServer(async (req, res) => {
    calls += 1;
    keys.push(req.headers['idempotency-key']);
    await readRaw(req);
    if (calls === 1) return json(res, 500, { error: 'fallo temporal' });
    return json(res, 200, { id: '777', url: 'https://x/@u/777', visibility: 'public' });
  });
  try {
    const posted = await mastodon.postStatus(
      { instanceUrl: base, token: 'tok' },
      { status: 'Hola', idempotencyKey: 'clave-fija', retryDelayMs: 1 }
    );
    assert.equal(posted.id, '777');
    assert.equal(calls, 2);
    assert.deepEqual(keys, ['clave-fija', 'clave-fija']);
  } finally {
    server.close();
  }
});

test('postStatus no reintenta sin Idempotency-Key', async () => {
  let calls = 0;
  const { server, base } = await withServer(async (req, res) => {
    calls += 1;
    await readRaw(req);
    json(res, 500, { error: 'fallo' });
  });
  try {
    await assert.rejects(
      () => mastodon.postStatus({ instanceUrl: base, token: 'tok' }, { status: 'Hola', retryDelayMs: 1 }),
      (error) => error.code === 'SERVER'
    );
    assert.equal(calls, 1);
  } finally {
    server.close();
  }
});


test('deleteMedia llama a DELETE /api/v1/media/:id', async () => {
  let seen = null;
  const { server, base } = await withServer((req, res) => {
    seen = { method: req.method, url: req.url, auth: req.headers.authorization };
    res.statusCode = 200;
    res.end(JSON.stringify({}));
  });
  try {
    const result = await mastodon.deleteMedia({ instanceUrl: base, token: 'tok' }, 'media-9');
    assert.equal(result, true);
    assert.equal(seen.method, 'DELETE');
    assert.equal(seen.url, '/api/v1/media/media-9');
    assert.equal(seen.auth, 'Bearer tok');
  } finally {
    server.close();
  }
});

test('distingue un 403 por scopes de un 403 por cuenta suspendida', async () => {
  const scopeServer = await withServer((req, res) => {
    json(res, 403, { error: 'This action is outside the authorized scopes' });
  });
  try {
    await assert.rejects(
      () => mastodon.verifyConnection({ instanceUrl: scopeServer.base, token: 'tok' }),
      (error) => error.code === 'AUTH' && /scopes/.test(error.message)
    );
  } finally {
    scopeServer.server.close();
  }

  const suspendedServer = await withServer((req, res) => {
    json(res, 403, { error: 'Your account is suspended' });
  });
  try {
    await assert.rejects(
      () => mastodon.verifyConnection({ instanceUrl: suspendedServer.base, token: 'tok' }),
      (error) => error.code === 'AUTH' && /denegó la petición/.test(error.message) && !/scopes/.test(error.message)
    );
  } finally {
    suspendedServer.server.close();
  }
});

test('normalizeInstanceUrl exige HTTPS fuera de loopback', () => {
  assert.equal(mastodon.normalizeInstanceUrl('http://localhost:3000'), 'http://localhost:3000');
  assert.equal(mastodon.normalizeInstanceUrl('http://127.0.0.1:3000'), 'http://127.0.0.1:3000');
  assert.throws(() => mastodon.normalizeInstanceUrl('http://freiburg.social'), /HTTPS/);
  assert.throws(
    () => mastodon.normalizeInstanceUrl('https://usuario:clave@freiburg.social'),
    /usuario ni contraseña/
  );
});

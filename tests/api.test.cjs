const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const api = require('../electron/api.cjs');

test('normalizePublicationUrl normaliza dominios y rutas', () => {
  assert.equal(api.normalizePublicationUrl('mipub.substack.com/'), 'https://mipub.substack.com');
  assert.equal(api.normalizePublicationUrl('https://mipub.substack.com/publish/home'), 'https://mipub.substack.com');
  assert.equal(api.normalizePublicationUrl('http://localhost:3000'), 'http://localhost:3000');
  assert.throws(() => api.normalizePublicationUrl(''), /URL/);
});

test('normalizeCookie acepta el valor o la cabecera completa', () => {
  assert.equal(api.normalizeCookie('s%3Aabc.def'), 's%3Aabc.def');
  assert.equal(api.normalizeCookie('connect.sid=s%3Aabc.def; foo=bar'), 's%3Aabc.def');
  assert.equal(api.normalizeCookie('Cookie: connect.sid=s%3Axyz'), 's%3Axyz');
  assert.equal(api.normalizeCookie('s:abc.def'), 's%3Aabc.def');
  assert.throws(() => api.normalizeCookie('   '), /connect.sid/);
});

function withServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, base: `http://127.0.0.1:${port}` });
    });
  });
}

test('verifyConnection descubre publicación y usuario', async () => {
  const requests = [];
  const { server, base } = await withServer((req, res) => {
    requests.push({ method: req.method, url: req.url, cookie: req.headers.cookie, ua: req.headers['user-agent'] });
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/api/v1/subscription') {
      res.end(JSON.stringify({ publication_id: 1234, user_id: 5678 }));
    } else if (req.url === '/api/v1/publication') {
      res.end(JSON.stringify({ name: 'Mi Newsletter', subdomain: 'mi' }));
    } else {
      res.statusCode = 404;
      res.end('{}');
    }
  });

  try {
    const result = await api.verifyConnection({ publicationUrl: base, cookie: 's%3Atest' });
    assert.equal(result.publicationId, 1234);
    assert.equal(result.userId, 5678);
    assert.equal(result.publicationName, 'Mi Newsletter');
    assert.equal(requests[0].cookie, 'connect.sid=s%3Atest');
    assert.match(requests[0].ua, /Mozilla/);
  } finally {
    server.close();
  }
});

test('las respuestas 401 producen error AUTH', async () => {
  const { server, base } = await withServer((req, res) => {
    res.statusCode = 401;
    res.end(JSON.stringify({ error: 'Unauthorized' }));
  });
  try {
    await assert.rejects(
      () => api.getDraft({ publicationUrl: base, cookie: 's%3Atest' }, 99),
      (error) => error.code === 'AUTH' && error.status === 401
    );
  } finally {
    server.close();
  }
});

test('reintenta GET ante errores 5xx y devuelve la respuesta final', async () => {
  let calls = 0;
  const { server, base } = await withServer((req, res) => {
    calls += 1;
    res.setHeader('Content-Type', 'application/json');
    if (calls === 1) {
      res.statusCode = 500;
      res.end(JSON.stringify({ error: 'boom' }));
    } else {
      res.end(JSON.stringify({ publication_id: 1, user_id: 2 }));
    }
  });
  try {
    const result = await api.request(
      { publicationUrl: base, cookie: 's%3Atest' },
      'GET',
      '/subscription'
    );
    assert.equal(result.user_id, 2);
    assert.equal(calls, 2);
  } finally {
    server.close();
  }
});

test('no reintenta POST ante 5xx para evitar duplicados', async () => {
  let calls = 0;
  const { server, base } = await withServer((req, res) => {
    calls += 1;
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'boom' }));
  });
  try {
    await assert.rejects(
      () => api.createDraft({ publicationUrl: base, cookie: 's%3Atest' }, { draft_title: 'Hola' }),
      (error) => error.status === 500 && error.code === 'HTTP'
    );
    assert.equal(calls, 1);
  } finally {
    server.close();
  }
});

test('reintenta POST ante 429 respetando Retry-After', async () => {
  let calls = 0;
  const { server, base } = await withServer((req, res) => {
    calls += 1;
    res.setHeader('Content-Type', 'application/json');
    if (calls === 1) {
      res.statusCode = 429;
      res.setHeader('Retry-After', '0');
      res.end(JSON.stringify({ error: 'slow down' }));
    } else {
      res.end(JSON.stringify({ id: 88 }));
    }
  });
  try {
    const result = await api.createDraft(
      { publicationUrl: base, cookie: 's%3Atest' },
      { draft_title: 'Hola' }
    );
    assert.equal(result.id, 88);
    assert.equal(calls, 2);
  } finally {
    server.close();
  }
});

test('normalizePublicationUrl exige HTTPS fuera de loopback', () => {
  assert.equal(api.normalizePublicationUrl('http://localhost:3000'), 'http://localhost:3000');
  assert.equal(api.normalizePublicationUrl('http://127.0.0.1:3000'), 'http://127.0.0.1:3000');
  assert.equal(api.normalizePublicationUrl('http://[::1]:3000'), 'http://[::1]:3000');
  assert.throws(
    () => api.normalizePublicationUrl('http://mi-publicacion.substack.com'),
    /HTTPS/
  );
  assert.throws(
    () => api.normalizePublicationUrl('https://usuario:clave@mi-publicacion.substack.com'),
    /usuario ni contraseña/
  );
  assert.throws(() => api.normalizePublicationUrl('ftp://mi-publicacion.substack.com'), /URL/);
});

test('uploadImage rechaza extensiones no admitidas antes de leer el archivo', async () => {
  await assert.rejects(
    () => api.uploadImage({ publicationUrl: 'https://example.substack.com', cookie: 's%3Atest' }, '/tmp/nota.txt'),
    (error) =>
      error.code === 'IMAGE_TYPE' &&
      /Formato de imagen no admitido/.test(error.message) &&
      /nota\.txt/.test(error.message)
  );
});

test('un fallo al leer el cuerpo de un POST se convierte en error NETWORK sin reintentar', async () => {
  let calls = 0;
  const { server, base } = await withServer((req, res) => {
    calls += 1;
    res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': '100' });
    res.write('{"id":');
    res.destroy();
  });
  try {
    await assert.rejects(
      () => api.createDraft({ publicationUrl: base, cookie: 's%3Atest' }, { draft_title: 'Hola' }),
      (error) =>
        error.code === 'NETWORK' &&
        /No se pudo completar la operación con Substack/.test(error.message)
    );
    assert.equal(calls, 1);
  } finally {
    server.close();
  }
});

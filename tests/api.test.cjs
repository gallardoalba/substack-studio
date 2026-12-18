const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const api = require('../electron/api.cjs');

test('normalizeInstanceUrl normaliza dominios y rutas', () => {
  assert.equal(api.normalizeInstanceUrl('writefreely.example/'), 'https://writefreely.example');
  assert.equal(
    api.normalizeInstanceUrl('https://writefreely.example/blog'),
    'https://writefreely.example'
  );
  assert.equal(api.normalizeInstanceUrl('http://localhost:3000'), 'http://localhost:3000');
  assert.throws(() => api.normalizeInstanceUrl(''), /URL/);
});

test('normalizeToken acepta token o Bearer', () => {
  assert.equal(api.normalizeToken('abc.def'), 'abc.def');
  assert.equal(api.normalizeToken('Bearer abc.def'), 'abc.def');
  assert.throws(() => api.normalizeToken('   '), /token/);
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

test('verifyConnection descubre usuario y colección', async () => {
  const requests = [];
  const { server, base } = await withServer((req, res) => {
    requests.push({
      method: req.method,
      url: req.url,
      authorization: req.headers.authorization,
      accept: req.headers.accept
    });
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/api/me') {
      res.end(JSON.stringify({ code: 200, data: { username: 'alice' } }));
    } else if (req.url === '/api/me/collections') {
      res.end(
        JSON.stringify({
          code: 200,
          data: [{ alias: 'alice', title: 'El blog de Alice' }]
        })
      );
    } else {
      res.statusCode = 404;
      res.end('{}');
    }
  });

  try {
    const result = await api.verifyConnection({ instanceUrl: base, token: 'test-token' });
    assert.equal(result.username, 'alice');
    assert.equal(result.collectionAlias, 'alice');
    assert.equal(result.publicationName, 'El blog de Alice');
    assert.equal(requests[0].authorization, 'test-token');
    assert.equal(requests[0].accept, 'application/json');
  } finally {
    server.close();
  }
});

test('createPost usa la colección configurada', async () => {
  let requestBody = null;
  let requestUrl = '';
  const { server, base } = await withServer((req, res) => {
    requestUrl = req.url;
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      requestBody = JSON.parse(body || '{}');
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ code: 201, data: { id: 'abc123', url: `${base}/alice/post` } }));
    });
  });

  try {
    const result = await api.createPost(
      { instanceUrl: base, token: 'test-token', collectionAlias: 'alice' },
      { title: 'Hola', body: '# Hola', slug: 'hola' }
    );
    assert.equal(result.id, 'abc123');
    assert.equal(requestBody.title, 'Hola');
    assert.equal(requestUrl, '/api/collections/alice/posts');
  } finally {
    server.close();
  }
});

test('las respuestas 401 producen error AUTH', async () => {
  const { server, base } = await withServer((_req, res) => {
    res.statusCode = 401;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ code: 401, error_msg: 'Invalid access token.' }));
  });

  try {
    await assert.rejects(
      () => api.getPost({ instanceUrl: base, token: 'bad' }, 'abc'),
      (error) => error.code === 'AUTH' && error.status === 401
    );
  } finally {
    server.close();
  }
});

test('un 400 por slug produce error SLUG_CONFLICT', async () => {
  const { server, base } = await withServer((_req, res) => {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ code: 400, error_msg: 'Slug already in use.' }));
  });

  try {
    await assert.rejects(
      () =>
        api.createPost(
          { instanceUrl: base, token: 'test-token' },
          { title: 'Hola', body: 'Hola', slug: 'hola' }
        ),
      (error) => error.code === 'SLUG_CONFLICT' && error.status === 400
    );
  } finally {
    server.close();
  }
});

test('el error 500 genérico de WriteFreely por slug produce SLUG_CONFLICT', async () => {
  const { server, base } = await withServer((_req, res) => {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        code: 500,
        error_msg: 'This is an unhelpful error message for a miscellaneous internal error.'
      })
    );
  });
  try {
    await assert.rejects(
      () =>
        api.createPost(
          { instanceUrl: base, token: 'test-token' },
          { title: 'Hola', body: 'Hola', slug: 'hola' }
        ),
      (error) => error.code === 'SLUG_CONFLICT' && error.status === 500
    );
  } finally {
    server.close();
  }
});

test('no reintenta POST ante 5xx para evitar duplicados', async () => {
  let calls = 0;
  const { server, base } = await withServer((_req, res) => {
    calls += 1;
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ code: 500, error_msg: 'boom' }));
  });
  try {
    await assert.rejects(
      () =>
        api.createPost(
          { instanceUrl: base, token: 'test-token' },
          { title: 'Hola', body: 'Hola' }
        ),
      (error) => error.status === 500 && error.code === 'HTTP'
    );
    assert.equal(calls, 1);
  } finally {
    server.close();
  }
});

test('normalizeInstanceUrl exige HTTPS fuera de loopback', () => {
  assert.equal(api.normalizeInstanceUrl('http://localhost:3000'), 'http://localhost:3000');
  assert.equal(api.normalizeInstanceUrl('http://127.0.0.1:3000'), 'http://127.0.0.1:3000');
  assert.throws(() => api.normalizeInstanceUrl('http://writefreely.example'), /HTTPS/);
  assert.throws(
    () => api.normalizeInstanceUrl('https://usuario:clave@writefreely.example'),
    /usuario ni contraseña/
  );
  assert.throws(() => api.normalizeInstanceUrl('ftp://writefreely.example'), /URL/);
});

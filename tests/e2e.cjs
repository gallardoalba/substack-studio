const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { _electron: electron } = require('playwright-core');

const PROJECT = path.resolve(__dirname, '..');
const ELECTRON = require(path.join(PROJECT, 'node_modules', 'electron'));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function json(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(data));
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return null;
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return null;
  }
}

function makeFakeWriteFreely() {
  const state = {
    requests: [],
    posts: {},
    nextRevision: 1
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const body = await readBody(req);
    state.requests.push({
      method: req.method,
      path: url.pathname,
      authorization: req.headers.authorization,
      body
    });

    if (url.pathname === '/api/me' && req.method === 'GET') {
      return json(res, 200, { code: 200, data: { username: 'alice' } });
    }
    if (url.pathname === '/api/me/collections' && req.method === 'GET') {
      return json(res, 200, {
        code: 200,
        data: [{ alias: 'blog', title: 'Blog de Prueba' }]
      });
    }
    if (url.pathname === '/api/collections/blog/posts' && req.method === 'POST') {
      const id = 'wf-1';
      const post = {
        id,
        title: body.title,
        body: body.body,
        slug: body.slug,
        created: '2026-12-18T12:00:00Z',
        updated: `rev-${state.nextRevision++}`,
        url: `http://${req.headers.host}/blog/${body.slug}`
      };
      state.posts[id] = post;
      return json(res, 201, { code: 201, data: post });
    }
    if (url.pathname === '/api/posts/wf-1' && req.method === 'GET') {
      const post = state.posts['wf-1'];
      return post
        ? json(res, 200, { code: 200, data: post })
        : json(res, 404, { code: 404, error_msg: 'not found' });
    }
    if (url.pathname === '/api/posts/wf-1' && req.method === 'POST') {
      const post = state.posts['wf-1'];
      if (!post) return json(res, 404, { code: 404, error_msg: 'not found' });
      post.title = body.title;
      post.body = body.body;
      post.slug = body.slug;
      post.updated = `rev-${state.nextRevision++}`;
      post.url = `http://${req.headers.host}/blog/${body.slug}`;
      return json(res, 200, { code: 200, data: post });
    }
    return json(res, 404, { code: 404, error_msg: 'unhandled' });
  });

  return { server, state };
}

async function waitForArticleFile(userData, title, predicate, timeout = 6000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const dir = path.join(userData, 'articles');
    if (fs.existsSync(dir)) {
      for (const file of fs.readdirSync(dir)) {
        try {
          const data = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
          if (data.title === title && (!predicate || predicate(data))) return data;
        } catch {
          // Ignore partial files.
        }
      }
    }
    await sleep(150);
  }
  throw new Error(`No se encontró el artículo en disco con título "${title}"`);
}

async function main() {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'writefreely-e2e-'));
  fs.mkdirSync(path.join(userData, 'articles'), { recursive: true });
  fs.writeFileSync(
    path.join(userData, 'articles', 'seed-article-0001.json'),
    JSON.stringify({
      id: 'seed-article-0001',
      title: 'Artículo semilla',
      subtitle: '',
      slug: 'articulo-semilla',
      markdown: '# Semilla\n\nContenido de prueba.',
      coverPath: '',
      writeFreelyId: null,
      status: 'local',
      publishedUrl: '',
      editUrl: '',
      publishedAt: null,
      createdAt: '2026-12-18T10:00:00Z',
      updatedAt: '2026-12-18T10:00:00Z',
      rev: 1
    })
  );

  const { server, state } = makeFakeWriteFreely();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  console.log('fake WriteFreely at', base);

  let app;
  const consoleErrors = [];
  try {
    app = await electron.launch({
      executablePath: ELECTRON,
      args: ['--no-sandbox', '--disable-gpu', PROJECT],
      cwd: PROJECT,
      env: {
        ...process.env,
        WRITEFREELY_STUDIO_USER_DATA: userData
      },
      timeout: 30000
    });
    const win = await app.firstWindow();
    win.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`));
    win.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(`console: ${message.text()}`);
    });
    await win.waitForLoadState('domcontentloaded');
    await win.waitForSelector('.sidebar', { timeout: 15000 });

    const toastWith = async (text) => {
      await win.waitForFunction(
        (value) =>
          Array.from(document.querySelectorAll('.toast')).some((node) =>
            node.innerText.includes(value)
          ),
        text,
        { timeout: 15000 }
      );
    };

    assert.equal(await win.locator('.article-item-title').first().innerText(), 'Artículo semilla');
    await win.locator('.new-article-btn').click();
    await win.waitForFunction(() => document.querySelector('.title-input')?.value === '');
    await win.locator('.title-input').fill('Mi primer post');
    await win.locator('.subtitle-input').fill('Una prueba de WriteFreely');

    await win.route('https://cdn.example/pixel.png', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'image/png',
        body: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lK3VAAAAAElFTkSuQmCC',
          'base64'
        )
      });
    });
    await win.locator('.markdown-input').fill(
      '# Hola WriteFreely\n\n![pixel público](https://cdn.example/pixel.png)'
    );
    assert.equal(await win.locator('.cover-box').count(), 0);
    assert.equal(
      await win.getByRole('button', { name: 'Insertar imagen con URL pública' }).count(),
      1
    );
    await win.locator('.markdown-input').fill('# Hola');
    await win.getByRole('button', { name: 'Insertar imagen con URL pública' }).click();
    assert.match(
      await win.locator('.markdown-input').inputValue(),
      /!\[texto alternativo\]\(https:\/\/\)/
    );
    await win.locator('.markdown-input').fill(
      '# Hola WriteFreely\n\n![pixel público](https://cdn.example/pixel.png)'
    );

    await win.locator('.account-card').click();
    await win.waitForSelector('#publication-url');
    await win.locator('#publication-url').fill(base);
    await win.locator('#token-input').fill('writefreely-token');
    await win.locator('#collection-alias').fill('blog');
    await win.locator('button[form="settings-form"]').click();
    await win.waitForFunction(() => !document.querySelector('.modal'));
    await win.waitForSelector('.account-dot.online');
    assert.equal(
      state.requests.find((request) => request.path === '/api/me').authorization,
      'writefreely-token'
    );

    await win.locator('.topbar .primary-btn').click();
    await win.waitForSelector('.modal');
    await win.locator('.modal .primary-btn').click();
    await toastWith('Publicado en WriteFreely.');
    assert.equal(Object.keys(state.posts).length, 1);
    assert.equal(state.posts['wf-1'].title, 'Mi primer post');
    assert.equal(state.posts['wf-1'].slug, 'mi-primer-post');
    assert.match(state.posts['wf-1'].body, /https:\/\/cdn\.example\/pixel\.png/);
    await waitForArticleFile(
      userData,
      'Mi primer post',
      (article) =>
        article.writeFreelyId === 'wf-1' &&
        article.status === 'published' &&
        article.remoteUpdatedAt === 'rev-1'
    );

    await win.locator('.markdown-input').fill(
      '# Hola WriteFreely\n\nTexto actualizado con URL pública.'
    );
    await win.locator('.topbar .primary-btn').click();
    await win.waitForSelector('.modal');
    assert.match(await win.locator('.modal-head h2').innerText(), /Actualizar publicación/);
    await win.locator('.modal .primary-btn').click();
    await toastWith('Publicación actualizada en WriteFreely.');
    assert.match(state.posts['wf-1'].body, /Texto actualizado/);
    assert.equal(state.posts['wf-1'].updated, 'rev-2');
    const updatedFile = await waitForArticleFile(
      userData,
      'Mi primer post',
      (article) =>
        article.publishedUrl === `${base}/blog/mi-primer-post` &&
        article.writeFreelyFingerprint
    );
    assert.equal(updatedFile.publishedUrl, `${base}/blog/mi-primer-post`);

    state.posts['wf-1'].updated = 'rev-2';
    state.posts['wf-1'].body = 'Cambio remoto dentro del mismo segundo.';
    await win.locator('.markdown-input').fill('# Hola WriteFreely\n\nVersión local.');
    await win.locator('.topbar .primary-btn').click();
    await win.waitForSelector('.modal');
    await win.locator('.modal .primary-btn').click();
    await win.waitForSelector('.modal');
    assert.match(await win.locator('.modal-head h2').innerText(), /La entrada cambió en WriteFreely/);
    await win.getByRole('button', { name: 'Cancelar' }).click();
    await win.waitForFunction(() => document.querySelector('.modal') === null);

    await win.locator('.topbar .primary-btn').click();
    await win.waitForSelector('.modal');
    await win.locator('.modal .primary-btn').click();
    await win.waitForSelector('.modal');
    await win.getByRole('button', { name: 'Sobrescribir con la versión local' }).click();
    await toastWith('Publicación actualizada en WriteFreely.');
    assert.match(state.posts['wf-1'].body, /Versión local/);

    assert.deepEqual(consoleErrors, [], `Errores de consola: ${consoleErrors.join(' | ')}`);
    console.log('E2E OK');
  } catch (error) {
    console.error('E2E FAILED:', error);
    process.exitCode = 1;
  } finally {
    if (app) await app.close();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(userData, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error('E2E FAILED:', error);
  process.exitCode = 1;
});

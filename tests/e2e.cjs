const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { DatabaseSync } = require('node:sqlite');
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

const FAKE_TRANSLATIONS = [
  ['Mi primer post', 'My first post'],
  ['Una prueba de extremo a extremo', 'An end-to-end test'],
  ['Hola Substack', 'Hello Substack'],
  ['Esto es ', 'This is '],
  ['negrita', 'bold'],
  ['cursiva', 'italic'],
  [' y ', ' and '],
  ['una cita final.', 'a final quote.'],
  ['Una cita final.', 'A final quote.'],
  ['Párrafo nuevo añadido.', 'New paragraph added.'],
  ['pixel de prueba', 'test pixel'],
  ['Artículo semilla', 'Seed article'],
  ['Un borrador de ejemplo', 'An example draft'],
  ['Semilla', 'Seed'],
  ['Contenido de prueba.', 'Test content.'],
  ['uno', 'one'],
  ['dos', 'two']
];

function fakeTranslateText(text, targetLang) {
  if (targetLang !== 'EN-US' && targetLang !== 'EN-GB') return text;
  let output = text;
  for (const [from, to] of FAKE_TRANSLATIONS) output = output.split(from).join(to);
  return output;
}

function fakeTranslateXml(xml, targetLang) {
  return String(xml).replace(/<code>[\s\S]*?<\/code>|(<[^>]+>)|([^<]+)/g, (match, tag, text) => {
    if (match.startsWith('<code>')) return match;
    if (tag) return tag;
    return fakeTranslateText(text, targetLang);
  });
}

function makeFakeSubstack() {
  const state = {
    requests: [],
    drafts: {},
    publishCalls: [],
    images: [],
    deeplRequests: [],
    deeplUsageCalls: 0,
    deepLStarted: false,
    mastodonRequests: [],
    mastodonStatuses: [],
    nextId: 101,
    occupiedSlugs: new Set(['slug-ocupado']),
    publishFailures: 0
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const body = await readBody(req);
    state.requests.push({
      method: req.method,
      path: url.pathname,
      cookie: req.headers.cookie,
      body
    });

    if (url.pathname === '/v2/usage' && req.method === 'GET') {
      state.deeplUsageCalls += 1;
      state.deeplRequests.push({ method: 'GET', path: url.pathname, auth: req.headers.authorization });
      return json(res, 200, { character_count: 42, character_limit: 1000000 });
    }
    if (url.pathname === '/v2/languages' && req.method === 'GET') {
      state.deeplRequests.push({ method: 'GET', path: `${url.pathname}${url.search}`, auth: req.headers.authorization });
      if (url.searchParams.get('type') === 'source') {
        return json(res, 200, [
          { language: 'ES', name: 'Spanish' },
          { language: 'EN', name: 'English' },
          { language: 'DE', name: 'German' }
        ]);
      }
      return json(res, 200, [
        { language: 'ES', name: 'Spanish', supports_formality: true },
        { language: 'DE', name: 'German', supports_formality: true },
        { language: 'EN-US', name: 'English (American)', supports_formality: false },
        { language: 'EN-GB', name: 'English (British)', supports_formality: false },
        { language: 'FR', name: 'French', supports_formality: true }
      ]);
    }
    if (url.pathname === '/v2/translate' && req.method === 'POST') {
      state.deeplRequests.push({ method: 'POST', path: url.pathname, auth: req.headers.authorization, body });
      if (body?.context && String(body.context).includes('cancel-test')) {
        state.deepLStarted = true;
        await new Promise((resolve) => setTimeout(resolve, 2500));
        try {
          return json(res, 200, { translations: [] });
        } catch {
          return undefined;
        }
      }
      return json(res, 200, {
        translations: (body?.text || []).map((text) => ({
          detected_source_language: 'ES',
          text: fakeTranslateXml(text, body?.target_lang)
        }))
      });
    }
    if (url.pathname === '/publish/home' && req.method === 'GET') {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end('<!doctype html><html><body>Sesión iniciada</body></html>');
      return;
    }
    if (url.pathname === '/api/v1/accounts/verify_credentials' && req.method === 'GET') {
      state.mastodonRequests.push({ method: 'GET', path: url.pathname, auth: req.headers.authorization });
      if (req.headers.authorization !== 'Bearer fake-mastodon-token') {
        return json(res, 401, { error: 'The access token is invalid' });
      }
      return json(res, 200, {
        id: '117790551144029943',
        username: 'Obdachloser',
        acct: 'Obdachloser',
        display_name: 'Ein Obdachloser',
        url: 'https://freiburg.social/@Obdachloser'
      });
    }
    if (url.pathname === '/api/v2/instance' && req.method === 'GET') {
      state.mastodonRequests.push({ method: 'GET', path: url.pathname, auth: req.headers.authorization });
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
    if (url.pathname === '/api/v2/media' && req.method === 'POST') {
      state.mastodonRequests.push({
        method: 'POST',
        path: url.pathname,
        auth: req.headers.authorization,
        contentType: req.headers['content-type']
      });
      return json(res, 200, { id: 'media-1', url: 'https://cdn.fake/media-1.png' });
    }
    if (url.pathname === '/api/v1/statuses' && req.method === 'POST') {
      state.mastodonRequests.push({
        method: 'POST',
        path: url.pathname,
        auth: req.headers.authorization,
        idempotencyKey: req.headers['idempotency-key'],
        body
      });
      const id = `status-${state.mastodonStatuses.length + 1}`;
      const status = {
        id,
        url: `http://${req.headers.host}/@Obdachloser/${id}`,
        uri: `http://${req.headers.host}/users/Obdachloser/statuses/${id}`,
        visibility: body?.visibility,
        spoiler_text: body?.spoiler_text || '',
        text: body?.status || '',
        created_at: '2026-12-15T22:00:00.000Z'
      };
      state.mastodonStatuses.push(status);
      return json(res, 200, status);
    }
    if (url.pathname === '/api/v1/subscription') {
      return json(res, 200, { publication_id: 1001, user_id: 2002 });
    }
    if (url.pathname === '/api/v1/publication') {
      return json(res, 200, { name: 'Newsletter de Prueba', subdomain: 'prueba' });
    }
    if (url.pathname === '/api/v1/image' && req.method === 'POST') {
      state.images.push(body?.image?.slice(0, 30));
      return json(res, 200, { url: `https://cdn.fake.test/image-${state.images.length}.png` });
    }
    if (url.pathname === '/api/v1/drafts' && req.method === 'POST') {
      const id = state.nextId++;
      state.drafts[id] = {
        id,
        draft_title: body.draft_title,
        draft_subtitle: body.draft_subtitle,
        draft_body: body.draft_body,
        cover_image: body.cover_image ?? null,
        slug: null,
        is_published: false,
        post_date: null
      };
      return json(res, 200, { id });
    }
    const draftMatch = /^\/api\/v1\/drafts\/(\d+)$/.exec(url.pathname);
    if (draftMatch) {
      const post = state.drafts[Number(draftMatch[1])];
      if (!post) return json(res, 404, { error: 'not found' });
      if (req.method === 'PUT') {
        if (body && body.slug !== undefined) {
          const takenByAnother = Object.values(state.drafts).some(
            (other) => other.id !== post.id && other.slug === body.slug
          );
          if (state.occupiedSlugs.has(body.slug) || takenByAnother) {
            return json(res, 400, { error: 'There is already another post with this slug' });
          }
          post.slug = body.slug;
        }
        for (const key of ['draft_title', 'draft_subtitle', 'draft_body']) {
          if (body && body[key] !== undefined) post[key] = body[key];
        }
        if (body && body.cover_image !== undefined) post.cover_image = body.cover_image;
        return json(res, 200, post);
      }
      if (req.method === 'GET') {
        return json(res, 200, {
          ...post,
          title: post.is_published ? post.draft_title : null,
          subtitle: post.is_published ? post.draft_subtitle : null,
          body: post.is_published ? post.draft_body : null
        });
      }
    }
    const publishMatch = /^\/api\/v1\/drafts\/(\d+)\/publish$/.exec(url.pathname);
    if (publishMatch && req.method === 'POST') {
      const post = state.drafts[Number(publishMatch[1])];
      if (!post) return json(res, 404, { error: 'not found' });
      if (post.draft_title === 'Artículo con fallo' && state.publishFailures === 0) {
        state.publishFailures += 1;
        return json(res, 500, { error: 'fallo simulado' });
      }
      if (!post.slug) return json(res, 400, { error: 'slug is required' });
      post.is_published = true;
      if (!post.post_date) post.post_date = new Date().toISOString();
      state.publishCalls.push({ id: post.id, send: Boolean(body?.send), title: post.draft_title });
      return json(res, 200, { id: post.id, slug: post.slug });
    }
    return json(res, 404, { error: 'unhandled' });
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
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-e2e-'));
  fs.mkdirSync(path.join(userData, 'articles'), { recursive: true });
  const seed = {
    id: 'seed-article-0001',
    title: 'Artículo semilla',
    subtitle: 'Un borrador de ejemplo',
    slug: 'articulo-semilla',
    markdown: '# Semilla\n\nContenido de prueba.',
    coverPath: '',
    coverUrl: '',
    substackId: null,
    status: 'local',
    publishedUrl: '',
    editUrl: '',
    publishedAt: null,
    hasUnpublishedChanges: false,
    createdAt: '2026-12-15T10:00:00.000Z',
    updatedAt: '2026-12-15T10:00:00.000Z',
    rev: 1
  };
  fs.writeFileSync(path.join(userData, 'articles', `${seed.id}.json`), JSON.stringify(seed, null, 2));

  // Perfil de Firefox simulado con la cookie que se importará automáticamente
  const firefoxRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-e2e-firefox-'));
  const firefoxProfile = path.join(firefoxRoot, 'e2e.default');
  fs.mkdirSync(firefoxProfile, { recursive: true });
  const firefoxDb = new DatabaseSync(path.join(firefoxProfile, 'cookies.sqlite'));
  firefoxDb.exec(
    'CREATE TABLE moz_cookies (id INTEGER PRIMARY KEY, name TEXT, value TEXT, host TEXT, path TEXT, expiry INTEGER, lastAccessed INTEGER)'
  );
  firefoxDb
    .prepare('INSERT INTO moz_cookies (name, value, host, path, expiry, lastAccessed) VALUES (?, ?, ?, ?, ?, ?)')
    .run('substack.sid', 's%3Ae2e-login-cookie', '127.0.0.1', '/', 0, Date.now());
  firefoxDb.close();

  const { server, state } = makeFakeSubstack();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  console.log('fake substack at', base);

  let app;
  const consoleErrors = [];
  try {
    app = await electron.launch({
      executablePath: ELECTRON,
      args: ['--no-sandbox', '--disable-gpu', PROJECT],
      cwd: PROJECT,
      env: {
        ...process.env,
        SUBSTACK_STUDIO_USER_DATA: userData,
        SUBSTACK_STUDIO_DEEPL_BASE: base,
        SUBSTACK_STUDIO_FIREFOX_ROOT: firefoxRoot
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
    console.log('window loaded');

    const waitText = (text, timeout = 15000) =>
      win.waitForFunction((value) => document.body.innerText.includes(value), text, { timeout });
    const toastWith = async (text) => {
      await win.waitForFunction(
        (value) => Array.from(document.querySelectorAll('.toast')).some((node) => node.innerText.includes(value)),
        text,
        { timeout: 15000 }
      );
    };

    // Artículo semilla
    await win.waitForSelector('.article-item-title');
    assert.equal(await win.locator('.article-item-title').first().innerText(), 'Artículo semilla');
    assert.equal(await win.locator('.title-input').inputValue(), 'Artículo semilla');
    assert.ok((await win.locator('.prose h1').innerText()).includes('Semilla'));

    // Artículo nuevo, autoguardado, vista previa, imagen local y Ctrl+S
    await win.locator('.new-article-btn').click();
    await win.waitForFunction(() => document.querySelector('.title-input')?.value === '');
    await win.locator('.title-input').fill('Mi primer post');
    await win.locator('.subtitle-input').fill('Una prueba de extremo a extremo');
    await win.locator('.publish-options summary').click();
    assert.equal(await win.locator('#slug-input').inputValue(), 'mi-primer-post');

    const pixel = await win.evaluate(async () => {
      const png = Uint8Array.from(
        atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lK3VAAAAAElFTkSuQmCC'),
        (c) => c.charCodeAt(0)
      );
      const response = await window.electronBridge.importImageBuffer({ name: 'pixel.png', mime: 'image/png', data: png });
      if (!response.ok) throw new Error(response.error.message);
      return response.data;
    });
    assert.match(pixel.relPath, /^assets\/.*\.png$/);

    const markdown = `# Hola Substack\n\nEsto es **negrita** y *cursiva*.\n\n- uno\n- dos\n\n![pixel de prueba](${pixel.relPath})\n\n> Una cita final.`;
    await win.locator('.markdown-input').fill(markdown);
    await win.waitForSelector('.prose h1');
    assert.equal(await win.locator('.prose h1').innerText(), 'Hola Substack');
    assert.equal(await win.locator('.prose strong').innerText(), 'negrita');
    assert.equal(await win.locator('.prose li').count(), 2);
    assert.equal(await win.locator('.prose blockquote').innerText(), 'Una cita final.');
    await win.waitForFunction(() => {
      const img = document.querySelector('.prose img');
      return img && img.complete && img.naturalWidth > 0;
    });
    await win.waitForFunction(
      () => document.querySelector('.statusbar')?.innerText.includes('Guardado localmente'),
      null,
      { timeout: 5000 }
    );

    await win.locator('.markdown-input').press('Control+s');
    await toastWith('Guardado localmente.');

    const firstFile = await waitForArticleFile(
      userData,
      'Mi primer post',
      (data) => data.markdown.includes('Hola Substack')
    );

    // Conectar con Substack mediante la ventana de inicio de sesión integrada
    await win.locator('.account-card').click();
    await win.waitForSelector('#publication-url');
    await win.locator('#publication-url').fill(base);
    await win.getByRole('button', { name: 'Iniciar sesión en Substack' }).click();
    await win.waitForSelector('.account-dot.online', { timeout: 20000 });
    await win.waitForFunction(() => !document.querySelector('.modal'));
    const loginSubReq = state.requests.find(
      (r) => r.path === '/api/v1/subscription' && r.cookie === 'connect.sid=s%3Ae2e-login-cookie'
    );
    assert.ok(loginSubReq, 'la cookie capturada de la ventana de login debe usarse');

    // Reconectar manualmente con cookie para probar también el formulario
    await win.locator('.account-card').click();
    await win.getByRole('button', { name: 'Cambiar cookie' }).click();
    await win.waitForSelector('#cookie-input');
    await win.locator('#cookie-input').fill('s%3Ae2e-cookie');
    await win.locator('button[form="settings-form"]').click();
    await win.waitForFunction(() => !document.querySelector('.modal'));
    const subReq = state.requests
      .filter((r) => r.path === '/api/v1/subscription')
      .at(-1);
    assert.ok(subReq);
    assert.equal(subReq.cookie, 'connect.sid=s%3Ae2e-cookie');

    // Sin DeepL configurado, el modal de traducción invita a ir a Ajustes
    await win.locator('.toolbar-translate-btn:not(.toolbar-mastodon-btn)').click();
    await win.waitForSelector('.modal');
    assert.match(await win.locator('.modal-head h2').innerText(), /Traducir con DeepL/);
    assert.match(await win.locator('.modal-body').innerText(), /API key/);
    await win.locator('.modal .secondary-btn').click();

    // Conectar DeepL desde Ajustes (pestañas de servicios + foco atrapado en el modal)
    await win.locator('.account-card').click();
    await win.waitForSelector('.settings-tabs');
    await sleep(60);
    assert.equal(
      await win.evaluate(() => document.querySelector('.modal')?.contains(document.activeElement)),
      true
    );
    await win.getByRole('tab', { name: /DeepL/ }).click();
    await win.waitForSelector('#deepl-key');
    await win.locator('#deepl-key').fill('fake-deepl-key:fx');
    await win.getByRole('button', { name: 'Conectar DeepL' }).click();
    await win.waitForSelector('.deepl-card');
    assert.match(await win.locator('.deepl-card').innerText(), /DeepL conectado/);
    assert.match(await win.locator('.deepl-card').innerText(), /caracteres usados/);
    assert.ok(state.deeplUsageCalls >= 1);
    const deeplUsageReq = state.deeplRequests.find(
      (r) => r.method === 'GET' && r.path === '/v2/usage'
    );
    assert.equal(deeplUsageReq.auth, 'DeepL-Auth-Key fake-deepl-key:fx');
    // Conectar Mastodon desde Ajustes con el token de acceso
    await win.getByRole('tab', { name: /Mastodon/ }).click();
    await win.waitForSelector('#mastodon-instance');
    await win.locator('#mastodon-instance').fill(base);
    await win.locator('#mastodon-token').fill('fake-mastodon-token');
    await win.getByRole('button', { name: 'Conectar Mastodon' }).click();
    await win.waitForSelector('.mastodon-section .deepl-card');
    const mastodonCard = await win.locator('.mastodon-section .deepl-card').innerText();
    assert.match(mastodonCard, /@Obdachloser@127\.0\.0\.1/);
    assert.match(mastodonCard, /Ein Obdachloser/);
    const mastodonVerify = state.mastodonRequests.find(
      (r) => r.method === 'GET' && r.path === '/api/v1/accounts/verify_credentials'
    );
    assert.equal(mastodonVerify.auth, 'Bearer fake-mastodon-token');
    await win.locator('.modal-close').click();

    // Guardar borrador
    await win.locator('.topbar .secondary-btn').click();
    await toastWith('Borrador creado en Substack.');
    assert.equal(state.images.length, 1, 'la imagen en línea debe subirse');
    const draft = state.drafts[101];
    assert.equal(draft.draft_title, 'Mi primer post');
    assert.equal(draft.slug, 'mi-primer-post');
    assert.equal(draft.is_published, false);
    assert.match(draft.draft_body, /captionedImage/);
    assert.match(draft.draft_body, /https:\/\/cdn\.fake\.test\/image-1\.png/);
    assert.equal(draft.cover_image, null);
    await win.waitForFunction(() => document.querySelector('.topbar .status-badge')?.textContent?.includes('Borrador en Substack'));
    const savedDraftFile = await waitForArticleFile(
      userData,
      'Mi primer post',
      (data) => data.substackId === 101 && Boolean(data.syncedFingerprint)
    );
    assert.equal(savedDraftFile.slugConflict, false);
    assert.equal(await win.locator('.sync-chip').count(), 0);

    // Publicar sin email
    await win.locator('.topbar .primary-btn').click();
    await win.waitForSelector('.modal');
    assert.match(await win.locator('.modal-head h2').innerText(), /Publicar en Substack/);
    assert.equal(await win.locator('.checkbox-card input').isChecked(), false);
    await win.locator('.modal .primary-btn').click();
    await toastWith('Publicado en Substack (sin enviar email).');
    assert.equal(state.drafts[101].is_published, true);
    assert.equal(state.publishCalls[0].send, false);
    await win.waitForFunction(() => document.querySelector('.topbar .status-badge')?.textContent?.includes('Publicado'));
    assert.ok((await win.locator('.topbar').innerText()).includes('Actualizar publicado'));

    const publishedFile = await waitForArticleFile(
      userData,
      'Mi primer post',
      (data) => data.status === 'published' && Boolean(data.publishedUrl)
    );
    assert.equal(publishedFile.publishedUrl, `${base}/p/mi-primer-post`);

    // Comprobar estado remoto (despublicado y vuelto a publicar desde la web)
    state.drafts[101].is_published = false;
    await win.getByRole('button', { name: /Comprobar estado en Substack/ }).click();
    await toastWith('Estado actualizado: borrador en Substack.');
    await win.waitForFunction(() => document.querySelector('.topbar .status-badge')?.textContent?.includes('Borrador en Substack'));
    state.drafts[101].is_published = true;
    await win.getByRole('button', { name: /Comprobar estado en Substack/ }).click();
    await toastWith('Estado actualizado: publicado en Substack.');
    await win.waitForFunction(() => document.querySelector('.topbar .status-badge')?.textContent?.includes('Publicado'));

    // Editar tras publicar: indicador de cambios sin sincronizar y actualización sin email
    await win.locator('.markdown-input').fill(markdown + '\n\nPárrafo nuevo añadido.');
    await win.waitForSelector('.prose p:has-text("Párrafo nuevo añadido.")');
    await win.waitForSelector('.sync-chip');
    assert.match(await win.locator('.sync-chip').innerText(), /Cambios sin sincronizar/);
    assert.match(await win.locator('.article-item.active').innerText(), /cambios sin sincronizar/);

    await win.locator('.topbar .primary-btn').click();
    await win.waitForSelector('.modal');
    assert.match(await win.locator('.modal-head h2').innerText(), /Actualizar publicación/);
    await win.locator('.modal .primary-btn').click();
    await toastWith('Publicación actualizada en Substack');
    assert.equal(state.publishCalls.length, 2);
    assert.equal(state.publishCalls[1].send, false);
    assert.match(state.drafts[101].draft_body, /Párrafo nuevo añadido/);
    await win.waitForFunction(() => document.querySelectorAll('.sync-chip').length === 0);

    // Publicar un estado en Mastodon con enlace, visibilidad y CW
    await win.locator('.toolbar-mastodon-btn').click();
    await win.waitForSelector('#mastodon-text');
    assert.match(await win.locator('.modal-head h2').innerText(), /Publicar en Mastodon/);
    assert.match(await win.locator('.modal-head p').innerText(), /@Obdachloser@127\.0\.0\.1/);
    assert.equal(await win.locator('#mastodon-text').inputValue(), 'Mi primer post');
    await win.waitForFunction(
      () => document.querySelector('.mastodon-counter')?.textContent?.includes('/ 2500'),
      null,
      { timeout: 5000 }
    );
    const linkCheckbox = win.locator('.modal .checkbox-card input').first();
    assert.equal(await linkCheckbox.isChecked(), true);
    assert.match(await win.locator('.mastodon-link-note').innerText(), /p\/mi-primer-post/);
    const counterBeforeCw = Number.parseInt(await win.locator('.mastodon-counter').innerText(), 10);
    await win.locator('#mastodon-visibility').selectOption('unlisted');
    await win.locator('#mastodon-cw').fill('Aviso de prueba');
    await win.waitForFunction(
      (expected) => Number.parseInt(document.querySelector('.mastodon-counter')?.textContent || '', 10) === expected,
      counterBeforeCw + 'Aviso de prueba'.length
    );
    await win.getByRole('button', { name: 'Publicar en Mastodon' }).click();
    await win.waitForFunction(
      () => document.querySelector('.modal-head h2')?.textContent?.includes('Publicado en Mastodon'),
      null,
      { timeout: 15000 }
    );
    assert.ok(await win.getByRole('button', { name: /Abrir en Mastodon/ }).isVisible());
    assert.equal(state.mastodonStatuses.length, 1);
    const firstStatus = state.mastodonStatuses[0];
    assert.equal(firstStatus.visibility, 'unlisted');
    assert.equal(firstStatus.spoiler_text, 'Aviso de prueba');
    assert.equal(firstStatus.text, `Mi primer post\n\n${base}/p/mi-primer-post`);
    const mastodonPostReq = state.mastodonRequests.find(
      (r) => r.method === 'POST' && r.path === '/api/v1/statuses'
    );
    assert.equal(mastodonPostReq.auth, 'Bearer fake-mastodon-token');
    assert.ok(mastodonPostReq.idempotencyKey);
    await win.locator('.modal .primary-btn').click();
    await win.waitForFunction(() => !document.querySelector('.modal'));
    const articleWithToot = await waitForArticleFile(
      userData,
      'Mi primer post',
      (data) => data.mastodonStatusId === 'status-1' && Boolean(data.mastodonUrl)
    );
    assert.equal(articleWithToot.mastodonUrl, `${base}/@Obdachloser/status-1`);
    assert.match(
      await win.locator('.option-links').innerText(),
      /Ver en Mastodon/
    );

    // Traducir a inglés creando una copia nueva (con vista previa y el original intacto)
    await win.locator('.toolbar-translate-btn:not(.toolbar-mastodon-btn)').click();
    await win.waitForSelector('#translate-target');
    assert.equal(await win.locator('#translate-target').inputValue(), 'EN-US');
    await win.waitForFunction(
      () => document.querySelector('#translate-formality')?.disabled === true,
      null,
      { timeout: 5000 }
    );
    await win.locator('#translate-source').selectOption('ES');
    await win.locator('#translate-target').selectOption('ES');
    await win.locator('.modal .primary-btn').click();
    await win.waitForFunction(() =>
      document.querySelector('.modal .form-error')?.textContent?.includes('son el mismo')
    );
    await win.locator('#translate-source').selectOption('');
    await win.locator('#translate-target').selectOption('EN-US');
    assert.match(await win.locator('.deepl-usage-line').innerText(), /caracteres disponibles/);
    await win.locator('#translate-context').fill('Contexto de prueba');
    assert.match(await win.locator('.modal .primary-btn').innerText(), /Traducir a/);
    await win.locator('.modal .primary-btn').click();
    await win.waitForFunction(
      () => document.querySelector('.modal-head h2')?.textContent?.includes('Revisa la traducción'),
      null,
      { timeout: 15000 }
    );
    const previewText = await win.locator('.translate-preview').innerText();
    assert.match(previewText, /My first post/);
    assert.match(previewText, /Hello Substack/);
    assert.match(await win.locator('.translate-preview-head').innerText(), /Origen detectado: Spanish/);
    assert.match(await win.locator('.modal .primary-btn').innerText(), /Crear artículo nuevo/);
    await win.locator('.modal .primary-btn').click();
    await toastWith('Traducción creada como artículo nuevo');
    await win.waitForFunction(() => document.querySelector('.title-input')?.value === 'My first post');
    assert.equal(await win.locator('.subtitle-input').inputValue(), 'An end-to-end test');
    const translatedMarkdown = await win.locator('.markdown-input').inputValue();
    assert.ok(translatedMarkdown.includes('# Hello Substack'));
    assert.ok(translatedMarkdown.includes('This is **bold** and *italic*.'));
    assert.ok(translatedMarkdown.includes('- one'));
    assert.ok(translatedMarkdown.includes('- two'));
    assert.ok(translatedMarkdown.includes('![test pixel](assets/'));
    assert.ok(translatedMarkdown.includes('> A final quote.'));
    assert.ok(translatedMarkdown.includes('New paragraph added.'));
    assert.match(await win.locator('.topbar .status-badge').innerText(), /Solo local/);
    const copyFile = await waitForArticleFile(
      userData,
      'My first post',
      (data) =>
        data.status === 'local' &&
        data.substackId === null &&
        data.markdown.includes('# Hello Substack') &&
        data.slug === 'my-first-post'
    );
    assert.equal(copyFile.title, 'My first post');
    const originalStillSpanish = await waitForArticleFile(
      userData,
      'Mi primer post',
      (data) => data.status === 'published' && data.markdown.includes('# Hola Substack')
    );
    assert.equal(originalStillSpanish.substackId, 101);
    const translateReq = state.deeplRequests.find((r) => r.method === 'POST');
    assert.ok(translateReq);
    assert.equal(translateReq.body.target_lang, 'EN-US');
    assert.equal('source_lang' in translateReq.body, false);
    assert.equal(translateReq.body.tag_handling, 'xml');
    assert.equal(translateReq.body.context, 'Contexto de prueba');
    assert.deepEqual(translateReq.body.ignore_tags, ['code']);

    // Cancelar una traducción en curso
    assert.equal(await win.locator('.article-item').count(), 3);
    await win.locator('.toolbar-translate-btn:not(.toolbar-mastodon-btn)').click();
    await win.waitForSelector('#translate-context');
    await win.locator('#translate-context').fill('cancel-test');
    await win.locator('.modal .primary-btn').click();
    await win.waitForFunction(
      () =>
        Array.from(document.querySelectorAll('.modal .secondary-btn')).some((button) =>
          button.textContent.includes('Cancelar traducción')
        ),
      null,
      { timeout: 10000 }
    );
    for (let attempt = 0; attempt < 80 && !state.deepLStarted; attempt += 1) await sleep(50);
    assert.ok(state.deepLStarted, 'la petición de traducción debería haber llegado a DeepL');
    await win.locator('.modal .secondary-btn').click();
    await win.waitForFunction(
      () => document.querySelector('.modal .form-error')?.textContent?.includes('Traducción cancelada'),
      null,
      { timeout: 10000 }
    );
    await win.locator('.modal .secondary-btn').click();
    await win.waitForFunction(() => !document.querySelector('.modal'));

    // Traducir reemplazando el artículo semilla (sin crear otro)
    const countBeforeReplace = await win.locator('.article-item').count();
    await win.locator('.article-item', { hasText: 'Artículo semilla' }).click();
    await win.waitForFunction(() => document.querySelector('.title-input')?.value === 'Artículo semilla');
    await win.locator('.toolbar-translate-btn:not(.toolbar-mastodon-btn)').click();
    await win.waitForSelector('#translate-target');
    await win.locator('.mode-card input[value="replace"]').check();
    await win.locator('.modal .primary-btn').click();
    await win.waitForFunction(
      () => document.querySelector('.modal-head h2')?.textContent?.includes('Revisa la traducción'),
      null,
      { timeout: 15000 }
    );
    assert.match(await win.locator('.translate-preview').innerText(), /Seed article/);
    assert.match(await win.locator('.modal .primary-btn').innerText(), /Reemplazar artículo/);
    await win.locator('.modal .primary-btn').click();
    await toastWith('Artículo traducido a ');
    await toastWith('Copia previa guardada en backups/');
    await win.waitForFunction(() => document.querySelector('.title-input')?.value === 'Seed article');
    assert.equal(await win.locator('.subtitle-input').inputValue(), 'An example draft');
    const replacedMarkdown = await win.locator('.markdown-input').inputValue();
    assert.equal(replacedMarkdown, '# Seed\n\nTest content.');
    assert.equal(await win.locator('.article-item').count(), countBeforeReplace);
    await waitForArticleFile(
      userData,
      'Seed article',
      (data) => data.id === 'seed-article-0001' && data.markdown === '# Seed\n\nTest content.'
    );
    const backupDir = path.join(userData, 'backups');
    assert.ok(fs.existsSync(backupDir));
    const backupFiles = fs.readdirSync(backupDir).filter((name) => name.endsWith('.json'));
    assert.ok(backupFiles.length >= 1, 'debe existir una copia de seguridad antes de reemplazar');
    const backupData = JSON.parse(fs.readFileSync(path.join(backupDir, backupFiles[0]), 'utf8'));
    assert.equal(backupData.article.title, 'Artículo semilla');

    // Restaurar la copia previa desde Opciones de publicación
    const detailsOpenForRestore = await win.evaluate(
      () => document.querySelector('.publish-options')?.open
    );
    if (!detailsOpenForRestore) await win.locator('.publish-options summary').click();
    await win.getByRole('button', { name: 'Restaurar última copia' }).click();
    await win.waitForSelector('.modal .primary-btn');
    await win.locator('.modal .primary-btn').click();
    await toastWith('Copia de seguridad restaurada');
    await win.waitForFunction(() => document.querySelector('.title-input')?.value === 'Artículo semilla');
    assert.equal(await win.locator('.subtitle-input').inputValue(), 'Un borrador de ejemplo');
    assert.equal(await win.locator('.markdown-input').inputValue(), '# Semilla\n\nContenido de prueba.');
    await waitForArticleFile(
      userData,
      'Artículo semilla',
      (data) => data.id === 'seed-article-0001' && data.markdown.includes('# Semilla')
    );

    // Fallo tras crear el borrador: no debe duplicarse en el siguiente intento
    await win.locator('.new-article-btn').click();
    await win.waitForFunction(() => document.querySelector('.title-input')?.value === '');
    await win.locator('.title-input').fill('Artículo con fallo');
    await win.locator('.markdown-input').fill('# Fallo\n\nContenido para probar reintentos.');
    await win.waitForSelector('.prose h1');
    await win.locator('.topbar .primary-btn').click();
    await win.waitForSelector('.modal');
    await win.locator('.modal .primary-btn').click();
    await toastWith('Substack respondió 500');
    await waitForArticleFile(
      userData,
      'Artículo con fallo',
      (data) => data.substackId === 102 && data.status === 'draft'
    );
    assert.equal(Object.keys(state.drafts).length, 2, 'no debe crear un segundo borrador');
    await win.waitForFunction(() => document.querySelector('.topbar .status-badge')?.textContent?.includes('Borrador en Substack'));

    await win.locator('.topbar .primary-btn').click();
    await win.waitForSelector('.modal');
    await win.locator('.modal .primary-btn').click();
    await toastWith('Publicado en Substack (sin enviar email).');
    assert.equal(state.drafts[102].is_published, true);
    assert.equal(Object.keys(state.drafts).length, 2, 'el reintento debe actualizar el borrador 102');
    assert.equal(state.publishCalls.at(-1).id, 102);

    // Cambiar de artículo y volver: el contenido debe conservarse (no la copia obsoleta de la lista)
    await win.locator('.article-item', { hasText: 'Mi primer post' }).click();
    await win.waitForFunction(() => document.querySelector('.title-input')?.value === 'Mi primer post');
    assert.ok((await win.locator('.markdown-input').inputValue()).includes('Párrafo nuevo añadido.'));
    await win.locator('.article-item', { hasText: 'Artículo con fallo' }).click();
    await win.waitForFunction(() => document.querySelector('.title-input')?.value === 'Artículo con fallo');
    assert.ok((await win.locator('.markdown-input').inputValue()).includes('# Fallo'));
    assert.ok((await win.locator('.markdown-input').inputValue()).includes('Contenido para probar reintentos.'));

    // Conflicto de slug: se avisa, no se publica y se puede corregir
    await win.locator('.new-article-btn').click();
    await win.waitForFunction(() => document.querySelector('.title-input')?.value === '');
    await win.locator('.title-input').fill('Choque de slug');
    const conflictImage = await win.evaluate(async () => {
      const png = Uint8Array.from(
        atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lK3VAAAAAElFTkSuQmCC'),
        (c) => c.charCodeAt(0)
      );
      const response = await window.electronBridge.importImageBuffer({ name: 'conflicto.png', mime: 'image/png', data: png });
      if (!response.ok) throw new Error(response.error.message);
      return response.data;
    });
    await win.locator('.markdown-input').fill(`# Choque\n\n![](${conflictImage.relPath})`);
    const detailsOpen = await win.evaluate(() => document.querySelector('.publish-options')?.open);
    if (!detailsOpen) await win.locator('.publish-options summary').click();
    await win.locator('#slug-input').fill('slug-ocupado');
    await win.locator('.topbar .secondary-btn').click();
    await toastWith('No se pudo fijar el slug');
    const conflictFile = await waitForArticleFile(
      userData,
      'Choque de slug',
      (data) => data.substackId === 103 && data.slugConflict === true
    );
    assert.equal(conflictFile.slug, 'slug-ocupado');
    assert.equal(state.drafts[103].slug, null);
    await win.waitForSelector('.inline-note.warning');

    await win.locator('.topbar .primary-btn').click();
    await toastWith('El slug actual está en uso en otra entrada');
    assert.equal(await win.locator('.modal').count(), 0);

    const stillOpen = await win.evaluate(() => document.querySelector('.publish-options')?.open);
    if (!stillOpen) await win.locator('.publish-options summary').click();
    await win.locator('#slug-input').fill('slug-libre');
    await win.locator('.topbar .secondary-btn').click();
    await toastWith('Borrador actualizado en Substack.');
    assert.equal(state.drafts[103].slug, 'slug-libre');
    assert.equal(Object.keys(state.drafts).length, 3);
    await waitForArticleFile(
      userData,
      'Choque de slug',
      (data) => data.slug === 'slug-libre' && data.slugConflict === false
    );

    // Publicar con email
    await win.locator('.topbar .primary-btn').click();
    await win.waitForSelector('.modal .checkbox-card input');
    await win.locator('.modal .checkbox-card input').check();
    assert.match(await win.locator('.modal .primary-btn').innerText(), /Publicar y enviar email/);
    await win.locator('.modal .primary-btn').click();
    await toastWith('Publicado en Substack y enviado por email a tus suscriptores.');
    assert.equal(state.drafts[103].is_published, true);
    assert.equal(state.publishCalls.at(-1).send, true);
    assert.equal(state.publishCalls.at(-1).id, 103);
    assert.equal(Object.keys(state.drafts).length, 3);

    state.drafts[103].draft_updated_at = 'rev-e2e-1';
    await win.getByRole('button', { name: /Comprobar estado en Substack/ }).click();
    await toastWith('Estado actualizado: publicado en Substack.');
    await waitForArticleFile(
      userData,
      'Choque de slug',
      (data) => data.remoteUpdatedAt === 'rev-e2e-1'
    );
    state.drafts[103].draft_updated_at = 'rev-e2e-2';
    await win.getByRole('button', { name: /Comprobar estado en Substack/ }).click();
    await waitForArticleFile(
      userData,
      'Choque de slug',
      (data) => data.remoteUpdatedAt === 'rev-e2e-2'
    );
    state.drafts[103].draft_updated_at = 'rev-e2e-3';
    await win.locator('.markdown-input').fill('# Choque\n\nVersión local para forzar.');
    await win.locator('.topbar .secondary-btn').click();
    await win.waitForSelector('.modal');
    assert.match(await win.locator('.modal-head h2').innerText(), /cambió en Substack/);
    assert.equal(state.drafts[103].draft_body.includes('Versión local para forzar'), false);
    await win.getByRole('button', { name: 'Cancelar' }).click();
    await win.waitForFunction(() => !document.querySelector('.modal'));
    await win.locator('.topbar .secondary-btn').click();
    await win.waitForSelector('.modal');
    await win.getByRole('button', { name: 'Sobrescribir con la versión local' }).click();
    await toastWith('Cambios guardados como borrador');
    assert.equal(state.drafts[103].draft_body.includes('Versión local para forzar'), true);
    await waitForArticleFile(
      userData,
      'Choque de slug',
      (data) => data.remoteUpdatedAt === 'rev-e2e-3'
    );

    // Eliminar artículo local y comprobar limpieza de su imagen huérfana
    assert.ok(fs.existsSync(path.join(userData, conflictImage.relPath)));
    assert.ok(fs.existsSync(path.join(userData, pixel.relPath)));
    await win.locator('.article-item.active .item-delete').click();
    await win.waitForSelector('.modal .danger-btn');
    await win.locator('.modal .danger-btn').click();
    await toastWith('Artículo eliminado de este equipo.');
    assert.ok(!fs.existsSync(path.join(userData, conflictImage.relPath)), 'la imagen huérfana debe borrarse');
    assert.ok(fs.existsSync(path.join(userData, pixel.relPath)), 'la imagen usada por otro artículo debe conservarse');
    assert.equal(await win.locator('.article-item').count(), 4);
    const fallbackTitle = await win.locator('.title-input').inputValue();
    const fallbackMarkdown = await win.locator('.markdown-input').inputValue();
    assert.ok(fallbackMarkdown.trim().length > 0, 'el artículo activo tras borrar no debe quedar vacío');
    if (fallbackTitle === 'Artículo con fallo') assert.match(fallbackMarkdown, /# Fallo/);
    if (fallbackTitle === 'Mi primer post') assert.match(fallbackMarkdown, /# Hola Substack/);
    if (fallbackTitle === 'Seed article') assert.match(fallbackMarkdown, /# Seed/);

    // Modo día / noche
    const initialTheme = await win.evaluate(() => document.documentElement.dataset.theme);
    const initialBg = await win.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const toggledTheme = initialTheme === 'dark' ? 'light' : 'dark';
    await win.locator('.theme-toggle').click();
    await win.waitForFunction((expected) => document.documentElement.dataset.theme === expected, toggledTheme);
    await sleep(260);
    const toggledBg = await win.evaluate(() => getComputedStyle(document.body).backgroundColor);
    assert.notEqual(toggledBg, initialBg);
    assert.equal(await win.evaluate(() => localStorage.getItem('ss:theme')), toggledTheme);
    if (toggledTheme !== 'light') {
      await win.locator('.theme-toggle').click();
      await win.waitForFunction(() => document.documentElement.dataset.theme === 'light');
      await sleep(260);
    }
    assert.equal(await win.evaluate(() => localStorage.getItem('ss:theme')), 'light');
    await win.screenshot({ path: '/tmp/ss-e2e-light.png' });
    await win.locator('.account-card').click();
    await win.waitForSelector('.modal');
    await sleep(260);
    await win.screenshot({ path: '/tmp/ss-e2e-light-settings.png' });
    await win.locator('.modal-close').click();
    await win.waitForFunction(() => !document.querySelector('.modal'));
    if ((await win.evaluate(() => document.documentElement.dataset.theme)) !== 'dark') {
      await win.locator('.theme-toggle').click();
    }
    await win.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
    await sleep(260);
    assert.equal(await win.evaluate(() => localStorage.getItem('ss:theme')), 'dark');
    await win.screenshot({ path: '/tmp/ss-e2e-final.png' });

    // Atajo de teclado para cambiar de tema
    await win.keyboard.press('Control+Shift+L');
    await win.waitForFunction(() => document.documentElement.dataset.theme === 'light');
    await sleep(200);
    assert.equal(await win.evaluate(() => localStorage.getItem('ss:theme')), 'light');
    await win.keyboard.press('Control+Shift+L');
    await win.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
    await sleep(200);
    assert.equal(await win.evaluate(() => localStorage.getItem('ss:theme')), 'dark');

    assert.deepEqual(consoleErrors, [], `Errores de consola en la ventana: ${consoleErrors.join(' | ')}`);
    console.log('E2E OK');
  } catch (error) {
    console.error('E2E FAILED:', error);
    if (app) {
      try {
        const windows = app.windows();
        if (windows[0]) await windows[0].screenshot({ path: '/tmp/ss-e2e-failure.png' });
      } catch {}
    }
    process.exitCode = 1;
  } finally {
    if (app) await app.close().catch(() => {});
    server.close();
    fs.rmSync(userData, { recursive: true, force: true });
    fs.rmSync(firefoxRoot, { recursive: true, force: true });
  }
}

main();

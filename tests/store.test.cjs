const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-store-'));
process.env.SUBSTACK_STUDIO_USER_DATA = tmp;

const store = require('../electron/store.cjs');

test.after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

function makeArticle(overrides = {}) {
  const now = new Date().toISOString();
  return {
    id: 'article-test-0001',
    title: 'Título',
    subtitle: '',
    slug: 'titulo',
    markdown: 'Hola',
    coverPath: '',
    coverUrl: '',
    substackId: null,
    status: 'local',
    createdAt: now,
    updatedAt: now,
    rev: 1,
    ...overrides
  };
}

test('guarda, lista, actualiza campos y elimina artículos', () => {
  const article = store.saveArticle(makeArticle());
  assert.equal(store.listArticles().length, 1);
  assert.equal(store.listArticles()[0].title, 'Título');

  store.updateArticleFields(article.id, { substackId: 42, status: 'draft' });
  const updated = store.listArticles()[0];
  assert.equal(updated.substackId, 42);
  assert.equal(updated.status, 'draft');

  store.deleteArticle(article.id);
  assert.equal(store.listArticles().length, 0);
});

test('ignora escrituras con revisión obsoleta', () => {
  const newer = makeArticle({ id: 'article-rev-0001', markdown: 'nuevo', rev: 5 });
  store.saveArticle(newer);
  const stale = makeArticle({ id: 'article-rev-0001', markdown: 'viejo', rev: 3 });
  store.saveArticle(stale);
  const onDisk = JSON.parse(fs.readFileSync(path.join(tmp, 'articles', 'article-rev-0001.json'), 'utf8'));
  assert.equal(onDisk.markdown, 'nuevo');
  assert.equal(onDisk.rev, 5);
});

test('conserva campos sincronizados cuando llega la misma revisión', () => {
  const article = makeArticle({ id: 'article-sync-0001', rev: 4 });
  store.saveArticle(article);
  store.updateArticleFields(article.id, { substackId: 99, status: 'published', syncedFingerprint: 'abc' });
  const staleClone = makeArticle({ id: 'article-sync-0001', rev: 4 });
  store.saveArticle(staleClone);
  const onDisk = JSON.parse(fs.readFileSync(path.join(tmp, 'articles', 'article-sync-0001.json'), 'utf8'));
  assert.equal(onDisk.substackId, 99);
  assert.equal(onDisk.status, 'published');
  assert.equal(onDisk.syncedFingerprint, 'abc');
});

test('importa imágenes al almacén y rechaza rutas no válidas', () => {
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const imported = store.importImageBuffer({ name: 'test.png', mime: 'image/png', data: png });
  assert.match(imported.relPath, /^assets\/.*\.png$/);
  assert.ok(fs.existsSync(path.join(tmp, imported.relPath)));
  assert.equal(store.resolveMediaPath('../secreto.txt'), null);
  assert.equal(store.resolveMediaPath(imported.relPath), path.join(tmp, imported.relPath));
  assert.throws(
    () => store.importImageBuffer({ name: 'malware.exe', mime: 'application/octet-stream', data: png }),
    /Formato de imagen/
  );
});

test('limpia imágenes huérfanas al borrar artículos', () => {
  fs.rmSync(path.join(tmp, 'assets'), { recursive: true, force: true });
  fs.mkdirSync(path.join(tmp, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'assets', 'usada.png'), 'a');
  fs.writeFileSync(path.join(tmp, 'assets', 'portada.png'), 'b');
  fs.writeFileSync(path.join(tmp, 'assets', 'huerfana.png'), 'c');
  const article = store.saveArticle(
    makeArticle({
      id: 'article-assets-0001',
      markdown: '![x](assets/usada.png)',
      coverPath: 'assets/portada.png'
    })
  );

  const first = store.pruneUnusedAssets();
  assert.equal(first.removed, 1);
  assert.ok(fs.existsSync(path.join(tmp, 'assets', 'usada.png')));
  assert.ok(fs.existsSync(path.join(tmp, 'assets', 'portada.png')));
  assert.ok(!fs.existsSync(path.join(tmp, 'assets', 'huerfana.png')));

  const result = store.deleteArticle(article.id);
  assert.equal(result.removedAssets, 2);
  assert.ok(!fs.existsSync(path.join(tmp, 'assets', 'usada.png')));
  assert.ok(!fs.existsSync(path.join(tmp, 'assets', 'portada.png')));
});

test('guarda copias de seguridad del artículo antes de reemplazarlo', () => {
  const article = makeArticle({ id: 'article-backup-0001', title: 'Original' });
  const backup = store.saveBackup(article);
  assert.match(backup.fileName, /^article-backup-0001-.*\.json$/);
  const saved = JSON.parse(fs.readFileSync(path.join(tmp, 'backups', backup.fileName), 'utf8'));
  assert.equal(saved.article.title, 'Original');
  assert.ok(saved.backedUpAt);
});


test('cachea URLs de imágenes por hash y namespace', () => {
  const dir = path.join(tmp, 'cache-test');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'foto.png');
  fs.writeFileSync(file, 'version-1');
  const hash1 = store.imageFileHash(file);
  assert.equal(store.getCachedImageUrlByKey(`pub1:${hash1}`), null);
  store.setCachedImageUrlByKey(`pub1:${hash1}`, 'https://cdn.example/1.png');
  assert.equal(store.getCachedImageUrlByKey(`pub1:${hash1}`), 'https://cdn.example/1.png');
  assert.equal(store.getCachedImageUrlByKey(`pub2:${hash1}`), null);
  fs.writeFileSync(file, 'version-2');
  const hash2 = store.imageFileHash(file);
  assert.notEqual(hash1, hash2);
  assert.equal(store.getCachedImageUrlByKey(`pub1:${hash2}`), null);
});


test('conserva hasta 30 copias por artículo sin borrar las de otros', () => {
  const a = makeArticle({ id: 'article-backup-a001', rev: 1 });
  const b = makeArticle({ id: 'article-backup-b001', rev: 1 });
  for (let index = 0; index < 35; index += 1) {
    store.saveBackup({ ...a, markdown: `Versión ${index}` });
  }
  for (let index = 0; index < 5; index += 1) {
    store.saveBackup({ ...b, markdown: `Otra ${index}` });
  }
  const files = fs.readdirSync(path.join(tmp, 'backups'));
  assert.equal(files.filter((name) => name.startsWith('article-backup-a001-')).length, 30);
  assert.equal(files.filter((name) => name.startsWith('article-backup-b001-')).length, 5);
});

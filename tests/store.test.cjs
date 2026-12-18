const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-store-'));
process.env.WRITEFREELY_STUDIO_USER_DATA = tmp;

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
    writeFreelyId: null,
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

  store.updateArticleFields(article.id, { writeFreelyId: '42', status: 'draft' });
  const updated = store.listArticles()[0];
  assert.equal(updated.writeFreelyId, '42');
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
  store.updateArticleFields(article.id, { writeFreelyId: '99', status: 'published', syncedFingerprint: 'abc' });
  const staleClone = makeArticle({ id: 'article-sync-0001', rev: 4 });
  store.saveArticle(staleClone);
  const onDisk = JSON.parse(fs.readFileSync(path.join(tmp, 'articles', 'article-sync-0001.json'), 'utf8'));
  assert.equal(onDisk.writeFreelyId, '99');
  assert.equal(onDisk.status, 'published');
  assert.equal(onDisk.syncedFingerprint, 'abc');
});

test('migra artículos antiguos de Substack a contenido local', () => {
  const id = 'article-legacy-0001';
  const file = path.join(tmp, 'articles', `${id}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    JSON.stringify({
      ...makeArticle({
        id,
        status: 'published',
        substackId: 123,
        substackPublicationUrl: 'https://old.substack.com',
        publishedUrl: 'https://old.substack.com/p/old',
        editUrl: 'https://old.substack.com/publish/post/123',
        publishedAt: '2026-01-01',
        remoteUpdatedAt: 'old',
        syncedFingerprint: 'old',
        hasUnpublishedChanges: true,
        slugConflict: true
      })
    })
  );

  const migrated = store.listArticles().find((article) => article.id === id);
  assert.equal(migrated.status, 'local');
  assert.equal(migrated.substackId, undefined);
  assert.equal(migrated.substackPublicationUrl, undefined);
  assert.equal(migrated.publishedUrl, '');
  assert.equal(migrated.editUrl, '');
  assert.equal(migrated.publishedAt, null);
  assert.equal(migrated.remoteUpdatedAt, '');
  assert.equal(migrated.syncedFingerprint, '');
  assert.equal(migrated.hasUnpublishedChanges, false);
  assert.equal(migrated.slugConflict, false);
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

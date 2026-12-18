const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');


function userDataDir() {
  if (process.env.WRITEFREELY_STUDIO_USER_DATA) return process.env.WRITEFREELY_STUDIO_USER_DATA;
  const { app } = require('electron');
  return app.getPath('userData');
}

function articlesDir() {
  return path.join(userDataDir(), 'articles');
}

function assetsDir() {
  return path.join(userDataDir(), 'assets');
}

function backupsDir() {
  return path.join(userDataDir(), 'backups');
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function writeFileAtomicSync(target, data, options = {}) {
  const temp = `${target}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  const mode = options.mode ?? 0o600;
  const fd = fs.openSync(temp, 'w', mode);
  try {
    fs.writeFileSync(fd, data);
    try {
      fs.fsyncSync(fd);
    } catch {}
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(temp, target);
  try {
    const dirFd = fs.openSync(path.dirname(target), 'r');
    try {
      fs.fsyncSync(dirFd);
    } finally {
      fs.closeSync(dirFd);
    }
  } catch {}
  try {
    fs.chmodSync(target, mode);
  } catch {}
}

function assertId(id) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9-]{4,80}$/.test(id)) {
    throw new Error('Identificador de artículo no válido.');
  }
}

function articleFile(id) {
  assertId(id);
  return path.join(articlesDir(), `${id}.json`);
}

function listArticles() {
  const dir = articlesDir();
  if (!fs.existsSync(dir)) return [];
  const articles = [];
  for (const entry of fs.readdirSync(dir)) {
    if (!entry.endsWith('.json')) continue;
    try {
      const file = path.join(dir, entry);
      const article = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (article && typeof article.id === 'string') {
        const migrated = migrateLegacySubstackArticle(article);
        if (migrated.changed) writeFileAtomicSync(file, JSON.stringify(migrated.article, null, 2), { mode: 0o600 });
        articles.push(migrated.article);
      }
    } catch {
      // Ignore corrupt files instead of blocking the whole library.
    }
  }
  articles.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  return articles;
}

function writeArticle(article) {
  assertId(article.id);
  ensureDir(articlesDir());
  const target = articleFile(article.id);
  writeFileAtomicSync(target, JSON.stringify(article, null, 2), { mode: 0o600 });
  return article;
}

const SYNC_FIELDS = [
  'writeFreelyId',
  'writeFreelyPublicationUrl',
  'remoteUpdatedAt',
  'status',
  'editUrl',
  'publishedUrl',
  'publishedAt',
  'coverUrl',
  'lastSyncedAt',
  'syncedFingerprint',
  'writeFreelyFingerprint',
  'slugConflict',
  'mastodonUrl',
  'mastodonStatusId',
  'mastodonPostedAt'
];

function migrateLegacySubstackArticle(article) {
  if (!article || typeof article !== 'object') return { article, changed: false };
  const hasLegacyFields =
    Object.prototype.hasOwnProperty.call(article, 'substackId') ||
    Object.prototype.hasOwnProperty.call(article, 'substackPublicationUrl');
  if (!hasLegacyFields) return { article, changed: false };

  const migrated = { ...article };
  delete migrated.substackId;
  delete migrated.substackPublicationUrl;
  delete migrated.coverUrl;

  if (!migrated.writeFreelyId) {
    migrated.status = 'local';
    migrated.publishedUrl = '';
    migrated.editUrl = '';
    migrated.publishedAt = null;
    migrated.remoteUpdatedAt = '';
    migrated.lastSyncedAt = '';
    migrated.syncedFingerprint = '';
    migrated.hasUnpublishedChanges = false;
    migrated.slugConflict = false;
  }
  return { article: migrated, changed: true };
}

function readArticleFile(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function saveArticle(article) {
  if (!article || typeof article !== 'object') throw new Error('Artículo no válido.');
  const now = new Date().toISOString();
  const normalized = migrateLegacySubstackArticle({
    ...article,
    id: String(article.id),
    title: String(article.title ?? ''),
    subtitle: String(article.subtitle ?? ''),
    slug: String(article.slug ?? ''),
    markdown: String(article.markdown ?? ''),
    coverPath: String(article.coverPath ?? ''),
    coverUrl: String(article.coverUrl ?? ''),
    status: article.status || 'local',
    createdAt: article.createdAt || now,
    updatedAt: article.updatedAt || now,
    rev: Number.isFinite(Number(article.rev)) ? Number(article.rev) : 0
  }).article;

  let existing = readArticleFile(articleFile(normalized.id));
  if (existing) {
    const migratedExisting = migrateLegacySubstackArticle(existing);
    existing = migratedExisting.article;
    if (migratedExisting.changed) {
      writeArticle(existing);
    }
    const existingRev = Number(existing.rev || 0);
    if (existingRev > normalized.rev) {
      // Llegó una escritura obsoleta después de una más reciente: no la aplicamos.
      return existing;
    }
    if (existingRev === normalized.rev) {
      for (const key of SYNC_FIELDS) {
        if (existing[key] !== undefined) normalized[key] = existing[key];
      }
    }
  }
  return writeArticle(normalized);
}

function updateArticleFields(id, fields) {
  let current;
  try {
    current = JSON.parse(fs.readFileSync(articleFile(id), 'utf8'));
  } catch {
    throw new Error('No se encontró el artículo local.');
  }
  const migrated = migrateLegacySubstackArticle(current);
  return writeArticle({ ...migrated.article, ...fields });
}

function pruneUnusedAssets() {
  const dir = assetsDir();
  if (!fs.existsSync(dir)) return { removed: 0 };
  const references = [];
  if (!fs.existsSync(articlesDir())) return { removed: 0 };
  for (const entry of fs.readdirSync(articlesDir())) {
    if (!entry.endsWith('.json')) continue;
    const article = readArticleFile(path.join(articlesDir(), entry));
    if (!article) {
      // Ante un artículo ilegible preferimos no borrar nada.
      return { removed: 0 };
    }
    references.push(String(article.coverPath || ''), String(article.markdown || ''));
  }
  let removed = 0;
  for (const entry of fs.readdirSync(dir)) {
    const full = path.join(dir, entry);
    let stat;
    try {
      stat = fs.statSync(full);
    } catch {
      continue;
    }
    if (!stat.isFile()) continue;
    if (!references.some((text) => text.includes(entry))) {
      try {
        fs.unlinkSync(full);
        removed += 1;
      } catch {
        // Si no se puede borrar, se reintentará en la próxima limpieza.
      }
    }
  }
  return { removed };
}

function deleteArticle(id) {
  try {
    fs.unlinkSync(articleFile(id));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const { removed } = pruneUnusedAssets();
  return { ok: true, removedAssets: removed };
}

function pruneOldBackups(articleId, keep = 30) {
  const dir = backupsDir();
  if (!fs.existsSync(dir)) return;
  const safeId = String(articleId || '').replace(/[^a-zA-Z0-9-]/g, '-');
  const prefix = safeId ? `${safeId}-` : '';
  const files = fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.json') && (!prefix || name.startsWith(prefix)))
    .map((name) => {
      const full = path.join(dir, name);
      let mtime = 0;
      try {
        mtime = fs.statSync(full).mtimeMs;
      } catch {
        mtime = 0;
      }
      return { name, full, mtime };
    })
    .sort((a, b) => b.mtime - a.mtime);
  for (const extra of files.slice(keep)) {
    try {
      fs.unlinkSync(extra.full);
    } catch {
      // La copia de seguridad es best-effort.
    }
  }
}

function getLatestBackup(articleId) {
  const safeId = String(articleId || '').replace(/[^a-zA-Z0-9-]/g, '-');
  const dir = backupsDir();
  if (!fs.existsSync(dir)) return null;
  const files = fs
    .readdirSync(dir)
    .filter((name) => name.startsWith(`${safeId}-`) && name.endsWith('.json'))
    .map((name) => {
      const full = path.join(dir, name);
      let mtime = 0;
      try {
        mtime = fs.statSync(full).mtimeMs;
      } catch {
        mtime = 0;
      }
      return { name, full, mtime };
    })
    .sort((a, b) => b.mtime - a.mtime);
  for (const file of files) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file.full, 'utf8'));
      if (parsed && parsed.article && parsed.article.id === articleId) {
        return {
          fileName: file.name,
          backedUpAt: parsed.backedUpAt || new Date(file.mtime).toISOString(),
          article: parsed.article
        };
      }
    } catch {
      // Ignoramos copias corruptas y probamos la siguiente.
    }
  }
  return null;
}

function saveBackup(article) {
  if (!article || typeof article !== 'object') throw new Error('Artículo no válido.');
  const dir = backupsDir();
  ensureDir(dir);
  const now = new Date();
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const safeId = String(article.id || 'articulo').replace(/[^a-zA-Z0-9-]/g, '-');
  const fileName = `${safeId}-${stamp}-${crypto.randomBytes(2).toString('hex')}.json`;
  const fullPath = path.join(dir, fileName);
  writeFileAtomicSync(
    fullPath,
    JSON.stringify({ backedUpAt: now.toISOString(), article }, null, 2),
    { mode: 0o600 }
  );
  pruneOldBackups(safeId, 30);
  return { fileName, backedUpAt: now.toISOString() };
}

module.exports = {
  userDataDir,
  articlesDir,
  assetsDir,
  backupsDir,
  mediaRoot: userDataDir,
  listArticles,
  saveArticle,
  updateArticleFields,
  deleteArticle,
  saveBackup,
  getLatestBackup,
  pruneUnusedAssets
};

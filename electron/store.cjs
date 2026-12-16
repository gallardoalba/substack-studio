const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.svg', '.bmp']);
const MIME_TO_EXT = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/avif': '.avif',
  'image/svg+xml': '.svg',
  'image/bmp': '.bmp'
};
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

function userDataDir() {
  if (process.env.SUBSTACK_STUDIO_USER_DATA) return process.env.SUBSTACK_STUDIO_USER_DATA;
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
      const article = JSON.parse(fs.readFileSync(path.join(dir, entry), 'utf8'));
      if (article && typeof article.id === 'string') articles.push(article);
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
  'substackId',
  'substackPublicationUrl',
  'remoteUpdatedAt',
  'status',
  'editUrl',
  'publishedUrl',
  'publishedAt',
  'coverUrl',
  'lastSyncedAt',
  'syncedFingerprint',
  'hasUnpublishedChanges',
  'slugConflict',
  'mastodonUrl',
  'mastodonStatusId',
  'mastodonPostedAt'
];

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
  const normalized = {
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
  };

  const existing = readArticleFile(articleFile(normalized.id));
  if (existing) {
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
  return writeArticle({ ...current, ...fields });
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

function sanitizeBaseName(name) {
  const base = path.basename(String(name || 'imagen'));
  const ext = path.extname(base).toLowerCase();
  let stem = path.basename(base, path.extname(base));
  stem = stem
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  if (!stem) stem = 'imagen';
  return `${stem}${ext}`;
}

function storedName(originalName) {
  return `${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${sanitizeBaseName(originalName)}`;
}

let imageUrlCache = null;

function imageCacheFile() {
  return path.join(userDataDir(), 'image-cache.json');
}

function loadImageCache() {
  if (imageUrlCache) return imageUrlCache;
  try {
    const parsed = JSON.parse(fs.readFileSync(imageCacheFile(), 'utf8'));
    imageUrlCache = parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    imageUrlCache = {};
  }
  return imageUrlCache;
}

function imageFileHash(filePath) {
  const bytes = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function getCachedImageUrlByKey(key) {
  const cache = loadImageCache();
  return typeof cache[key] === 'string' ? cache[key] : null;
}

function setCachedImageUrlByKey(key, url) {
  try {
    const cache = loadImageCache();
    cache[key] = url;
    const entries = Object.entries(cache);
    if (entries.length > 500) {
      for (const [oldKey] of entries.slice(0, entries.length - 500)) delete cache[oldKey];
    }
    const target = imageCacheFile();
    writeFileAtomicSync(target, JSON.stringify(cache, null, 2), { mode: 0o600 });
  } catch {
    // La caché de URLs es una optimización best-effort.
  }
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

function importImageFile(sourcePath) {
  const resolved = path.resolve(String(sourcePath || ''));
  let stat;
  try {
    stat = fs.statSync(resolved);
  } catch {
    throw new Error('No se encontró la imagen seleccionada.');
  }
  if (!stat.isFile()) throw new Error('La ruta seleccionada no es un archivo.');
  if (stat.size > MAX_IMAGE_BYTES) throw new Error('La imagen supera los 25 MB permitidos.');
  const ext = path.extname(resolved).toLowerCase();
  if (!IMAGE_EXTENSIONS.has(ext)) {
    throw new Error('Formato de imagen no admitido. Usa PNG, JPG, GIF, WEBP, AVIF o SVG.');
  }
  ensureDir(assetsDir());
  const name = storedName(path.basename(resolved));
  fs.copyFileSync(resolved, path.join(assetsDir(), name));
  return { relPath: `assets/${name}`, name: path.basename(resolved), size: stat.size };
}

function importImageBuffer({ name, mime, data }) {
  let ext = path.extname(String(name || '')).toLowerCase();
  if (!IMAGE_EXTENSIONS.has(ext)) ext = MIME_TO_EXT[String(mime || '').toLowerCase()] || '';
  if (!IMAGE_EXTENSIONS.has(ext)) {
    throw new Error('Formato de imagen no admitido. Usa PNG, JPG, GIF, WEBP, AVIF o SVG.');
  }
  const buffer = Buffer.from(data);
  if (!buffer.length) throw new Error('La imagen está vacía.');
  if (buffer.length > MAX_IMAGE_BYTES) throw new Error('La imagen supera los 25 MB permitidos.');
  ensureDir(assetsDir());
  const fileName = storedName(`imagen${ext}`);
  fs.writeFileSync(path.join(assetsDir(), fileName), buffer);
  return { relPath: `assets/${fileName}`, name: `imagen${ext}`, size: buffer.length };
}

function resolveMediaPath(relPath) {
  const root = userDataDir();
  const cleaned = String(relPath || '').replace(/^\/+/, '');
  const resolved = path.resolve(root, cleaned);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    return null;
  }
  return resolved;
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
  imageFileHash,
  getCachedImageUrlByKey,
  setCachedImageUrlByKey,
  pruneUnusedAssets,
  importImageFile,
  importImageBuffer,
  resolveMediaPath,
  IMAGE_EXTENSIONS
};

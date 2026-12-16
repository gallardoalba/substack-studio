const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

let sqliteModule = null;
let sqliteChecked = false;
const cache = new Map();

function loadSqlite() {
  if (!sqliteChecked) {
    sqliteChecked = true;
    try {
      sqliteModule = require('node:sqlite');
    } catch {
      sqliteModule = null;
    }
  }
  return sqliteModule;
}

function defaultRoots() {
  const home = os.homedir();
  return [
    path.join(home, '.mozilla', 'firefox'),
    path.join(home, 'snap', 'firefox', 'common', '.mozilla', 'firefox'),
    path.join(home, '.var', 'app', 'org.mozilla.firefox', '.mozilla', 'firefox')
  ];
}

function findCookieDbs(roots) {
  const found = [];
  for (const root of roots) {
    let entries = [];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      const dbPath = path.join(root, entry.name, 'cookies.sqlite');
      if (fs.existsSync(dbPath) && !found.includes(dbPath)) found.push(dbPath);
    }
    const direct = path.join(root, 'cookies.sqlite');
    if (fs.existsSync(direct) && !found.includes(direct)) found.push(direct);
  }
  return found;
}

function fileSignature(dbPath) {
  let signature = '';
  for (const suffix of ['', '-wal']) {
    try {
      const stat = fs.statSync(dbPath + suffix);
      signature += `${stat.size}:${stat.mtimeMs};`;
    } catch {
      signature += '0;';
    }
  }
  return signature;
}

function readCookiesFromDb(dbPath) {
  const sqlite = loadSqlite();
  if (!sqlite) return [];
  const signature = fileSignature(dbPath);
  const cached = cache.get(dbPath);
  if (cached && cached.signature === signature) return cached.cookies;

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-ff-'));
  let db = null;
  try {
    for (const suffix of ['', '-wal', '-shm']) {
      const source = dbPath + suffix;
      if (fs.existsSync(source)) {
        const destination = path.join(tempDir, `cookies.sqlite${suffix}`);
        fs.copyFileSync(source, destination);
        try {
          fs.chmodSync(destination, 0o600);
        } catch {}
      }
    }
    db = new sqlite.DatabaseSync(path.join(tempDir, 'cookies.sqlite'));
    const rows = db
      .prepare(
        "SELECT name, value, host, path, expiry, lastAccessed FROM moz_cookies WHERE name IN ('connect.sid', 'substack.sid') AND value IS NOT NULL AND value != '' ORDER BY lastAccessed DESC"
      )
      .all();
    const now = Date.now();
    const cookies = rows
      .map((row) => ({
        name: String(row.name),
        value: String(row.value),
        host: String(row.host || ''),
        lastAccessed: Number(row.lastAccessed || 0),
        expiry: Number(row.expiry || 0)
      }))
      .filter((cookie) => cookie.expiry === 0 || cookie.expiry * 1000 > now);
    cache.set(dbPath, { signature, cookies });
    return cookies;
  } catch {
    return [];
  } finally {
    try {
      if (db) db.close();
    } catch {
      // La base temporal se elimina igualmente.
    }
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Limpieza best-effort.
    }
  }
}

function hostPriority(host, publicationHost) {
  const normalized = String(host || '').replace(/^\./, '').toLowerCase();
  const pub = String(publicationHost || '').toLowerCase();
  if (!normalized || !pub) return 0;
  if (normalized === pub) return 3;
  if (normalized === 'substack.com' && pub.endsWith('.substack.com')) return 2;
  if (pub.endsWith(`.${normalized}`) || normalized.endsWith(`.${pub}`)) return 1;
  return 0;
}

function getFirefoxSubstackCookies(publicationUrl, options = {}) {
  let publicationHost = '';
  try {
    publicationHost = new URL(publicationUrl).hostname;
  } catch {
    publicationHost = '';
  }
  const roots =
    options.roots ||
    (process.env.SUBSTACK_STUDIO_FIREFOX_ROOT
      ? [process.env.SUBSTACK_STUDIO_FIREFOX_ROOT]
      : defaultRoots());
  const cookies = [];
  for (const dbPath of findCookieDbs(roots)) {
    for (const cookie of readCookiesFromDb(dbPath)) {
      cookies.push({
        ...cookie,
        priority: hostPriority(cookie.host, publicationHost)
      });
    }
  }
  cookies.sort((a, b) => b.priority - a.priority || b.lastAccessed - a.lastAccessed);
  return cookies;
}

function clearFirefoxCookieCache() {
  cache.clear();
}

module.exports = {
  defaultRoots,
  findCookieDbs,
  getFirefoxSubstackCookies,
  clearFirefoxCookieCache
};

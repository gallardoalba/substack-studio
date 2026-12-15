const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { getFirefoxSubstackCookies, findCookieDbs, clearFirefoxCookieCache } = require('../electron/firefox-cookies.cjs');

function makeFirefoxProfile(rows) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-ff-test-'));
  const profile = path.join(root, 'abc123.default');
  fs.mkdirSync(profile, { recursive: true });
  const dbPath = path.join(profile, 'cookies.sqlite');
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(dbPath);
  db.exec(
    'CREATE TABLE moz_cookies (id INTEGER PRIMARY KEY, name TEXT, value TEXT, host TEXT, path TEXT, expiry INTEGER, lastAccessed INTEGER)'
  );
  const insert = db.prepare(
    'INSERT INTO moz_cookies (name, value, host, path, expiry, lastAccessed) VALUES (?, ?, ?, ?, ?, ?)'
  );
  for (const row of rows) {
    insert.run(row.name, row.value, row.host, row.path || '/', row.expiry ?? 0, row.lastAccessed ?? 0);
  }
  db.close();
  return root;
}

test('localiza cookies de Substack en perfiles de Firefox y prioriza el dominio de la publicación', () => {
  clearFirefoxCookieCache();
  const root = makeFirefoxProfile([
    { name: 'connect.sid', value: 'otra', host: '.substack.com', lastAccessed: 500 },
    { name: 'connect.sid', value: 'exacta', host: 'mi-publicacion.substack.com', lastAccessed: 100 },
    { name: 'connect.sid', value: 'caducada', host: 'mi-publicacion.substack.com', expiry: 1 },
    { name: 'substack.sid', value: 'hub', host: '.substack.com', lastAccessed: 900 },
    { name: 'otra-cookie', value: 'no', host: 'mi-publicacion.substack.com', lastAccessed: 2000 }
  ]);
  try {
    assert.equal(findCookieDbs([root]).length, 1);
    const cookies = getFirefoxSubstackCookies('https://mi-publicacion.substack.com', { roots: [root] });
    assert.deepEqual(
      cookies.map((cookie) => cookie.value),
      ['exacta', 'hub', 'otra']
    );
    assert.equal(cookies[0].priority, 3);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('devuelve lista vacía si no hay perfiles o la base no existe', () => {
  clearFirefoxCookieCache();
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-ff-empty-'));
  try {
    assert.deepEqual(getFirefoxSubstackCookies('https://x.substack.com', { roots: [empty] }), []);
    assert.deepEqual(getFirefoxSubstackCookies('https://x.substack.com', { roots: [path.join(empty, 'nope')] }), []);
  } finally {
    fs.rmSync(empty, { recursive: true, force: true });
  }
});

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  fingerprintArticle,
  legacyFingerprintArticle,
  matchesStoredFingerprint
} = require('../electron/fingerprint.cjs');

test('la huella de sincronización es estable y detecta cambios de contenido', async () => {
  const { fingerprintArticle: rendererFingerprint } = await import('../src/lib/fingerprint.js');
  const base = {
    title: 'Hola',
    subtitle: '',
    markdown: 'Texto',
    coverPath: '',
    slug: 'hola',
    coverUrl: 'https://cdn.test/a.png',
    updatedAt: '2026-01-01'
  };
  const first = fingerprintArticle(base);
  assert.equal(first, fingerprintArticle({ ...base, coverUrl: 'https://otro', updatedAt: '2026-02-02' }));
  assert.equal(first, rendererFingerprint(base));
  assert.notEqual(first, fingerprintArticle({ ...base, markdown: 'Texto distinto' }));
  assert.notEqual(first, fingerprintArticle({ ...base, slug: 'otro-slug' }));
  assert.notEqual(first, fingerprintArticle({ ...base, coverPath: 'assets/a.png' }));
  assert.equal(first.length, 32);
  const legacy = legacyFingerprintArticle(base);
  assert.equal(matchesStoredFingerprint(base, legacy), true);
  assert.equal(matchesStoredFingerprint({ ...base, markdown: 'cambiado' }, legacy), false);
});

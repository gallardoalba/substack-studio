const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { migrateLegacyUserData } = require('../electron/user-data.cjs');

function fakeApp(appData, userData) {
  return {
    name: '',
    paths: { appData, userData },
    setName(value) {
      this.name = value;
    },
    setPath(key, value) {
      this.paths[key] = value;
    },
    getPath(key) {
      return this.paths[key];
    }
  };
}

test('migra el directorio antiguo de Substack Studio', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'writefreely-user-data-'));
  const appData = path.join(root, 'config');
  const legacy = path.join(appData, 'Substack Studio');
  const current = path.join(appData, 'WriteFreely Studio');
  fs.mkdirSync(path.join(legacy, 'articles'), { recursive: true });
  fs.writeFileSync(path.join(legacy, 'settings.json'), '{"legacy":true}');
  fs.writeFileSync(path.join(legacy, 'articles', 'one.json'), '{"id":"one"}');

  const app = fakeApp(appData, current);
  const result = migrateLegacyUserData(app, {});

  assert.equal(result.migrated, true);
  assert.equal(app.name, 'WriteFreely Studio');
  assert.equal(fs.readFileSync(path.join(current, 'settings.json'), 'utf8'), '{"legacy":true}');
  assert.equal(fs.readFileSync(path.join(current, 'articles', 'one.json'), 'utf8'), '{"id":"one"}');
  fs.rmSync(root, { recursive: true, force: true });
});

test('elimina credenciales antiguas sin borrar otros ajustes', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'writefreely-settings-'));
  const appData = path.join(root, 'config');
  const current = path.join(appData, 'WriteFreely Studio');
  fs.mkdirSync(current, { recursive: true });
  fs.writeFileSync(
    path.join(current, 'settings.json'),
    JSON.stringify({
      publicationUrl: 'https://old.substack.com',
      cookieEnc: 'old-secret',
      deeplKeyEnc: 'deepl-secret',
      mastodonTokenEnc: 'mastodon-secret'
    })
  );

  const app = fakeApp(appData, current);
  const result = migrateLegacyUserData(app, {});

  assert.equal(result.error, null);
  const settings = JSON.parse(fs.readFileSync(path.join(current, 'settings.json'), 'utf8'));
  assert.equal(settings.publicationUrl, undefined);
  assert.equal(settings.cookieEnc, undefined);
  assert.equal(settings.deeplKeyEnc, 'deepl-secret');
  assert.equal(settings.mastodonTokenEnc, 'mastodon-secret');
  fs.rmSync(root, { recursive: true, force: true });
});

test('usa el directorio temporal indicado por la variable de entorno', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'writefreely-user-data-env-'));
  const override = path.join(root, 'override');
  const app = fakeApp(path.join(root, 'config'), path.join(root, 'current'));
  const result = migrateLegacyUserData(app, { WRITEFREELY_STUDIO_USER_DATA: override });

  assert.equal(result.override, true);
  assert.equal(app.getPath('userData'), override);
  fs.rmSync(root, { recursive: true, force: true });
});

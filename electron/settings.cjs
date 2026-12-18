const { app, safeStorage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const api = require('./api.cjs');
const deepl = require('./deepl.cjs');
const mastodon = require('./mastodon.cjs');

let cache = null;

function settingsFile() {
  return path.join(app.getPath('userData'), 'settings.json');
}

function getStorageBackend() {
  try {
    return safeStorage.getSelectedStorageBackend?.() || null;
  } catch {
    return null;
  }
}

function canEncrypt() {
  try {
    if (process.platform === 'linux') {
      const backend = getStorageBackend();
      // basic_text solo ofusca; no lo presentamos como cifrado real.
      return ['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6'].includes(backend);
    }
    return safeStorage.isEncryptionAvailable();
  } catch {
    return false;
  }
}

function storageInfo() {
  const backend = getStorageBackend();
  const encryptionAvailable = canEncrypt();
  return {
    backend,
    encryptionAvailable,
    realEncryption: encryptionAvailable
  };
}

function encryptSecret(value) {
  try {
    if (canEncrypt()) {
      return safeStorage.encryptString(value).toString('base64');
    }
  } catch {
    // Fall back to a 0600 file when no keyring is available.
  }
  return null;
}

function readSecret(record, encKey, plainKey) {
  if (record[encKey]) {
    try {
      return {
        value: safeStorage.decryptString(Buffer.from(record[encKey], 'base64')),
        failed: false
      };
    } catch {
      return { value: '', failed: true };
    }
  }
  return { value: String(record[plainKey] || ''), failed: false };
}

function readRecord() {
  try {
    return JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
  } catch {
    return {};
  }
}

function load() {
  if (cache) return cache;
  const record = readRecord();
  const token = readSecret(record, 'tokenEnc', 'token');
  const deeplKey = readSecret(record, 'deeplKeyEnc', 'deeplKey');
  const mastodonToken = readSecret(record, 'mastodonTokenEnc', 'mastodonToken');
  const decryptFailed = new Set();
  if (token.failed) decryptFailed.add('token');
  if (deeplKey.failed) decryptFailed.add('deeplKey');
  if (mastodonToken.failed) decryptFailed.add('mastodonToken');
  cache = {
    instanceUrl: String(record.instanceUrl || ''),
    publicationName: String(record.publicationName || ''),
    collectionAlias: String(record.collectionAlias || ''),
    username: String(record.username || ''),
    token: token.value,
    deeplKey: deeplKey.value,
    mastodonInstanceUrl: String(record.mastodonInstanceUrl || ''),
    mastodonToken: mastodonToken.value,
    mastodonAccountId: String(record.mastodonAccountId || ''),
    mastodonAcct: String(record.mastodonAcct || ''),
    mastodonDisplayName: String(record.mastodonDisplayName || ''),
    mastodonAccountUrl: String(record.mastodonAccountUrl || ''),
    _decryptFailed: decryptFailed
  };
  return cache;
}

function persist(settings, options = {}) {
  const dir = app.getPath('userData');
  fs.mkdirSync(dir, { recursive: true });
  const previous = readRecord();
  const touchedSecrets = new Set(options.touchedSecrets || []);
  const decryptFailed =
    settings._decryptFailed instanceof Set ? settings._decryptFailed : new Set();
  const nextDecryptFailed = new Set();
  const record = {
    instanceUrl: settings.instanceUrl || '',
    publicationName: settings.publicationName || '',
    collectionAlias: settings.collectionAlias || '',
    username: settings.username || ''
  };
  const persistSecret = (key, encKey, plainKey) => {
    const value = settings[key];
    if (value) {
      const encrypted = encryptSecret(value);
      if (encrypted) record[encKey] = encrypted;
      else record[plainKey] = value;
      return;
    }
    if (!touchedSecrets.has(key) && decryptFailed.has(key)) {
      if (previous[encKey]) record[encKey] = previous[encKey];
      else if (previous[plainKey]) record[plainKey] = previous[plainKey];
      nextDecryptFailed.add(key);
    }
  };
  persistSecret('token', 'tokenEnc', 'token');
  persistSecret('deeplKey', 'deeplKeyEnc', 'deeplKey');
  record.mastodonInstanceUrl = settings.mastodonInstanceUrl || '';
  record.mastodonAccountId = settings.mastodonAccountId || '';
  record.mastodonAcct = settings.mastodonAcct || '';
  record.mastodonDisplayName = settings.mastodonDisplayName || '';
  record.mastodonAccountUrl = settings.mastodonAccountUrl || '';
  persistSecret('mastodonToken', 'mastodonTokenEnc', 'mastodonToken');
  const target = settingsFile();
  const temp = `${target}.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`;
  const fd = fs.openSync(temp, 'w', 0o600);
  try {
    fs.writeFileSync(fd, JSON.stringify(record, null, 2));
    try {
      fs.fsyncSync(fd);
    } catch {}
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(temp, target);
  try {
    fs.chmodSync(target, 0o600);
  } catch {}
  cache = {
    instanceUrl: record.instanceUrl,
    publicationName: record.publicationName,
    collectionAlias: record.collectionAlias,
    username: record.username,
    token: settings.token || '',
    deeplKey: settings.deeplKey || '',
    mastodonInstanceUrl: record.mastodonInstanceUrl,
    mastodonToken: settings.mastodonToken || '',
    mastodonAccountId: record.mastodonAccountId,
    mastodonAcct: record.mastodonAcct,
    mastodonDisplayName: record.mastodonDisplayName,
    mastodonAccountUrl: record.mastodonAccountUrl,
    _decryptFailed: nextDecryptFailed
  };
  return cache;
}

function patchSettings(changes) {
  const touchedSecrets = ['token', 'deeplKey', 'mastodonToken'].filter((key) =>
    Object.prototype.hasOwnProperty.call(changes, key)
  );
  return persist({ ...load(), ...changes }, { touchedSecrets });
}

function isConnected(settings) {
  return Boolean(settings.instanceUrl && settings.token && settings.username);
}

function publicSettings() {
  const settings = load();
  const record = readRecord();
  return {
    connected: isConnected(settings),
    instanceUrl: settings.instanceUrl,
    publicationName: settings.publicationName,
    collectionAlias: settings.collectionAlias,
    username: settings.username,
    hasToken: Boolean(settings.token),
    encrypted: Boolean(settings.token) ? Boolean(record.tokenEnc) : false,
    storageBackend: getStorageBackend(),
    deeplConnected: Boolean(settings.deeplKey),
    deeplPlan: settings.deeplKey ? deepl.currentPlan(settings.deeplKey) : null,
    deeplEncrypted: Boolean(settings.deeplKey) ? Boolean(record.deeplKeyEnc) : false,
    mastodonConnected: Boolean(settings.mastodonInstanceUrl && settings.mastodonToken),
    mastodonInstanceUrl: settings.mastodonInstanceUrl,
    mastodonAcct: settings.mastodonAcct,
    mastodonDisplayName: settings.mastodonDisplayName,
    mastodonAccountUrl: settings.mastodonAccountUrl,
    mastodonTokenEncrypted: Boolean(settings.mastodonToken)
      ? Boolean(record.mastodonTokenEnc)
      : false,
    decryptionFailed:
      settings._decryptFailed instanceof Set && settings._decryptFailed.size > 0
  };
}

async function connect({ instanceUrl, token, collectionAlias }) {
  const verified = await api.verifyConnection({ instanceUrl, token, collectionAlias });
  patchSettings({
    instanceUrl: verified.instanceUrl,
    publicationName: verified.publicationName,
    collectionAlias: verified.collectionAlias,
    username: verified.username,
    token: verified.token
  });
  return publicSettings();
}

function disconnect() {
  patchSettings({
    instanceUrl: '',
    publicationName: '',
    collectionAlias: '',
    username: '',
    token: ''
  });
  return publicSettings();
}

async function connectDeepL({ apiKey }) {
  const normalized = deepl.normalizeApiKey(apiKey);
  const usage = await deepl.getUsage(normalized);
  patchSettings({ deeplKey: normalized });
  return { settings: publicSettings(), usage };
}

function disconnectDeepL() {
  patchSettings({ deeplKey: '' });
  return { settings: publicSettings(), usage: null };
}

function getDeepLKey() {
  const settings = load();
  if (!settings.deeplKey) {
    throw new deepl.DeepLError('Conecta una clave de API de DeepL en Ajustes para poder traducir.', {
      code: 'NOT_CONNECTED'
    });
  }
  return settings.deeplKey;
}

async function getDeepLUsage(signal = null) {
  const key = getDeepLKey();
  const usage = await deepl.getUsage(key, { signal });
  return { usage, plan: deepl.currentPlan(key) };
}

async function getDeepLLanguages() {
  return deepl.getLanguages(getDeepLKey());
}

async function connectMastodon({ instanceUrl, token }) {
  const verified = await mastodon.verifyConnection({ instanceUrl, token });
  patchSettings({
    mastodonInstanceUrl: verified.instanceUrl,
    mastodonToken: verified.token,
    mastodonAccountId: verified.accountId,
    mastodonAcct: verified.acct,
    mastodonDisplayName: verified.displayName,
    mastodonAccountUrl: verified.accountUrl
  });
  return {
    settings: publicSettings(),
    account: {
      acct: verified.acct,
      displayName: verified.displayName,
      accountUrl: verified.accountUrl,
      instanceUrl: verified.instanceUrl
    }
  };
}

function disconnectMastodon() {
  patchSettings({
    mastodonInstanceUrl: '',
    mastodonToken: '',
    mastodonAccountId: '',
    mastodonAcct: '',
    mastodonDisplayName: '',
    mastodonAccountUrl: ''
  });
  return { settings: publicSettings() };
}

function requireMastodonSettings() {
  const settings = load();
  if (!settings.mastodonInstanceUrl || !settings.mastodonToken) {
    throw new mastodon.MastodonError(
      'Conecta tu cuenta de Mastodon en Ajustes antes de continuar.',
      { code: 'NOT_CONNECTED' }
    );
  }
  return {
    instanceUrl: settings.mastodonInstanceUrl,
    token: settings.mastodonToken
  };
}

function requireApiSettings() {
  const settings = load();
  if (!isConnected(settings)) {
    throw new api.WriteFreelyError(
      'Conecta tu instancia de WriteFreely en Ajustes antes de continuar.',
      { code: 'NOT_CONNECTED' }
    );
  }
  return settings;
}

module.exports = {
  load,
  publicSettings,
  connect,
  disconnect,
  connectDeepL,
  disconnectDeepL,
  getDeepLKey,
  getDeepLUsage,
  getDeepLLanguages,
  connectMastodon,
  disconnectMastodon,
  requireMastodonSettings,
  requireApiSettings,
  localStorageInfo: storageInfo,
  settingsFile
};

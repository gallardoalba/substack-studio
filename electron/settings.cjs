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

function decryptSecret(record, encKey, plainKey) {
  if (record[encKey]) {
    try {
      return safeStorage.decryptString(Buffer.from(record[encKey], 'base64'));
    } catch {
      return '';
    }
  }
  return String(record[plainKey] || '');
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
  cache = {
    publicationUrl: String(record.publicationUrl || ''),
    publicationName: String(record.publicationName || ''),
    publicationId: record.publicationId ? Number(record.publicationId) : null,
    userId: record.userId ? Number(record.userId) : null,
    cookie: decryptSecret(record, 'cookieEnc', 'cookie'),
    deeplKey: decryptSecret(record, 'deeplKeyEnc', 'deeplKey'),
    mastodonInstanceUrl: String(record.mastodonInstanceUrl || ''),
    mastodonToken: decryptSecret(record, 'mastodonTokenEnc', 'mastodonToken'),
    mastodonAccountId: String(record.mastodonAccountId || ''),
    mastodonAcct: String(record.mastodonAcct || ''),
    mastodonDisplayName: String(record.mastodonDisplayName || ''),
    mastodonAccountUrl: String(record.mastodonAccountUrl || '')
  };
  return cache;
}

function persist(settings) {
  const dir = app.getPath('userData');
  fs.mkdirSync(dir, { recursive: true });
  const record = {
    publicationUrl: settings.publicationUrl || '',
    publicationName: settings.publicationName || '',
    publicationId: settings.publicationId || null,
    userId: settings.userId || null
  };
  if (settings.cookie) {
    const encrypted = encryptSecret(settings.cookie);
    if (encrypted) record.cookieEnc = encrypted;
    else record.cookie = settings.cookie;
  }
  if (settings.deeplKey) {
    const encrypted = encryptSecret(settings.deeplKey);
    if (encrypted) record.deeplKeyEnc = encrypted;
    else record.deeplKey = settings.deeplKey;
  }
  record.mastodonInstanceUrl = settings.mastodonInstanceUrl || '';
  record.mastodonAccountId = settings.mastodonAccountId || '';
  record.mastodonAcct = settings.mastodonAcct || '';
  record.mastodonDisplayName = settings.mastodonDisplayName || '';
  record.mastodonAccountUrl = settings.mastodonAccountUrl || '';
  if (settings.mastodonToken) {
    const encrypted = encryptSecret(settings.mastodonToken);
    if (encrypted) record.mastodonTokenEnc = encrypted;
    else record.mastodonToken = settings.mastodonToken;
  }
  const target = settingsFile();
  const temp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(record, null, 2), { mode: 0o600 });
  fs.renameSync(temp, target);
  try {
    fs.chmodSync(target, 0o600);
  } catch {
    // Best effort on filesystems without chmod.
  }
  cache = {
    publicationUrl: record.publicationUrl,
    publicationName: record.publicationName,
    publicationId: record.publicationId,
    userId: record.userId,
    cookie: settings.cookie || '',
    deeplKey: settings.deeplKey || '',
    mastodonInstanceUrl: record.mastodonInstanceUrl,
    mastodonToken: settings.mastodonToken || '',
    mastodonAccountId: record.mastodonAccountId,
    mastodonAcct: record.mastodonAcct,
    mastodonDisplayName: record.mastodonDisplayName,
    mastodonAccountUrl: record.mastodonAccountUrl
  };
  return cache;
}

function patchSettings(changes) {
  return persist({ ...load(), ...changes });
}

function isConnected(settings) {
  return Boolean(settings.publicationUrl && settings.cookie && settings.publicationId && settings.userId);
}

function publicSettings() {
  const settings = load();
  const record = readRecord();
  return {
    connected: isConnected(settings),
    publicationUrl: settings.publicationUrl,
    publicationName: settings.publicationName,
    publicationId: settings.publicationId,
    userId: settings.userId,
    hasCookie: Boolean(settings.cookie),
    encrypted: Boolean(settings.cookie) ? Boolean(record.cookieEnc) : false,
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
      : false
  };
}

async function connect({ publicationUrl, cookie }) {
  const verified = await api.verifyConnection({ publicationUrl, cookie });
  let name = verified.publicationName;
  if (!name) {
    try {
      name = new URL(verified.publicationUrl).hostname.replace(/\.substack\.com$/i, '');
    } catch {
      name = verified.publicationUrl;
    }
  }
  patchSettings({
    publicationUrl: verified.publicationUrl,
    publicationName: name,
    publicationId: verified.publicationId,
    userId: verified.userId,
    cookie: verified.cookie
  });
  return publicSettings();
}

function disconnect() {
  patchSettings({
    publicationUrl: '',
    publicationName: '',
    publicationId: null,
    userId: null,
    cookie: ''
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
    throw new api.SubstackError(
      'Conecta tu publicación de Substack en Ajustes antes de continuar.',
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

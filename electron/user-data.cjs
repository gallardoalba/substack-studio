const fs = require('node:fs');
const path = require('node:path');

function copyMissing(source, target) {
  fs.mkdirSync(target, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const sourcePath = path.join(source, entry.name);
    const targetPath = path.join(target, entry.name);
    if (fs.existsSync(targetPath)) continue;
    if (entry.isDirectory()) {
      copyMissing(sourcePath, targetPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(sourcePath, targetPath);
    }
  }
}

function scrubLegacySettings(userDataDir) {
  const target = path.join(userDataDir, 'settings.json');
  if (!fs.existsSync(target)) return null;
  let record;
  try {
    record = JSON.parse(fs.readFileSync(target, 'utf8'));
  } catch (error) {
    return error;
  }
  if (!record || typeof record !== 'object') return null;

  const legacyKeys = [
    'publicationUrl',
    'publicationName',
    'publicationId',
    'userId',
    'cookie',
    'cookieEnc'
  ];
  let changed = false;
  for (const key of legacyKeys) {
    if (Object.prototype.hasOwnProperty.call(record, key)) {
      delete record[key];
      changed = true;
    }
  }
  if (!changed) return null;

  const temp = `${target}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify(record, null, 2), { mode: 0o600 });
    fs.renameSync(temp, target);
    fs.chmodSync(target, 0o600);
  } catch (error) {
    try {
      fs.unlinkSync(temp);
    } catch {}
    return error;
  }
  return null;
}

function migrateLegacyUserData(app, env = process.env) {
  app.setName('WriteFreely Studio');
  const override = env.WRITEFREELY_STUDIO_USER_DATA;
  if (override) {
    app.setPath('userData', override);
    const error = scrubLegacySettings(override);
    return { migrated: false, override: true, error };
  }

  const current = app.getPath('userData');
  const legacy = path.join(app.getPath('appData'), 'Substack Studio');
  if (legacy === current || !fs.existsSync(legacy)) {
    const error = scrubLegacySettings(current);
    return { migrated: false, override: false, error };
  }

  try {
    if (!fs.existsSync(current)) {
      fs.renameSync(legacy, current);
      const error = scrubLegacySettings(current);
      return { migrated: true, override: false, error };
    }
    copyMissing(legacy, current);
    const error = scrubLegacySettings(current);
    return { migrated: true, override: false, error };
  } catch (error) {
    return { migrated: false, override: false, error };
  }
}

module.exports = { migrateLegacyUserData };

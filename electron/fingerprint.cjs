function sourceFor(article) {
  return JSON.stringify([
    String(article && article.title != null ? article.title : ''),
    String(article && article.subtitle != null ? article.subtitle : ''),
    String(article && article.markdown != null ? article.markdown : ''),
    String(article && article.slug != null ? article.slug : '')
  ]);
}

function sourceWithCoverFor(article) {
  return JSON.stringify([
    String(article && article.title != null ? article.title : ''),
    String(article && article.subtitle != null ? article.subtitle : ''),
    String(article && article.markdown != null ? article.markdown : ''),
    String(article && article.coverPath != null ? article.coverPath : ''),
    String(article && article.slug != null ? article.slug : '')
  ]);
}

function legacyFingerprintSource(source) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function fingerprintSource(source) {
  const seeds = [0x811c9dc5, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35];
  const primes = [0x01000193, 0x85ebca6b, 0xc2b2ae35, 0x27d4eb2f];
  const lanes = seeds.slice();
  for (let index = 0; index < source.length; index += 1) {
    const code = source.charCodeAt(index);
    for (let lane = 0; lane < lanes.length; lane += 1) {
      lanes[lane] ^= code + (index & 0xff);
      lanes[lane] = Math.imul(lanes[lane], primes[lane]);
      lanes[lane] = (lanes[lane] << 13) | (lanes[lane] >>> 19);
    }
  }
  return lanes.map((value) => (value >>> 0).toString(16).padStart(8, '0')).join('');
}

function fingerprintArticle(article) {
  return fingerprintSource(sourceFor(article));
}

function legacyFingerprintArticle(article) {
  return legacyFingerprintSource(sourceFor(article));
}

function matchesStoredFingerprint(article, stored) {
  if (!stored) return false;
  const source = sourceFor(article);
  const sourceWithCover = sourceWithCoverFor(article);
  return (
    stored === fingerprintSource(source) ||
    stored === legacyFingerprintSource(source) ||
    stored === fingerprintSource(sourceWithCover) ||
    stored === legacyFingerprintSource(sourceWithCover)
  );
}

module.exports = { fingerprintArticle, legacyFingerprintArticle, matchesStoredFingerprint };

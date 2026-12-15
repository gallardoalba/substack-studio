function fingerprintArticle(article) {
  const source = JSON.stringify([
    String(article && article.title != null ? article.title : ''),
    String(article && article.subtitle != null ? article.subtitle : ''),
    String(article && article.markdown != null ? article.markdown : ''),
    String(article && article.coverPath != null ? article.coverPath : ''),
    String(article && article.slug != null ? article.slug : '')
  ]);
  let hash = 0x811c9dc5;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

module.exports = { fingerprintArticle };

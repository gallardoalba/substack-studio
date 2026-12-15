export function fingerprintArticle(article) {
  const source = JSON.stringify([
    String(article?.title ?? ''),
    String(article?.subtitle ?? ''),
    String(article?.markdown ?? ''),
    String(article?.coverPath ?? ''),
    String(article?.slug ?? '')
  ])
  let hash = 0x811c9dc5
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(36)
}

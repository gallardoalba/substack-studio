async function unwrap(promise) {
  const response = await promise
  if (response && response.ok === false) {
    const info = response.error || {}
    const error = new Error(info.message || 'Error desconocido')
    error.code = info.code || 'ERROR'
    error.status = info.status || null
    if (info.partial) error.partial = info.partial
    throw error
  }
  return response ? response.data : undefined
}

function bridge() {
  if (!window.electronBridge) {
    throw new Error('El puente con Electron no está disponible.')
  }
  return window.electronBridge
}

export const api = {
  getSettings: () => unwrap(bridge().getSettings()),
  connect: (payload) => unwrap(bridge().connect(payload)),
  disconnect: () => unwrap(bridge().disconnect()),
  loginSubstack: (publicationUrl) => unwrap(bridge().loginSubstack(publicationUrl)),
  cancelSubstackLogin: () => unwrap(bridge().cancelSubstackLogin()),
  checkSubstackLogin: () => unwrap(bridge().checkSubstackLogin()),
  openSubstackLoginUrl: (url) => unwrap(bridge().openSubstackLoginUrl(url)),
  onSubstackLogin: (callback) => bridge().onSubstackLogin(callback),
  connectDeepL: (payload) => unwrap(bridge().connectDeepL(payload)),
  disconnectDeepL: () => unwrap(bridge().disconnectDeepL()),
  connectMastodon: (payload) => unwrap(bridge().connectMastodon(payload)),
  disconnectMastodon: () => unwrap(bridge().disconnectMastodon()),
  mastodonConfig: () => unwrap(bridge().mastodonConfig()),
  mastodonPublish: (payload) => unwrap(bridge().mastodonPublish(payload)),
  deeplUsage: () => unwrap(bridge().deeplUsage()),
  deeplLanguages: () => unwrap(bridge().deeplLanguages()),
  translateArticle: (payload) => unwrap(bridge().translateArticle(payload)),
  cancelTranslation: (jobId) => unwrap(bridge().cancelTranslation(jobId)),
  appInfo: () => unwrap(bridge().appInfo()),
  listArticles: () => unwrap(bridge().listArticles()),
  saveArticle: (article) => unwrap(bridge().saveArticle(article)),
  saveArticleSync: (article) => {
    const response = bridge().saveArticleSync(article)
    return response && response.ok === false ? null : response ? response.data : null
  },
  deleteArticle: (id) => unwrap(bridge().deleteArticle(id)),
  backupArticle: (article) => unwrap(bridge().backupArticle(article)),
  latestBackup: (articleId) => unwrap(bridge().latestBackup(articleId)),
  pickImages: (options) => unwrap(bridge().pickImages(options || {})),
  importImageBuffer: (payload) => unwrap(bridge().importImageBuffer(payload)),
  pruneImages: () => unwrap(bridge().pruneImages()),
  pushArticle: (payload) => unwrap(bridge().pushArticle(payload)),
  refreshArticle: (payload) => unwrap(bridge().refreshArticle(payload)),
  openExternal: (url) => unwrap(bridge().openExternal(url))
}

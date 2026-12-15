const { contextBridge, ipcRenderer } = require('electron');

const call = (channel, ...args) => ipcRenderer.invoke(channel, ...args);
let substackLoginListener = null;

ipcRenderer.on('substack:login-result', (_event, payload) => {
  if (typeof substackLoginListener === 'function') substackLoginListener(payload);
});

contextBridge.exposeInMainWorld('electronBridge', {
  loginSubstack: (publicationUrl) => call('settings:loginSubstack', { publicationUrl }),
  cancelSubstackLogin: () => call('settings:cancelSubstackLogin'),
  checkSubstackLogin: () => call('settings:checkSubstackLogin'),
  openSubstackLoginUrl: (url) => call('settings:openSubstackLoginUrl', { url }),
  onSubstackLogin: (callback) => {
    substackLoginListener = typeof callback === 'function' ? callback : null;
  },
  getSettings: () => call('settings:get'),
  connect: (payload) => call('settings:connect', payload),
  disconnect: () => call('settings:disconnect'),
  connectDeepL: (payload) => call('settings:connectDeepL', payload),
  disconnectDeepL: () => call('settings:disconnectDeepL'),
  connectMastodon: (payload) => call('settings:connectMastodon', payload),
  disconnectMastodon: () => call('settings:disconnectMastodon'),
  mastodonConfig: () => call('mastodon:config'),
  mastodonPublish: (payload) => call('mastodon:publish', payload),
  deeplUsage: () => call('deepl:usage'),
  deeplLanguages: () => call('deepl:languages'),
  translateArticle: (payload) => call('deepl:translate', payload),
  cancelTranslation: (jobId) => call('deepl:cancel', { jobId }),
  appInfo: () => call('app:info'),
  listArticles: () => call('articles:list'),
  saveArticle: (article) => call('articles:save', article),
  saveArticleSync: (article) => ipcRenderer.sendSync('articles:save-sync', article),
  deleteArticle: (id) => call('articles:delete', id),
  backupArticle: (article) => call('articles:backup', article),
  latestBackup: (articleId) => call('articles:latestBackup', articleId),
  pickImages: (options) => call('media:pickImages', options || {}),
  importImageBuffer: (payload) => call('media:importBuffer', payload),
  pruneImages: () => call('media:prune'),
  pushArticle: (payload) => call('substack:push', payload),
  refreshArticle: (payload) => call('substack:refresh', payload),
  openExternal: (url) => call('shell:openExternal', url),
  platform: process.platform
});

# WriteFreely Studio

A desktop writing app for WriteFreely on Linux. Write in Markdown and publish to your blog without opening a browser.

![WriteFreely Studio screenshot](docs/screenshot-light.png)

> Unofficial, independent project. Not affiliated with or endorsed by WriteFreely, DeepL, or Mastodon.

## Features

- Markdown editor with live preview and formatting toolbar.
- Publish and update posts through the official WriteFreely API.
- DeepL translation that preserves formatting, links, code, and images.
- Mastodon sharing with visibility, content warnings and links.
- Local autosave, atomic writes, per-article backups, light/dark themes, and keyboard shortcuts.
- Sync safeguards: detects remote edits before overwriting, warns when a post belongs to another instance, and keeps backups separately for each article.

## Installation

Download the AppImage or `.deb` package from the [Releases](https://github.com/gallardoalba/writefreely-studio/releases) page.

**AppImage**

```bash
chmod +x writefreely-studio-0.10.0-x86_64.AppImage
./writefreely-studio-0.10.0-x86_64.AppImage
```

If FUSE 2 is missing, install `libfuse2`/`libfuse2t64`, run it with `--appimage-extract-and-run`, or use the `.deb` package.

**Debian / Ubuntu (APT repository)**

```bash
sudo apt-get purge substack-studio
sudo rm -f /etc/apt/sources.list.d/substack-studio.list /etc/apt/keyrings/substack-studio.gpg
sudo mkdir -p /etc/apt/keyrings
curl -fsSL https://gallardoalba.github.io/writefreely-studio/pubkey.asc | sudo gpg --dearmor -o /etc/apt/keyrings/writefreely-studio.gpg
echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/writefreely-studio.gpg] https://gallardoalba.github.io/writefreely-studio stable main" | sudo tee /etc/apt/sources.list.d/writefreely-studio.list
sudo apt-get update
sudo apt-get install writefreely-studio
```

**Debian / Ubuntu (local package)**

```bash
sudo apt install ./writefreely-studio-0.10.0-amd64.deb
writefreely-studio
```

**Verify the download**

```bash
sha256sum -c SHA256SUMS
```

## Connect to WriteFreely

1. Open **Settings → WriteFreely**.
2. Enter your WriteFreely instance URL and access token.
3. Optionally enter a collection/blog alias. Leave it empty to use the first blog available.

The token is returned by WriteFreely's API login endpoint as `access_token`; it is not a password and it is not shown in the account settings page. The token is stored locally and sent only to your configured instance.

## Quick start

1. Click **New article** — it is saved locally right away.
2. Write in Markdown. Changes autosave locally.
3. Click **Publish** or **Update published** to sync with WriteFreely.
4. Use **Translate** for DeepL and **Mastodon** to share a post.
5. Open **Publishing options** to check the slug, status, sync info, backup restore, and post links.

Useful shortcuts: `Ctrl+Shift+N` new article, `Ctrl+Shift+L` theme, `Ctrl+Shift+P` publish, `Ctrl+S` save, and `Ctrl+B` / `Ctrl+I` / `Ctrl+K` for bold, italic, and link in the editor.

## Your data

Everything is stored locally in `~/.config/WriteFreely Studio/`. Existing `~/.config/Substack Studio/` data is migrated automatically on first launch.

- `articles/` — your Markdown articles and metadata.
- `assets/` — legacy local images and covers from older versions.
- `settings.json` — publication settings and API credentials.
- `backups/` — automatic backups before translations replace an article.

The local article is the source of truth. Nothing is sent to WriteFreely until you publish or update it. Credentials stay in the main process and are never exposed to the interface.

Security and privacy:

- Instance and Mastodon URLs must use HTTPS; plain HTTP is only accepted for `localhost`/`127.0.0.1` during development and tests.
- Legacy local images and covers are restricted to files inside `assets/` and served through a restricted `writefreely-local://` protocol. New WriteFreely posts use public image URLs.
- Secrets are encrypted with the operating system keychain when available (file permissions `0600` otherwise). If a stored secret cannot be decrypted, it is preserved until you explicitly replace or remove it.
- Backups retain the latest 30 copies per article. Slug warnings, remote conflict dialogs, and toast notifications surface destructive or ambiguous operations before they happen.

## Good to know

- WriteFreely API support depends on the instance version and enabled API access.
- If an entry changed in WriteFreely since the last sync, publishing stops with a conflict dialog. Review it or explicitly overwrite it from the app.
- If you connect another WriteFreely instance, posts linked to the previous instance are not overwritten; publishing creates a new post.
- WriteFreely's API cannot upload local images or accept covers. Use public image URLs.
- Autosave is local only. Use **Publish** or **Update published** to sync.
- DeepL translations are automatic; review them before publishing. Glossaries are not supported.
- Mastodon supports single posts with one image. Threads, replies, polls, editing, and scheduling are not included.

## Development

Requirements: Node.js 22+ and a Linux graphical environment.

```bash
npm install
npm run dev         # Vite + Electron in development mode
npm test            # Unit tests
npm run test:e2e    # End-to-end tests (simulated services)
npm run build       # Build the renderer into dist/
npm run dist        # Build AppImage and .deb into release/
```

On a machine without a display, run the e2e tests with `xvfb-run -a npm run test:e2e`.

CI runs unit tests, a production-dependency audit, the renderer build, and the end-to-end suite (`.github/workflows/ci.yml`). Markdown conversion supports images inside headings, lists, and block quotes; sanitized external links and images include `noopener`/`no-referrer` protections.

## License

MIT. See [LICENSE](LICENSE).

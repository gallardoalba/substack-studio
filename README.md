# Substack Studio

A desktop writing app for Substack on Linux. Write in Markdown, save drafts, and publish to your newsletter without opening a browser.

![Substack Studio screenshot](docs/screenshot-light.png)

> Unofficial, independent project. Not affiliated with or endorsed by Substack, DeepL, or Mastodon.

## Features

- Markdown editor with live preview and formatting toolbar.
- Images and covers from your computer, clipboard, or drag and drop.
- Save drafts, publish posts, update live articles, or send by email.
- DeepL translation that preserves formatting, links, code, and images.
- Mastodon sharing with visibility, content warnings, links, and covers.
- Local autosave, atomic writes, per-article backups, light/dark themes, and keyboard shortcuts.
- Sync safeguards: detects remote edits before overwriting, warns when a draft belongs to another publication, and keeps backups separately for each article.

## Installation

Download the AppImage or `.deb` package from the [Releases](https://github.com/gallardoalba/substack-studio/releases) page.

**AppImage**

```bash
chmod +x substack-studio-0.9.6-x86_64.AppImage
./substack-studio-0.9.6-x86_64.AppImage
```

If FUSE 2 is missing, install `libfuse2`/`libfuse2t64`, run it with `--appimage-extract-and-run`, or use the `.deb` package.

**Debian / Ubuntu (APT repository)**

```bash
sudo mkdir -p /etc/apt/keyrings
curl -fsSL https://gallardoalba.github.io/substack-studio/pubkey.asc | sudo gpg --dearmor -o /etc/apt/keyrings/substack-studio.gpg
echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/substack-studio.gpg] https://gallardoalba.github.io/substack-studio stable main" | sudo tee /etc/apt/sources.list.d/substack-studio.list
sudo apt-get update
sudo apt-get install substack-studio
```

**Debian / Ubuntu (local package)**

```bash
sudo apt install ./substack-studio-0.9.6-amd64.deb
substack-studio
```

**Verify the download**

```bash
sha256sum -c SHA256SUMS
```

## Connect to Substack

1. Open **Settings → Substack** and click **Sign in to Substack**.
2. Log in in the window that opens. The app captures and verifies the session cookie automatically.
3. If you receive a login link by email, paste it into that window or open it in Firefox; the app can also import the cookie from Firefox.

Manual alternative: open your publication in a browser, press `F12` → **Application** (Chrome/Brave/Edge) or **Storage** (Firefox) → **Cookies**, copy `connect.sid`, and paste it in the app together with your publication URL.

The session cookie expires every 2–4 weeks. Repeat the connection steps when needed.

## Quick start

1. Click **New article** — it is saved locally right away.
2. Write in Markdown. Changes autosave locally.
3. Click **Save draft**, **Publish**, or **Update published** to sync with Substack.
4. Use **Translate** for DeepL and **Mastodon** to share a post.
5. Open **Publishing options** to check the slug, status, sync info, backup restore, and post links.

Useful shortcuts: `Ctrl+Shift+N` new article, `Ctrl+Shift+L` theme, `Ctrl+Shift+P` publish, `Ctrl+S` save, and `Ctrl+B` / `Ctrl+I` / `Ctrl+K` for bold, italic, and link in the editor.

Put `<!-- paywall -->` on its own line to create a Substack paywall (one per article).

## Your data

Everything is stored locally in `~/.config/Substack Studio/`:

- `articles/` — your Markdown articles and metadata.
- `assets/` — imported images and covers.
- `settings.json` — publication settings and API credentials.
- `backups/` — automatic backups before translations replace an article.

The local article is the source of truth. Nothing is sent to Substack until you save, publish, or update it. Credentials stay in the main process and are never exposed to the interface.

Security and privacy:

- Publication and Mastodon URLs must use HTTPS; plain HTTP is only accepted for `localhost`/`127.0.0.1` during development and tests.
- The Substack login window uses an in-memory, isolated session that is cleared when it closes. Renderer sandboxing and session permissions are locked down.
- Local images, covers, and Markdown uploads are restricted to files inside `assets/` and served through a restricted `substack-local://` protocol.
- Secrets are encrypted with the operating system keychain when available (file permissions `0600` otherwise). If a stored secret cannot be decrypted, it is preserved until you explicitly replace or remove it.
- Backups retain the latest 30 copies per article. Slug warnings, remote conflict dialogs, and toast notifications surface destructive or ambiguous operations before they happen.

## Good to know

- Substack has no public publishing API; if its internal endpoints change, some operations may stop working until the app is updated.
- If an entry changed in Substack since the last sync, saving stops with a conflict dialog. Review it in Substack or explicitly overwrite it from the app.
- If you connect another Substack publication, drafts linked to the previous publication are not overwritten; saving creates a new draft in the current publication.
- Tables are published as code blocks, and raw HTML is skipped with a warning.
- Updating a published post rebuilds its body from Markdown, replacing native blocks added in the web editor.
- Autosave is local only. Use **Save draft**, **Publish**, or **Update published** to sync.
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

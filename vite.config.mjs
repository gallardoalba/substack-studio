import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

function cspPlugin() {
  return {
    name: 'writefreely-studio-csp',
    transformIndexHtml(html, context) {
      const dev = Boolean(context.server)
      const directives = [
        "default-src 'self'",
        dev ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'" : "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        dev
          ? "img-src 'self' data: blob: https: http://127.0.0.1:* writefreely-local:"
          : "img-src 'self' data: blob: https: writefreely-local:",
        dev
          ? "connect-src 'self' ws://127.0.0.1:* http://127.0.0.1:*"
          : "connect-src 'self'",
        "font-src 'self' data:",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'none'"
      ]
      return html.replace('__CSP__', directives.join('; '))
    }
  }
}

export default defineConfig({
  base: './',
  plugins: [react(), cspPlugin()],
  server: {
    port: 5173,
    strictPort: true,
    host: '127.0.0.1'
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'chrome130'
  }
})

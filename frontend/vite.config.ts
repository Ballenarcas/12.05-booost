import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/**
 * main.tsx imports the app on demand, so index.html has to announce its files for them to download at once.
 * The stylesheet goes after the start screen, which then paints without waiting for it.
 */
function preloadApp(): Plugin {
  return {
    name: 'preload-app',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, { bundle = {} }) {
        const app = Object.values(bundle).find((file) => file.type === 'chunk' && file.facadeModuleId?.endsWith('/src/render.tsx'))
        if (app?.type !== 'chunk') throw new Error('preload-app: src/render.tsx has no chunk of its own')
        const stylesheet = html.match(/ *<link rel="stylesheet"[^>]*>\n/)?.[0] ?? ''
        const tags = [app.fileName, ...app.imports]
          .filter((file) => !html.includes(`/${file}"`))
          .map((file) => ({ tag: 'link', attrs: { rel: 'modulepreload', crossorigin: true, href: `/${file}` }, injectTo: 'head' as const }))
        return { html: html.replace(stylesheet, '').replace('    <div id="root">', `${stylesheet}    <div id="root">`), tags }
      },
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), preloadApp()],
  server: {
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
    },
  },
})

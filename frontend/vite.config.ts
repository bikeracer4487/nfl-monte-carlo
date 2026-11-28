import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'

// https://vite.dev/config/
// Static site served at www.dougmason.tech/playoffs/ by a Cloudflare Worker (see wrangler.jsonc).
// `base` must match assets.base_path there.
export default defineConfig({
  base: '/playoffs/',
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  worker: {
    format: 'es',
  },
})

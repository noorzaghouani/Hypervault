import fs from 'node:fs'
import { Agent } from 'node:https'
import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

// HTTPS only, like the API: same address, same certificate, and the proxy trusts that certificate alone
const devServer = () => {
  const { APP_HOST = 'localhost', PORT = 443 } = loadEnv('', fileURLToPath(new URL('..', import.meta.url)), ['APP_HOST', 'PORT'])
  const key  = fs.readFileSync(new URL('../certs/key.pem', import.meta.url))
  const cert = fs.readFileSync(new URL('../certs/cert.pem', import.meta.url))
  return {
    host: APP_HOST,
    port: 5173,
    https: { key, cert },
    proxy: {
      '/api': {
        target: `https://${APP_HOST}:${PORT}`,
        changeOrigin: true,
        agent: new Agent({ ca: cert })
      }
    }
  }
}

export default defineConfig(({ command }) => ({
  plugins: [react()],
  build: { assetsInlineLimit: 0 },   // no data: URL, refused by the Content-Security-Policy
  server: command === 'serve' ? devServer() : undefined   // "vite build" needs no certificate
}))

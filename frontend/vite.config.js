import fs from 'node:fs'
import { Agent } from 'node:https'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// HTTPS only, like the API: same certificate, and the proxy trusts that certificate alone
const devServer = () => {
  const key  = fs.readFileSync(new URL('../certs/key.pem', import.meta.url))
  const cert = fs.readFileSync(new URL('../certs/cert.pem', import.meta.url))
  return {
    port: 5173,
    https: { key, cert },
    proxy: {
      '/api': {
        target: 'https://localhost:3000',
        changeOrigin: true,
        agent: new Agent({ ca: cert })
      }
    }
  }
}

export default defineConfig(({ command }) => ({
  plugins: [react()],
  server: command === 'serve' ? devServer() : undefined   // "vite build" needs no certificate
}))

import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/**
 * En la compu (npm run dev) atiende /api/arca igual que Vercel, pero en modo simulado:
 * no se conecta con ARCA y la clave de facturación es "prueba".
 */
function arcaDev(): Plugin {
  return {
    name: 'arca-dev',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/arca', async (req, res) => {
        let raw = ''
        for await (const chunk of req) raw += chunk
        let body = {}
        try {
          body = JSON.parse(raw || '{}')
        } catch {
          /* cuerpo inválido */
        }
        const { manejar } = await server.ssrLoadModule('/api/arca.js')
        const env = { ...process.env, ARCA_SIMULAR: process.env.ARCA_SIMULAR ?? 'true', ARCA_CLAVE_APP: process.env.ARCA_CLAVE_APP ?? 'prueba' }
        const [status, data] = req.method === 'POST' ? await manejar(body, env) : [405, { ok: false, error: 'Usar POST.' }]
        res.statusCode = status
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify(data))
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), arcaDev()],
})

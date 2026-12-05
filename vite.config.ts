import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react-swc'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  optimizeDeps: {
    exclude: ['@babylonjs/core/XR/features/WebXRHandTracking'],
  },
  server: {
    port: 8000,
    host: true,
    allowedHosts: true,
    proxy: {
      // Proxy API calls to the Rust backend during development
      '/api': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
        // Allow large asset uploads (splats, videos, 3D models) to complete
        // without the dev proxy timing out.  proxyTimeout is the time allowed
        // for the forwarded request; timeout is the socket inactivity timeout.
        proxyTimeout: 3_600_000,  // 1 hour
        timeout: 3_600_000,
      },
      // Proxy user-content requests to the Rust backend
      '/content': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
        // Large files (videos, splats) are streamed via Range requests.
        // Without generous timeouts, Node's http-proxy drops the socket
        // mid-stream and the browser sees ERR_CONNECTION_ABORTED.
        proxyTimeout: 3_600_000,  // 1 hour
        timeout: 3_600_000,
      },
    },
  },
  build: {
    rollupOptions: {
      treeshake: false,
    },
    minify: true
  },
  base: './'
})

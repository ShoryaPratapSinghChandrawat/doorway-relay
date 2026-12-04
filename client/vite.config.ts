import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const previewPort = Number(process.env.APP_PREVIEW_PORT ?? 5173);
if (!Number.isInteger(previewPort) || previewPort < 1 || previewPort > 65_535) {
  throw new Error('APP_PREVIEW_PORT must be a valid TCP port.');
}

const devHost = process.env.VITE_HOST?.trim() || '127.0.0.1';
const allowedHosts = process.env.VITE_ALLOWED_HOSTS
  ? process.env.VITE_ALLOWED_HOSTS.split(',').map((host) => host.trim()).filter(Boolean)
  : undefined;

const apiProxyTarget = process.env.API_PROXY_TARGET ?? 'http://127.0.0.1:3001';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [react(), tailwindcss()],
  server: {
    host: devHost,
    port: previewPort,
    strictPort: true,
    ...(allowedHosts && allowedHosts.length > 0 ? { allowedHosts } : {}),
    proxy: {
      '/api': {
        target: apiProxyTarget,
        changeOrigin: false,
      },
    },
  },
  build: {
    outDir: '../dist',
    emptyOutDir: true,
  },
});

import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const projectRoot = fileURLToPath(new URL('.', import.meta.url));
  const { PORT } = loadEnv(mode, projectRoot, 'PORT');
  const apiPort = process.env.PORT || PORT || '3100';
  return {
    root: fileURLToPath(new URL('./frontend/', import.meta.url)),
    plugins: [react()],
    server: {
      host: '127.0.0.1',
      port: 5173,
      proxy: { '^/api/': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: false } },
    },
    build: {
      outDir: fileURLToPath(new URL('./dist/client/', import.meta.url)),
      emptyOutDir: true,
    },
  };
});

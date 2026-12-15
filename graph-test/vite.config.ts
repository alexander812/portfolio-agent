import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: Number(process.env.GRAPH_TEST_PORT || 3111),
    strictPort: true,
    // В разработке Vite отдаёт исходники с HMR, а Fastify выполняет только вызовы графа.
    proxy: {
      '/api/graph-test': {
        target: 'http://127.0.0.1:' + (process.env.GRAPH_TEST_API_PORT || 3112),
        configure(proxy) {
          proxy.on('proxyRes', (apiResponse, _request, browserResponse) => {
            if (apiResponse.headers['content-type'] !== 'text/event-stream') return;

            // Закрываем поток с обеих сторон, чтобы вкладка заметила перезапуск API.
            apiResponse.once('close', () => browserResponse.end());
            browserResponse.once('close', () => apiResponse.destroy());
          });
        },
      },
    },
  },
});

import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import staticFiles from '@fastify/static';
import Fastify from 'fastify';
import { graphTestInput, runGraphTest } from './graph.ts';

const clientFolder = fileURLToPath(new URL('./dist/', import.meta.url));

/** Собирает отдельный Fastify. API доступен и при проверке без сборки интерфейса. */
export function buildGraphTestServer({ serveClient = true } = {}) {
  const app = Fastify({ bodyLimit: 32_768 });
  if (serveClient && existsSync(new URL('./dist/index.html', import.meta.url))) {
    app.register(staticFiles, { root: clientFolder });
    app.get('/graph-test', async (_request, reply) => reply.sendFile('index.html', clientFolder));
  }

  // В режиме разработки вкладка узнаёт о запуске API по идентификатору нового процесса.
  if (!serveClient) {
    const apiVersion = randomUUID();
    app.get('/api/graph-test/ready', { exposeHeadRoute: false }, (_request, reply) => {
      reply.hijack();
      reply.raw.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      reply.raw.write(`data: ${apiVersion}\n\n`);
      // Поток остаётся открытым. При перезапуске API браузер переподключается.
    });
  }

  // Тестовый запуск работает отдельно от чат-сессий и не использует LLM.
  app.post('/api/graph-test', async (request, reply) => {
    const input = graphTestInput.safeParse(request.body);
    if (!input.success) return reply.code(400).send({ error: 'Передайте текст длиной до 4000 символов и, если есть, UUID сессии.' });
    return runGraphTest(input.data.text, input.data.sessionId);
  });
  return app;
}

// Прямой запуск поднимает только тестовый сервер. Тесты импортируют фабрику.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const apiOnly = process.argv.includes('--api-only');
  const host = '127.0.0.1';
  const port = apiOnly ? Number(process.env.GRAPH_TEST_API_PORT || 3112) : Number(process.env.GRAPH_TEST_PORT || 3111);
  const address = await buildGraphTestServer({ serveClient: !apiOnly }).listen({ host, port });
  console.info((apiOnly ? 'API теста графа' : 'Тест графа') + ' доступен по адресу ' + address + (apiOnly ? '/api/graph-test' : '/graph-test'));
}

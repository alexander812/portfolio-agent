import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import Fastify from 'fastify';
import staticFiles from '@fastify/static';
import { actionSchema, AnalysisError, createAgent, createAnalyzer, createSession, updateSession } from './agent.ts';
import type { Analyze, ChatAction, ChatSession } from './agent.ts';
import { analyzeDemo, demoExamples } from './demo.ts';

// ChatView — контракт ответа браузеру. Pick берёт из ChatSession только поля для экрана.
export type ChatView = Pick<ChatSession, 'id' | 'step' | 'messages' | 'analysis'> & {
  examples: readonly string[];
};

/**
 * Проверяет тело запроса по actionSchema. На входе unknown, потому что браузер
 * присылает произвольный JSON. Результат — проверенный ChatAction или null для ответа 400.
 */
function parseFromClient(body: unknown): ChatAction | null {
  const parsed = actionSchema.safeParse(body);
  return parsed.success ? parsed.data : null;
}

/**
 * Собирает ChatView для нового или обновлённого диалога. Браузер использует ID в следующем запросе,
 * step — для выбора формы, messages и analysis — для отрисовки. Введённые данные видны в переписке.
 */
function parseToClient(session: ChatSession, examples: readonly string[]): ChatView {
  const { id, step, messages, analysis } = session;
  return { id, step, messages, analysis, examples };
}

/**
 * Настраивает Fastify, раздачу собранной страницы и два маршрута чата.
 * Принимает анализатор, выбранный для запуска, и возвращает сервер для listen или проверки маршрутов.
 */
export function buildServer({ analyze, examples = [] }: { analyze: Analyze; examples?: readonly string[] }) {
  const app = Fastify({ bodyLimit: 16_384 });
  // Узлы и переходы компилируются один раз. Данные конкретного диалога приходят на каждом invoke.
  const agent = createAgent(analyze);

  // Сессии хранятся в памяти процесса. Set отмечает ID, по которым уже обрабатывается ход.
  const sessions = new Map<string, ChatSession>();
  const updating = new Set<string>();

  // Fastify отдаёт HTML, CSS и JavaScript из папки, которую собрал Vite.
  app.register(staticFiles, { root: fileURLToPath(new URL('./dist/client/', import.meta.url)) });

  // POST /api/chat приходит от startChat без тела. Ответ 201 содержит новый диалог и приветствие.
  app.post('/api/chat', async (request, reply) => {
    const session = createSession();
    sessions.set(session.id, session);
    return reply.code(201).send(parseToClient(session, examples));
  });

  // POST /api/chat/:id принимает один ход. ID указывает на сессию, а тело описывает действие.
  app.post<{ Params: { id: string } }>('/api/chat/:id', async (request, reply) => {
    const action = parseFromClient(request.body);
    if (!action) return reply.code(400).send({ error: 'Заполните все поля текущего шага.' });

    // 404 означает, что сессия по ID отсутствует. 409 защищает от одновременных ходов и действий не на своём шаге.
    const { id } = request.params;
    const session = sessions.get(id);
    if (!session) return reply.code(404).send({ error: 'Сессия завершилась. Обновите страницу.' });
    if (updating.has(id)) return reply.code(409).send({ error: 'Предыдущий ход ещё обрабатывается.' });
    if (session.step !== action.kind) return reply.code(409).send({ error: 'Этот шаг уже пройден. Обновите страницу, чтобы начать новый диалог.' });

    // Резервируем сессию до await. Пока анализатор занят, повторный запрос к этому ID получит 409.
    updating.add(id);
    try {
      const nextSession = await updateSession(session, action, agent);
      // Записываем результат после успешной обработки. Тогда ответ строится из уже сохранённого состояния.
      sessions.set(id, nextSession);
      return parseToClient(nextSession, examples);
    } catch (error) {
      // AnalysisError содержит сообщение для посетителя. Остальные исключения обрабатывает Fastify.
      if (!(error instanceof AnalysisError)) throw error;
      return reply.code(503).send({ error: error.message });
    } finally {
      // Освобождаем сессию при любом результате хода, чтобы следующий запрос мог продолжить диалог.
      updating.delete(id);
    }
  });

  return app;
}

// Запуск порта нужен при прямом вызове server.ts. Импорт даёт доступ к buildServer для проверок.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const demo = process.argv.includes('--demo');
  // В деморежиме используем готовые разборы. Для DeepSeek читаем настройки и резюме один раз при старте.
  const analyze = demo ? analyzeDemo : createAnalyzer({
    apiKey: process.env.DEEPSEEK_API_KEY?.trim(),
    model: process.env.DEEPSEEK_MODEL || 'deepseek-flash',
    resume: await readFile(process.env.LEARNING_RESUME_PATH || new URL('./resume.md', import.meta.url), 'utf8'),
  });
  const app = buildServer({ analyze, examples: demo ? demoExamples : [] });
  // Учебный сервер доступен на этом компьютере. LEARNING_PORT позволяет выбрать другой порт.
  const address = await app.listen({ host: '127.0.0.1', port: Number(process.env.LEARNING_PORT || 3103) });
  console.log(`Учебный чат открыт на ${address}${demo ? ' (готовые разборы)' : ' (DeepSeek)'}`);
}

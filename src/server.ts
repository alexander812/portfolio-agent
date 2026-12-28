import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import staticFiles from '@fastify/static';
import Fastify from 'fastify';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { createAgent, updateSession } from './agent.ts';
import { attachmentName, hasAttachmentSignature, saveAttachment } from './chat/attachments.ts';
import { copy, quickReplies } from './chat/copy.ts';
import { attachmentProblem, MAX_ATTACHMENT_SIZE } from './chat/file-policy.ts';
import { createLLM } from './chat/llm.ts';
import type { CallLLM } from './chat/llm.ts';
import { detectLanguage, resolvePublicContacts } from './chat/local.ts';
import { MAX_MESSAGE_LENGTH } from './chat/types.ts';
import type { ChatSession, ChatView, Lang, MessageAttachment, PublicContacts } from './chat/types.ts';
import { openStorage, SESSION_TTL } from './storage.ts';
import { registerTelegram, telegramFromEnv } from './telegram/bot.ts';
import type { TelegramOptions } from './telegram/bot.ts';

const clientFolder = resolve('dist/client');
const textSchema = z.string().trim().max(MAX_MESSAGE_LENGTH);
const messageSchema = z.object({ text: textSchema.min(1) });
type MessageInput = { text: string; attachment?: File; sendToTelegram?: boolean };

/** Превращает произвольное тело запроса в проверенный ввод чата. */
function parseFromClient(body: unknown): MessageInput | null {
  if (body instanceof FormData) {
    const files = body.getAll('attachment');
    const texts = body.getAll('text');
    const destinations = body.getAll('sendToTelegram');
    const [attachment] = files;
    const text = textSchema.safeParse(texts[0] ?? '');
    if (texts.length > 1 || !text.success || files.length !== 1 || !(attachment instanceof File)
      || destinations.length > 1 || (destinations.length && destinations[0] !== '1')) return null;
    return { text: text.data, attachment, sendToTelegram: destinations.length === 1 };
  }
  const parsed = messageSchema.safeParse(body);
  return parsed.success ? parsed.data : null;
}

/** Собирает публичный ответ. Служебные поля и счётчики API остаются на сервере. */
function parseToClient(session: ChatSession, telegramAttachments: boolean): ChatView {
  return {
    lang: session.lang, branch: session.branch, messages: session.messages,
    quickReplies: session.closed ? [] : quickReplies[session.lang], closed: session.closed,
    ...(telegramAttachments ? { telegramAttachments: true } : {}),
  };
}

/** Извлекает из cookie только идентификатор допустимой формы. */
function sessionId(request: FastifyRequest): string | undefined {
  return request.headers.cookie?.match(/(?:^|;\s*)alexander_chat=([a-f0-9]{48})(?:;|$)/u)?.[1];
}

/** Обновляет срок cookie после успешного обращения к сессии. */
function setSessionCookie(request: FastifyRequest, reply: FastifyReply, id: string) {
  const secure = request.protocol === 'https' ? '; Secure' : '';
  reply.header('set-cookie', 'alexander_chat=' + id + '; HttpOnly; SameSite=Strict; Path=/; Max-Age=' + SESSION_TTL / 1000 + secure);
}

/** Выбирает язык приветствия и ранних ошибок, пока сессия ещё не определила язык по вводу. */
function initialLanguage(request: FastifyRequest): Lang {
  const query = request.query as { lang?: unknown } | undefined;
  return query?.lang === 'en' || (!query?.lang && request.headers['accept-language']?.startsWith('en')) ? 'en' : 'ru';
}

type ServerOptions = {
  resume?: string;
  contacts?: PublicContacts;
  attachmentDirectory?: string;
  trustLocalProxy?: boolean;
  callLLM?: CallLLM;
  now?: () => number;
  telegram?: TelegramOptions;
};

/** Собирает Fastify, хранилище и граф. В тесте часы и модель можно подставить отдельно. */
export function buildServer({
  resume = '', contacts = {}, attachmentDirectory = resolve('data/chat-attachments'), trustLocalProxy = false,
  callLLM = createLLM(), now = Date.now, telegram,
}: ServerOptions = {}) {
  const app = Fastify({ bodyLimit: 32_768, trustProxy: trustLocalProxy ? '127.0.0.1' : false });
  const storage = openStorage(now);
  const agent = createAgent(callLLM, resume, resolvePublicContacts(resume, contacts));
  const updating = new Set<string>();
  const telegramAttachments = Boolean(telegram?.ownerChatId);

  app.addHook('onClose', async () => storage.close());
  app.get('/healthz', async () => ({ status: 'ok' }));
  if (existsSync(resolve(clientFolder, 'index.html'))) {
    app.register(staticFiles, { root: clientFolder });
  }

  // Fastify ограничивает объём запроса до разбора формы. FormData сохраняет байты файла.
  app.addContentTypeParser('multipart/form-data', { parseAs: 'buffer', bodyLimit: MAX_ATTACHMENT_SIZE + 32_768 },
    async (request: FastifyRequest, body: Buffer) => {
      try {
        return await new Response(new Uint8Array(body), {
          headers: { 'Content-Type': request.headers['content-type']! },
        }).formData();
      } catch {
        throw Object.assign(new Error('Invalid multipart form'), { statusCode: 400 });
      }
    });

  // Лимиты срабатывают до узлов графа. Ответы диалога исключаются из кеша.
  app.addHook('onRequest', async (request, reply) => {
    if (request.url.split('?')[0] !== '/api/chat') return;
    reply.header('cache-control', 'no-store');
    const lang = storage.get(sessionId(request))?.lang ?? initialLanguage(request);
    if (!storage.admit(request.ip)) return reply.code(429).send({ error: copy[lang].rate });
    const origin = request.headers.origin;
    if (request.method === 'POST' && origin && (!URL.canParse(origin) || new URL(origin).host !== request.headers.host)) {
      return reply.code(403).send({ error: copy[lang].origin });
    }
  });

  // Первый GET создаёт сессию, а повторное открытие возвращает историю из памяти.
  app.get('/api/chat', async (request, reply) => {
    const lang = initialLanguage(request);
    const existing = storage.get(sessionId(request));
    const session = existing ? storage.save(existing) : storage.create(request.ip, lang);
    if (!session) return reply.code(429).send({ error: copy[lang].sessions });
    setSessionCookie(request, reply, session.id);
    return { ...parseToClient(session, telegramAttachments), newSession: !existing };
  });

  // POST проверяет данные, запускает один ход и публикует результат только после сохранения.
  app.post('/api/chat', async (request, reply) => {
    const session = storage.get(sessionId(request));
    const input = parseFromClient(request.body);
    const lang = session?.lang ?? (input && detectLanguage(input.text)) ?? initialLanguage(request);
    if (!input) return reply.code(400).send({ error: request.body instanceof FormData ? copy[lang].invalidAttachment : copy[lang].invalid });
    if (input.attachment) {
      const { name, type, size } = input.attachment;
      const problem = attachmentProblem(name, type, size);
      if (problem) return reply.code(problem === 'attachmentTooLarge' ? 413 : 400).send({ error: copy[lang][problem] });
    }
    if (!session) return reply.code(409).send({ error: copy[lang].expired, code: 'session_expired' });
    if (updating.has(session.id)) return reply.code(409).send({ error: copy[lang].busy });

    updating.add(session.id);
    try {
      if (input.attachment && !(await hasAttachmentSignature(input.attachment))) {
        return reply.code(400).send({ error: copy[lang].invalidAttachment });
      }
      // Сессия хранит счётчики попыток даже при прерывании хода. История обновляется после invoke.
      const current = storage.save(session);
      const attachment: MessageAttachment | undefined = input.attachment ? { name: attachmentName(input.attachment.name) } : undefined;
      const next = await updateSession(agent, current, input.text, attachment);
      if (attachment && input.attachment) {
        let sent = false;
        if (input.sendToTelegram && telegram?.ownerChatId) {
          const form = new FormData();
          form.set('chat_id', String(telegram.ownerChatId));
          form.set('document', input.attachment, attachment.name);
          form.set('caption', 'Вложение из формы чата carpeflorem.dev');
          sent = await telegram.call('sendDocument', form).then(() => true, () => false);
        }
        if (!sent) await saveAttachment(attachmentDirectory, current.id, attachment.name, input.attachment);
        if (input.sendToTelegram) {
          next.messages[current.messages.length].attachment = { ...attachment, delivery: sent ? 'telegram' : 'stored' };
        }
      }
      storage.save(next);
      setSessionCookie(request, reply, next.id);
      return parseToClient(next, telegramAttachments);
    } finally {
      updating.delete(session.id);
    }
  });

  // Даже ошибочный JSON и превышение HTTP-лимита тела получают ответ в формате чата.
  app.setErrorHandler((error, request, reply) => {
    const lang = storage.get(sessionId(request))?.lang ?? initialLanguage(request);
    const code = typeof error === 'object' && error !== null && 'statusCode' in error && typeof error.statusCode === 'number'
      ? error.statusCode : 500;
    if (request.headers['content-type']?.startsWith('multipart/form-data')) {
      if (code === 413) return reply.code(413).send({ error: copy[lang].attachmentTooLarge });
      if (code === 400) return reply.code(400).send({ error: copy[lang].invalidAttachment });
    }
    if (code === 400 || code === 413) return reply.code(400).send({ error: copy[lang].invalid });
    const status = code >= 400 && code < 500 ? code : 500;
    return reply.code(status).send({ error: copy[lang].failure });
  });
  if (telegram) registerTelegram(app, agent, telegram, now, storage.admit);
  return app;
}

/** Читает резюме из заданного файла. При отсутствии файла чат может принять контакт и описание задачи. */
function readResume(path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    console.warn('Резюме не найдено. Задайте RESUME_PATH, чтобы ассистент мог отвечать на вопросы об опыте.');
    return '';
  }
}

// При импорте из тестов доступна фабрика. Прямой запуск открывает локальный HTTP-сервер.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const callLLM = createLLM({
    apiKey: process.env.DEEPSEEK_API_KEY?.trim(),
    model: process.env.DEEPSEEK_MODEL || 'deepseek-flash',
    routerModel: process.env.DEEPSEEK_ROUTER_MODEL || 'deepseek-flash',
  });
  const resume = readResume(process.env.RESUME_PATH || 'resume.md');
  const contacts = { email: process.env.ALEXANDER_EMAIL, telegram: process.env.ALEXANDER_TELEGRAM };
  const app = buildServer({
    resume, contacts, callLLM,
    attachmentDirectory: process.env.ATTACHMENT_DIRECTORY,
    trustLocalProxy: process.env.TRUST_LOCAL_PROXY === '1',
    telegram: telegramFromEnv(process.env),
  });
  const url = await app.listen({ host: '127.0.0.1', port: Number(process.env.PORT || 3100) });
  console.info('Чат открыт на ' + url);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { void app.close(); });
}

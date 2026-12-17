import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { updateSession } from '../agent.ts';
import type { createAgent } from '../agent.ts';
import { attachmentName } from '../chat/attachments.ts';
import { copy, quickReplies } from '../chat/copy.ts';
import { attachmentProblem } from '../chat/file-policy.ts';
import { createSession } from '../chat/session.ts';
import { MAX_MESSAGE_LENGTH } from '../chat/types.ts';
import type { ChatSession, Lang } from '../chat/types.ts';
import { SESSION_TTL } from '../storage.ts';
import { createTelegramCall, TelegramApiError } from './api.ts';
import type { TelegramCall } from './api.ts';
import { telegramCopy } from './copy.ts';

const webhookPath = '/api/telegram/webhook';
const updateTtl = 24 * 60 * 60_000;
const sender = z.object({
  id: z.int().positive(), is_bot: z.boolean(), language_code: z.string().optional(),
  username: z.string().regex(/^[A-Za-z0-9_]{3,32}$/u).optional(),
});
const chat = z.object({ id: z.int(), type: z.string() });
const media = z.object({ file_id: z.string().min(1), file_size: z.int().positive().optional() });
const updateSchema = z.object({
  update_id: z.int().nonnegative(),
  message: z.object({
    chat, from: sender.optional(), text: z.string().optional(), caption: z.string().optional(),
    document: media.extend({ file_name: z.string().optional(), mime_type: z.string().optional() }).optional(),
    photo: z.array(media).optional(),
  }).optional(),
  callback_query: z.object({
    id: z.string(), from: sender, message: z.object({ chat }).optional(), data: z.string().optional(),
  }).optional(),
});

type Button = { text: string } & ({ callback_data: string } | { url: string });
type TelegramFile = { id: string; field: 'document' | 'photo'; name: string };
type Delivery = { chatId: number; text: string; buttons?: Button[][]; file?: TelegramFile; onDeclined?: { id: string; text: string } };
type Preview = { id: string; text: string; file?: TelegramFile };
type Conversation = { session: ChatSession; file?: TelegramFile; preview?: Preview; submitted?: string };
type Update = z.infer<typeof updateSchema>;

export type TelegramOptions = {
  secret: string;
  username: string;
  ownerChatId?: number;
  call: TelegramCall;
};

export function telegramFromEnv(env: NodeJS.ProcessEnv): TelegramOptions | undefined {
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  const secret = env.TELEGRAM_WEBHOOK_SECRET?.trim();
  const username = env.TELEGRAM_BOT_USERNAME?.trim();
  if (!token && !secret && !username) return;
  const ownerChatId = env.TELEGRAM_OWNER_CHAT_ID ? Number(env.TELEGRAM_OWNER_CHAT_ID) : undefined;
  if (!token || !/^\d+:[A-Za-z0-9_-]+$/u.test(token) || !secret || !/^[A-Za-z0-9_-]{32,256}$/u.test(secret)
    || !username || !/^[A-Za-z0-9_]{5,32}$/u.test(username)
    || (ownerChatId !== undefined && (!Number.isSafeInteger(ownerChatId) || ownerChatId < 1))) {
    console.warn('Telegram отключён. Проверьте TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET, TELEGRAM_BOT_USERNAME и TELEGRAM_OWNER_CHAT_ID.');
    return;
  }
  return { secret, username, ownerChatId, call: createTelegramCall(token) };
}

function mainButtons(lang: Lang): Button[][] {
  return quickReplies[lang].map(({ branch }) => [{ text: telegramCopy[lang][branch], callback_data: `action:${branch}` }]);
}

function offerButton(lang: Lang): Button[] {
  return [{ text: telegramCopy[lang].offer, callback_data: 'lead:preview' }];
}

function composePreview(conversation: Conversation, contact: string): Preview {
  const { lang, userInput } = conversation.session;
  const { file } = conversation;
  const phrases = telegramCopy[lang];
  const id = randomBytes(8).toString('hex');
  // Telegram ограничивает подпись к файлу 1024 символами.
  const task = shorten(userInput.task ?? '', file ? 340 : 1700);
  const details = userInput.comment ? [`${phrases.details}\n${shorten(userInput.comment, file ? 230 : 1400)}`] : [];
  const attachment = file ? [`${phrases.file}\n${shorten(file.name, 90)}`] : [];
  const text = [`${phrases.request} ${id}`, `${phrases.task}\n${task}`, ...details,
    `${phrases.contact}\n${shorten(contact, file ? 180 : 320)}`, ...attachment].join('\n\n');
  return { id, text, file };
}

function shorten(text: string, limit: number): string {
  return text.length <= limit ? text : text.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/u, '') + '…';
}

function incomingFile(message: Update['message']) {
  const doc = message?.document;
  const photo = message?.photo?.at(-1);
  const source = doc ?? photo;
  if (!source) return {};
  const name = doc ? doc.file_name ?? '' : 'photo.jpg';
  const problem = attachmentProblem(name, doc ? doc.mime_type ?? '' : 'image/jpeg', source.file_size ?? 0);
  if (problem) return { problem };
  const file: TelegramFile = { id: source.file_id, field: doc ? 'document' : 'photo', name: attachmentName(name) };
  return { file };
}

export function registerTelegram(
  app: FastifyInstance, agent: ReturnType<typeof createAgent>, options: TelegramOptions,
  now: () => number, admit: (visitor: string) => boolean,
) {
  const { call, secret, username, ownerChatId } = options;
  const expectedSecret = createHash('sha256').update(secret).digest();
  const ownLink = `https://t.me/${username.toLowerCase()}`;
  const chats = new Map<number, Conversation>();
  const updates = new Map<number, { expiresAt: number; pending: Delivery[] }>();
  const busy = new Set<number>();

  const sweep = setInterval(() => {
    const time = now();
    for (const [id, conversation] of chats) {
      if (!busy.has(id) && time - conversation.session.updatedAt >= SESSION_TTL) chats.delete(id);
    }
    for (const [id, update] of updates) {
      if (time >= update.expiresAt) updates.delete(id);
    }
  }, 60_000).unref();
  app.addHook('onClose', async () => clearInterval(sweep));

  async function prepare(chatId: number, event: Update, visitor: z.infer<typeof sender>): Promise<Delivery[]> {
    const text = (event.message?.text ?? event.message?.caption)?.trim() ?? '';
    const callback = event.callback_query?.data;
    const command = event.message?.text && /^\/(start|new|help|id)(?:@[A-Za-z0-9_]+)?(?:\s+(\S+))?$/iu.exec(text);
    const action = command ? command[1].toLowerCase() : undefined;
    const previous = chats.get(chatId);
    const existing = previous && now() - previous.session.updatedAt < SESSION_TTL ? previous : undefined;
    const start = action === 'start' && command && command[2];
    const language = start === 'portfolio_ru' ? 'ru' : start === 'portfolio_en' ? 'en'
      : existing?.session.lang ?? (visitor.language_code?.startsWith('ru') ? 'ru' : 'en');
    const conversation = action === 'new' || !existing ? { session: createSession(language, now()) } : existing;
    conversation.session.updatedAt = now();
    chats.set(chatId, conversation);
    const lang = conversation.session.lang;
    const phrases = telegramCopy[lang];
    const respond = (answer: string, buttons?: Button[][]): Delivery[] => [{ chatId, text: answer, buttons }];
    const menu = () => !conversation.session.closed ? mainButtons(lang) : [];
    const proposal = () => ownerChatId && conversation.session.userInput.task && !conversation.submitted ? [offerButton(lang)] : [];

    if (action === 'start' || action === 'new') {
      const privacy = `https://carpeflorem.dev${lang === 'ru' ? '/ru' : ''}/privacy`;
      return respond(`${copy[lang].greeting}\n\n${phrases.first}`, [...menu(), ...proposal(), [{ text: phrases.privacy, url: privacy }]]);
    }
    if (action === 'help') return respond(phrases.help, [...menu(), ...proposal()]);
    if (action === 'id') return respond(String(chatId));

    if (callback === 'lead:preview' && ownerChatId && !conversation.submitted) {
      const { task, contact } = conversation.session.userInput;
      if (!task) return respond(phrases.needTask, menu());
      const replyTo = contact ?? (visitor.username ? `@${visitor.username}` : undefined);
      if (!replyTo) return respond(phrases.needContact, proposal());
      const preview = composePreview(conversation, replyTo);
      conversation.preview = preview;
      return respond(`${preview.text}\n\n${phrases.review}`, [[
        { text: phrases.confirm, callback_data: `lead:confirm:${preview.id}` },
        { text: phrases.cancel, callback_data: `lead:cancel:${preview.id}` },
      ]]);
    }
    if (callback?.startsWith('lead:')) {
      const preview = conversation.preview;
      if (!preview || !ownerChatId || conversation.submitted) return respond(phrases.expired, proposal());
      if (callback === `lead:cancel:${preview.id}`) {
        delete conversation.preview;
        return respond(phrases.cancelled, proposal());
      }
      if (callback !== `lead:confirm:${preview.id}`) return respond(phrases.expired, proposal());
      delete conversation.preview;
      conversation.submitted = preview.id;
      return [{ chatId: ownerChatId, text: preview.text, file: preview.file, onDeclined: { id: preview.id, text: phrases.failed } },
        { chatId, text: phrases.sent }];
    }

    const quick = quickReplies[lang].find(({ branch }) => callback === `action:${branch}`);
    if (callback && !quick) return [];
    const { file, problem } = incomingFile(event.message);
    if (problem) return respond(copy[lang][problem], [...menu(), ...proposal()]);
    const input = quick?.text ?? text;
    if (!input && !file) return respond(phrases.textOnly, menu());
    if (input.length > MAX_MESSAGE_LENGTH) return respond(copy[lang].invalid, menu());
    delete conversation.preview;
    const next = await updateSession(agent, conversation.session, input, file ? { name: file.name } : undefined);
    conversation.session = next;
    if (file) conversation.file = file;
    const answer = next.messages.at(-1);
    const links = answer?.links?.filter(link => link.href.toLowerCase() !== ownLink)
      .map(link => link.href.startsWith('mailto:') ? link.label : link.href) ?? [];
    const buttons = next.closed ? [] : mainButtons(next.lang);
    if (ownerChatId && next.userInput.task && !conversation.submitted) buttons.push(offerButton(next.lang));
    const receipt = file ? [telegramCopy[next.lang].fileReceived] : [];
    return respond([answer?.text ?? copy[next.lang].failure, ...receipt, ...links].join('\n\n'), buttons);
  }

  app.post(webhookPath, {
    onRequest: async (request, reply) => {
      const actual = request.headers['x-telegram-bot-api-secret-token'];
      if (typeof actual !== 'string' || !timingSafeEqual(createHash('sha256').update(actual).digest(), expectedSecret)) {
        return reply.code(403).send();
      }
    },
  }, async (request, reply) => {
    const parsed = updateSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(204).send();
    const event = parsed.data;
    const target = event.callback_query ? event.callback_query.message?.chat : event.message?.chat;
    const visitor = event.callback_query?.from ?? event.message?.from;
    if (target?.type !== 'private' || !visitor || visitor.is_bot || target.id !== visitor.id) return reply.code(204).send();
    const chatId = target.id;
    let update = updates.get(event.update_id);
    if (update && update.pending.length === 0) return reply.code(204).send();
    if (busy.has(chatId) || busy.size >= 12) return reply.code(503).send();
    busy.add(chatId);
    try {
      if (!update) {
        if (event.callback_query) {
          await call('answerCallbackQuery', { callback_query_id: event.callback_query.id }).catch(() => undefined);
        }
        const deliveries = admit(`telegram:${chatId}`) ? await prepare(chatId, event, visitor) : [];
        const pending = deliveries.flatMap(delivery => splitDelivery(delivery));
        update = { expiresAt: now() + updateTtl, pending };
        updates.set(event.update_id, update);
      }
      while (update.pending.length) {
        const delivery = update.pending[0];
        try {
          if (delivery.file) {
            const { field, id } = delivery.file;
            await call(field === 'photo' ? 'sendPhoto' : 'sendDocument', {
              chat_id: delivery.chatId, [field]: id, caption: delivery.text,
            });
          } else {
            await call('sendMessage', {
              chat_id: delivery.chatId, text: delivery.text, link_preview_options: { is_disabled: true },
              ...(delivery.buttons?.length ? { reply_markup: { inline_keyboard: delivery.buttons } } : {}),
            });
          }
        } catch (error) {
          if (!(error instanceof TelegramApiError) || !error.permanent) throw error;
          if (delivery.onDeclined) {
            update.pending = [{ chatId, text: delivery.onDeclined.text }];
            const conversation = chats.get(chatId);
            if (conversation?.submitted === delivery.onDeclined.id) delete conversation.submitted;
            continue;
          }
        }
        update.pending.shift();
      }
      return reply.code(204).send();
    } catch (error) {
      console.warn('Telegram update processing failed', error instanceof TelegramApiError ? error.status : 'internal');
      return reply.code(503).send();
    } finally {
      busy.delete(chatId);
    }
  });
}

function splitDelivery(delivery: Delivery): Delivery[] {
  const limit = 4096;
  const parts: Delivery[] = [];
  let rest = delivery.text;
  while (rest.length > limit) {
    const part = rest.slice(0, limit).replace(/[\uD800-\uDBFF]$/u, '');
    parts.push({ chatId: delivery.chatId, text: part });
    rest = rest.slice(part.length);
  }
  return [...parts, { ...delivery, text: rest }];
}

import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { MAX_PHOTO_SIZE } from '../src/chat/file-policy.ts';
import { createLLM } from '../src/chat/llm.ts';
import type { ChatView } from '../src/chat/types.ts';
import { buildServer } from '../src/server.ts';
import { SESSION_TTL } from '../src/storage.ts';
import { TelegramApiError } from '../src/telegram/api.ts';
import type { TelegramCall } from '../src/telegram/api.ts';

const webhook = '/api/telegram/webhook';
const secret = 'telegram-test-secret-wholly-in-memory';
const ownerChatId = 99;
const options = { secret, ownerChatId, username: 'test_portfolio_bot' };
const callLLM = createLLM({ logDegraded: () => {} });
type BotPayload = {
  chat_id?: number;
  text?: string;
  document?: string;
  caption?: string;
  reply_markup?: { inline_keyboard: { text: string; callback_data?: string }[][] };
};

function telegramFixture(now = Date.now, deliver: TelegramCall = async () => {}) {
  const outbound: BotPayload[] = [];
  const app = buildServer({ now, callLLM, resume: 'Веб-разработка, React и TypeScript.', telegram: {
    ...options,
    call: async (method, body) => {
      await deliver(method, body);
      if (method !== 'answerCallbackQuery') outbound.push(body as BotPayload);
    },
  } });

  function send(updateId: number, content: object, key = secret) {
    return app.inject({ method: 'POST', url: webhook, headers: { 'x-telegram-bot-api-secret-token': key },
      payload: { update_id: updateId, ...content } });
  }

  function message(chatId: number, fields: object, type = 'private') {
    return { message: { ...fields, chat: { id: chatId, type }, from: { id: chatId, is_bot: false } } };
  }

  function callback(chatId: number, data: string) {
    return { callback_query: { id: 'callback-id', data,
      from: { id: chatId, is_bot: false }, message: { chat: { id: chatId, type: 'private' } } } };
  }

  function button(label: string) {
    const data = outbound.at(-1)?.reply_markup?.inline_keyboard.flat().find(button => button.text === label)?.callback_data;
    assert.ok(data, `Missing button ${label}`);
    return data;
  }

  return { app, outbound, send, message, callback, button };
}

test('Telegram проверяет секрет, принимает личные диалоги и отделяет их по chat ID', async (t) => {
  let time = Date.now();
  const { app, outbound, send, message, callback } = telegramFixture(() => time);
  t.after(() => app.close());

  assert.equal((await send(1, message(1, { text: '/start portfolio_ru' }), 'wrong')).statusCode, 403);
  assert.equal((await send(1, message(1, { text: '/start portfolio_ru' }, 'group'))).statusCode, 204);
  assert.equal(outbound.length, 0);
  assert.equal((await send(1, message(1, { text: '/start portfolio_ru' }))).statusCode, 204);
  assert.match(outbound.at(-1)?.text ?? '', /Здравствуйте/u);
  assert.equal((await send(1, message(1, { text: '/start portfolio_ru' }))).statusCode, 204);
  assert.equal(outbound.length, 1);
  await send(2, message(2, { text: '/start portfolio_en' }));
  assert.match(outbound.at(-1)?.text ?? '', /Hello/u);
  await send(3, callback(1, 'action:job'));
  assert.match(outbound.at(-1)?.text ?? '', /Опишите/u);
  await send(4, callback(2, 'action:job'));
  assert.match(outbound.at(-1)?.text ?? '', /describe the task/u);
  time += SESSION_TTL;
  await send(5, message(1, { text: '/start' }));
  assert.match(outbound.at(-1)?.text ?? '', /Hello/u);
});

test('Telegram передаёт PDF после подтверждения и при повторе досылает только ответ посетителю', async (t) => {
  let failReceipt = true;
  const { app, outbound, send, message, callback, button } = telegramFixture(Date.now, async (method, body) => {
    if (method === 'sendMessage' && (body as BotPayload).text === 'Заявка передана Александру.' && failReceipt) {
      failReceipt = false;
      throw new TelegramApiError(502);
    }
  });
  t.after(() => app.close());
  await send(10, message(1, { text: '/start portfolio_ru' }));
  await send(11, message(1, { photo: [{ file_id: 'photo-id', file_size: MAX_PHOTO_SIZE + 1 }] }));
  assert.match(outbound.at(-1)?.text ?? '', /5 МБ/u);
  await send(12, message(1, { caption: 'Нужно разработать сайт на React', document: {
    file_id: 'pdf-id', file_name: 'brief.pdf', mime_type: 'application/pdf', file_size: 400,
  } }));
  await send(13, message(1, { text: '60 000 ₽, 2 недели. Связь: @reply_visitor' }));
  await send(14, callback(1, button('Передать Александру')));
  const firstPreview = outbound.at(-1)?.text ?? '';
  assert.match(firstPreview, /brief\.pdf/u);
  assert.match(firstPreview, /60 000 ₽/u);
  const cancelled = button('Подтвердить отправку');
  await send(15, callback(1, button('Отмена')));
  await send(16, callback(1, cancelled));
  assert.equal(outbound.filter(payload => payload.chat_id === ownerChatId).length, 0);
  await send(17, callback(1, button('Передать Александру')));
  const confirm = callback(1, button('Подтвердить отправку'));
  assert.equal((await send(18, confirm)).statusCode, 503);
  assert.equal((await send(18, confirm)).statusCode, 204);
  await send(19, confirm);
  const messages = outbound.filter(payload => payload.chat_id === ownerChatId);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].document, 'pdf-id');
  assert.match(messages[0].caption ?? '', /@reply_visitor/u);
  assert.ok((messages[0].caption?.length ?? 0) <= 1024);
  assert.equal(outbound.filter(payload => payload.text === 'Заявка передана Александру.').length, 1);
});

test('веб-чат пересылает файл по согласию и сохраняет его на диске при отказе Telegram', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'portfolio-telegram-'));
  let accepted = true;
  let attempts = 0;
  const app = buildServer({ callLLM, attachmentDirectory: directory, telegram: {
    ...options,
    call: async (method, body) => {
      assert.equal(method, 'sendDocument');
      assert.ok(body instanceof FormData);
      assert.equal(body.get('chat_id'), String(ownerChatId));
      const file = body.get('document');
      assert.ok(file instanceof File);
      assert.equal(await file.text(), '%PDF-1.7\nexample');
      attempts++;
      if (!accepted) throw new TelegramApiError(502);
    },
  } });
  t.after(async () => {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  });
  const initial = await app.inject('/api/chat?lang=ru');
  assert.equal(initial.json<ChatView>().telegramAttachments, true);
  const cookie = String(initial.headers['set-cookie']).split(';')[0];

  async function upload(consent: boolean) {
    const form = new FormData();
    form.set('attachment', new File(['%PDF-1.7\nexample'], 'brief.pdf', { type: 'application/pdf' }));
    if (consent) form.set('sendToTelegram', '1');
    const request = new Request('http://localhost/api/chat', { method: 'POST', body: form });
    const response = await app.inject({ method: 'POST', url: '/api/chat',
      headers: { cookie, 'content-type': request.headers.get('content-type')! }, payload: Buffer.from(await request.arrayBuffer()) });
    assert.equal(response.statusCode, 200);
    return response.json<ChatView>().messages.at(-2)?.attachment;
  }

  assert.deepEqual(await upload(true), { name: 'brief.pdf', delivery: 'telegram' });
  assert.deepEqual(await readdir(directory), []);
  assert.deepEqual(await upload(false), { name: 'brief.pdf' });
  assert.equal(attempts, 1);
  accepted = false;
  assert.deepEqual(await upload(true), { name: 'brief.pdf', delivery: 'stored' });
  const [session] = await readdir(directory);
  assert.equal((await readdir(join(directory, session))).length, 2);
  assert.equal(attempts, 2);
});

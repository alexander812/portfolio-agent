import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { copy, quickReplies } from '../src/chat/copy.ts';
import { MAX_PHOTO_SIZE } from '../src/chat/file-policy.ts';
import { createLLM } from '../src/chat/llm.ts';
import { createSession } from '../src/chat/session.ts';
import { MAX_ATTACHMENT_SIZE } from '../src/chat/types.ts';
import type { ChatView } from '../src/chat/types.ts';
import { buildServer } from '../src/server.ts';
import { SESSION_TTL } from '../src/storage.ts';

type App = ReturnType<typeof buildServer>;
const resume = 'React, TypeScript, Node.js, PostgreSQL.';

test('HTTPS через локальный прокси ставит Secure cookie и сохраняет отдельные лимиты по IP', async () => {
  const app = buildServer({ trustLocalProxy: true });
  try {
    const request = (remoteAddress: string, visitor: string) => app.inject({
      method: 'GET', url: '/api/chat', remoteAddress,
      headers: { 'x-forwarded-proto': 'https', 'x-forwarded-for': visitor },
    });
    const localProxy = '127.0.0.1';
    for (let i = 0; i < 5; i++) {
      const response = await request(localProxy, '192.0.2.1');
      assert.equal(response.statusCode, 200);
      assert.match(String(response.headers['set-cookie']), /; Secure/u);
    }
    assert.equal((await request(localProxy, '192.0.2.1')).statusCode, 429);
    assert.equal((await request(localProxy, '192.0.2.2')).statusCode, 200);
    const untrusted = await request('192.0.2.3', '192.0.2.4');
    assert.doesNotMatch(String(untrusted.headers['set-cookie']), /; Secure/u);
  } finally {
    await app.close();
  }
});

/** Имитирует ответ DeepSeek с учётом токенов. Сеть здесь не используется. */
function completion(content: object): Response {
  return Response.json({
    choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(content) } }],
    usage: { prompt_tokens: 12, completion_tokens: 4 },
  });
}

/** Открывает сессию и возвращает браузерный способ отправлять сообщения с её cookie. */
async function openChat(app: App, lang: 'ru' | 'en' = 'ru') {
  const initial = await app.inject('/api/chat?lang=' + lang);
  assert.equal(initial.statusCode, 200);
  const cookie = String(initial.headers['set-cookie']).split(';')[0];
  return {
    initial: initial.json<ChatView>(), cookie,
    async send(text: string) {
      return app.inject({ method: 'POST', url: '/api/chat', headers: { cookie }, payload: { text } });
    },
  };
}

/** Возвращает последнюю реплику ассистента. */
function answer(view: ChatView): string {
  return view.messages.at(-1)?.text ?? '';
}

test('приветствие считается новым только при создании сессии', async () => {
  const app = buildServer();
  try {
    const chat = await openChat(app);
    assert.equal(chat.initial.newSession, true);
    const restored = await app.inject({ url: '/api/chat', headers: { cookie: chat.cookie } });
    assert.equal(restored.statusCode, 200);
    const view = restored.json<ChatView>();
    assert.equal(view.newSession, false);
    assert.deepEqual(view.messages, chat.initial.messages);
  } finally {
    await app.close();
  }
});

test('обе версии быстрых команд маршрутизируются без LLM, первый язык фиксируется', async () => {
  const app = buildServer({
    callLLM: async () => assert.fail('Маршрут точной команды вызвал LLM'),
  });
  try {
    const chat = await openChat(app);
    assert.equal(answer(chat.initial), copy.ru.greeting);
    for (const command of [...quickReplies.en, ...quickReplies.ru]) {
      const response = await chat.send('  ' + command.text.toUpperCase().replaceAll(' ', '   ') + '  ');
      assert.equal(response.statusCode, 200);
      const view = response.json<ChatView>();
      assert.equal(view.branch, command.branch);
      assert.equal(view.lang, 'en');
      assert.equal(view.messages[0].text, copy.en.greeting);
    }
  } finally {
    await app.close();
  }
});

test('при сбое API русско-английский чат сохраняет задачу, условия и контакты локально', async () => {
  const calls: string[] = [];
  const notices: object[] = [];
  const callLLM = createLLM({
    apiKey: 'test-key',
    request: async (_, options) => {
      calls.push(String(options?.body));
      return new Response(null, { status: 429 });
    },
    logDegraded: event => notices.push(event),
  });
  const app = buildServer({ resume: 'Учебное резюме. Это вымышленный пример для практики. ' + resume, callLLM });
  try {
    const chat = await openChat(app);
    const technologies = answer((await chat.send('What technologies does Alexander use?')).json());
    assert.match(technologies, /TypeScript/u);
    assert.doesNotMatch(technologies, /вымышленный|практики/u);
    assert.match(answer((await chat.send('I want to offer a job')).json()), /describe the task/u);
    assert.equal(answer((await chat.send('Design ventilation for a restaurant')).json()), copy.en.jobMismatch);
    assert.equal(answer((await chat.send('Build a React and TypeScript interface')).json()), copy.en.jobMatch);
    const conditions = answer((await chat.send('USD 60000, 2 weeks and weekly reviews')).json());
    assert.match(conditions, /USD 60000/u);
    assert.match(conditions, /2 weeks/u);
    assert.match(conditions, /stays in this chat session/u);
    const finished = (await chat.send('alex@example.test')).json<ChatView>();
    assert.equal(finished.closed, true);
    assert.equal(answer(finished), copy.en.contactReceived);
    assert.deepEqual(finished.quickReplies, []);
    assert.equal(answer((await chat.send('I can share more details on Monday')).json()), copy.en.closed);
    assert.equal(calls.length, 1);
    assert.doesNotMatch(calls[0], /alex@example\.test/u);
    assert.deepEqual(notices, [{ degraded: true, reason: 'http_429' }]);
  } finally {
    await app.close();
  }
});

test('супервизор и job вызывают модель, условия с контактом сохраняются одним локальным ходом', async () => {
  const requests: string[] = [];
  const app = buildServer({ resume, callLLM: createLLM({
    apiKey: 'test-key',
    request: async (_, options) => {
      requests.push(String(options?.body));
      return requests.length === 1 ? completion({ branch: 'job' }) : completion({
        area: 'related', reply: 'Укажите условия оплаты, сроки и комментарии.',
      });
    },
  }) });
  try {
    const chat = await openChat(app);
    const proposal = (await chat.send('Нужно сделать интерфейс на React')).json<ChatView>();
    assert.equal(proposal.branch, 'job');
    assert.match(answer(proposal), /условия оплаты/u);
    const details = (await chat.send('60 000 ₽, 2 недели. Связь: @alex_contact')).json<ChatView>();
    assert.equal(details.closed, true);
    assert.match(details.messages.at(-2)?.text ?? '', /Бюджет — 60 000 ₽/u);
    assert.equal(answer(details), copy.ru.contactReceived);
    assert.equal(requests.length, 2);
    const assessment = JSON.parse(requests[1]).messages;
    assert.deepEqual(JSON.parse(assessment[1].content), { task: 'Нужно сделать интерфейс на React' });
    assert.ok(requests.every(body => !body.includes('@alex_contact')));
  } finally {
    await app.close();
  }
});

test('локальная оценка принимает веб-задачу на новом стеке и отличает её от работы аналитика и desktop', async () => {
  const app = buildServer({ resume, callLLM: createLLM({ logDegraded: () => {} }) });
  try {
    const cases = [
      ['Нужно разработать API на C++ для сайта', copy.ru.jobMatch],
      ['Нужно разработать сайт на Elixir', copy.ru.jobMatch],
      ['Нужно написать Desktop приложение на C++', copy.ru.jobMismatch],
      ['Нужен аналитик, чтобы подготовить прогноз продаж', copy.ru.jobMismatch],
      ['Нужно сделать небольшой проект', copy.ru.jobUnclear],
    ];
    for (const [task, expected] of cases) {
      const chat = await openChat(app);
      await chat.send('хочу предложить работу');
      assert.equal(answer((await chat.send(task)).json()), expected);
    }
  } finally {
    await app.close();
  }
});

test('контактная ветка предлагает публичные ссылки и принимает контакты посетителя', async () => {
  const app = buildServer({
    resume: resume + '\nowner@example.test',
    contacts: { telegram: 'https://t.me/ExampleOwner' },
    callLLM: async () => assert.fail('Точная команда и контакт не требуют модели'),
  });
  try {
    const chat = await openChat(app);
    const direct = (await chat.send('хочу оставить контакты')).json<ChatView>();
    assert.equal(answer(direct), copy.ru.directContact);
    assert.deepEqual(direct.messages.at(-1)?.links, [
      { label: 'owner@example.test', href: 'mailto:owner@example.test' },
      { label: '@ExampleOwner', href: 'https://t.me/ExampleOwner' },
    ]);
    const confirmed = (await chat.send('visitor@example.test')).json<ChatView>();
    assert.equal(answer(confirmed), copy.ru.contactReceived);
    assert.equal(confirmed.messages.at(-1)?.links, undefined);
  } finally {
    await app.close();
  }
});

test('загрузка хранит файл целиком, просит описать задачу и передаёт модели только текст', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'order-agent-attachment-'));
  const requests: string[] = [];
  const app = buildServer({
    attachmentDirectory: directory,
    callLLM: createLLM({
      apiKey: 'test-key',
      request: async (_, options) => {
        requests.push(String(options?.body));
        return requests.length === 1 ? completion({ branch: 'job' }) : completion({ area: 'related', reply: copy.ru.jobMatch });
      },
    }),
  });

  /** Кодирует вложение так же, как браузер при отправке FormData. */
  async function upload(cookie: string, file: File, text = '') {
    const form = new FormData();
    form.set('text', text);
    form.set('attachment', file);
    const request = new Request('http://localhost/api/chat', { method: 'POST', body: form });
    return app.inject({
      method: 'POST', url: '/api/chat', headers: { cookie, 'content-type': request.headers.get('content-type')! },
      payload: Buffer.from(await request.arrayBuffer()),
    });
  }

  try {
    const chat = await openChat(app);
    const pdf = '%PDF-1.7\nsecret contents';
    const file = new File([pdf], 'project-brief.pdf', { type: 'application/pdf' });
    const plain = await upload(chat.cookie, file);
    assert.equal(plain.statusCode, 200);
    const received = plain.json<ChatView>();
    assert.equal(answer(received), copy.ru.describeAttachment);
    assert.equal(received.branch, 'job');
    assert.deepEqual(received.messages.at(-2)?.attachment, { name: 'project-brief.pdf' });
    assert.equal(requests.length, 0);
    const [folder] = await readdir(directory);
    const [storedFile] = await readdir(join(directory, folder));
    assert.equal(await readFile(join(directory, folder, storedFile), 'utf8'), pdf);

    const caption = 'Нужно разработать сайт';
    const described = await upload(chat.cookie, file, caption);
    assert.equal(described.statusCode, 200);
    assert.equal(answer(described.json()), copy.ru.jobMatch);
    assert.deepEqual(JSON.parse(JSON.parse(requests[1]).messages[1].content), { task: caption });
    assert.equal(requests.length, 2);
    assert.ok(requests.every(body => !/project-brief|secret contents/u.test(body)));
    assert.equal((await upload(chat.cookie, new File([], 'empty.pdf'))).statusCode, 400);
    assert.equal((await upload(chat.cookie, new File(['not a PDF'], 'fake.pdf', { type: 'application/pdf' }))).statusCode, 400);
    assert.equal((await upload(chat.cookie, new File([new Uint8Array(MAX_ATTACHMENT_SIZE + 1)], 'big.pdf'))).statusCode, 413);
    assert.equal((await upload(chat.cookie, new File([new Uint8Array(MAX_PHOTO_SIZE + 1)], 'big.png'))).statusCode, 413);
    assert.equal((await readdir(join(directory, folder))).length, 2);
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('контакты обходят внешний вызов, запрос контакта содержит информацию о приватности', async () => {
  const classified: string[] = [];
  const app = buildServer({
    callLLM: createLLM({
      apiKey: 'test-key',
      request: async (_, options) => {
        const { messages } = JSON.parse(String(options?.body));
        classified.push(JSON.parse(messages[1].content).message);
        return completion({ branch: 'clarify' });
      },
    }),
  });
  try {
    const chat = await openChat(app);
    const prompt = (await chat.send('хочу оставить контакты')).json<ChatView>();
    assert.match(answer(prompt), /Контакт сохранится в текущем чате/u);
    assert.equal((await chat.send('123')).json<ChatView>().branch, 'contacts');
    assert.equal(answer((await chat.send('@alex_contact')).json()), copy.ru.contactReceived);
    const direct = await openChat(app);
    assert.equal((await direct.send('Свяжитесь со мной: alex@example.test')).json<ChatView>().branch, 'closing');
    assert.deepEqual(classified, ['123']);
  } finally {
    await app.close();
  }
});

test('классификатор переключает ветку вопросов при прямой или косвенной просьбе связаться', async () => {
  const requests: string[] = [];
  const directIntent = 'как мне связаться с александром?';
  const contactIntent = 'Мне было бы проще обсудить это с ним лично. Поможете организовать разговор?';
  const callLLM = createLLM({
    apiKey: 'test-key',
    request: async (_, options) => {
      const { messages } = JSON.parse(String(options?.body));
      const { message, question } = JSON.parse(messages[1].content);
      if (message) {
        requests.push('route');
        return completion({ branch: message === directIntent || message === contactIntent ? 'contacts' : 'questions' });
      }
      assert.match(question, /телеграм-бот/u);
      requests.push('answer_question');
      return completion({ answer: 'У Александра есть подходящий опыт.' });
    },
  });
  const app = buildServer({ resume, callLLM });
  try {
    const direct = await openChat(app);
    await direct.send('хочу задать вопрос');
    const directReply = await direct.send(directIntent);
    assert.equal(directReply.statusCode, 200);
    assert.equal(directReply.json<ChatView>().branch, 'contacts');
    assert.equal(answer(directReply.json()), copy.ru.askContact);
    assert.deepEqual(requests, ['route']);

    const conversation = await openChat(app);
    const question = await conversation.send('мне нужен телеграм-бот скажите александр имеет такой опыт?');
    assert.equal(question.statusCode, 200);
    assert.equal(question.json<ChatView>().branch, 'questions');
    const semanticReply = await conversation.send(contactIntent);
    assert.equal(semanticReply.statusCode, 200);
    assert.equal(semanticReply.json<ChatView>().branch, 'contacts');
    assert.equal(answer(semanticReply.json()), copy.ru.askContact);
    assert.deepEqual(requests, ['route', 'route', 'answer_question', 'route']);
  } finally {
    await app.close();
  }
});

test('вторая непонятная реплика отключает обе модели до конца сессии', async () => {
  const models: string[] = [];
  const question = 'Какой опыт у Александра с React?';
  const callLLM = createLLM({
    apiKey: 'test-key',
    routerModel: 'test-router',
    model: 'test-answer',
    request: async (_, options) => {
      const { model, messages } = JSON.parse(String(options?.body));
      const { message, branch, step } = JSON.parse(messages[1].content);
      models.push(model);
      if (model === 'test-answer') return completion({ answer: 'Ответ модели про React.' });
      assert.equal(branch, message === 'Расскажите анекдот.' ? 'questions' : 'router');
      assert.equal(step, message === 'Расскажите анекдот.' ? 'ask' : 'welcome');
      return completion({ branch: message === question ? 'questions' : 'clarify' });
    },
  });
  const app = buildServer({ resume, callLLM });
  try {
    const chat = await openChat(app);
    assert.equal(answer((await chat.send('Какая завтра погода?')).json()), copy.ru.clarify);
    assert.equal(answer((await chat.send(question)).json()), 'Ответ модели про React.');

    const fallback = (await chat.send('Расскажите анекдот.')).json<ChatView>();
    assert.equal(answer(fallback), copy.ru.chooseAction);
    assert.deepEqual(fallback.quickReplies, quickReplies.ru);

    assert.match(answer((await chat.send(question)).json()), /направления опыта.+React/u);
    assert.equal(answer((await chat.send('Какая завтра погода?')).json()), copy.ru.chooseAction);
    assert.equal(answer((await chat.send('хочу предложить работу')).json()), copy.ru.askTask);
    assert.equal(answer((await chat.send('Нужен интерфейс на React и TypeScript')).json()), copy.ru.jobMatch);
    assert.deepEqual(models, ['test-router', 'test-router', 'test-answer', 'test-router']);

    const freshChat = await openChat(app);
    assert.equal(answer((await freshChat.send('Какая завтра погода?')).json()), copy.ru.clarify);
    assert.equal(models.at(-1), 'test-router');
    assert.equal(models.length, 5);
  } finally {
    await app.close();
  }
});

test('после десяти ответов модель может определить намерение, но не отвечает на новый вопрос об опыте', async () => {
  let routingCalls = 0;
  let answerCalls = 0;
  const callLLM = createLLM({
    apiKey: 'test-key',
    request: async (_, options) => {
      const { messages } = JSON.parse(String(options?.body));
      if (JSON.parse(messages[1].content).message) {
        routingCalls += 1;
        return completion({ branch: 'questions' });
      }
      answerCalls += 1;
      return completion({ answer: 'Александр работает с TypeScript.' });
    },
  });
  const app = buildServer({ resume, callLLM });
  try {
    const chat = await openChat(app);
    await chat.send('хочу задать вопрос');
    for (let i = 0; i < 10; i++) {
      const value = (await chat.send('Какой опыт с TypeScript?')).json<ChatView>();
      assert.equal(answer(value), 'Александр работает с TypeScript.');
    }
    assert.equal(answer((await chat.send('А WebSocket?')).json()), copy.ru.questionLimit);
    assert.equal(answerCalls, 10);
    assert.equal(routingCalls, 11);
  } finally {
    await app.close();
  }
});

test('общий лимит LLM учитывает попытки и токены, контакты резюме скрываются', async () => {
  const events: object[] = [];
  const session = createSession('ru', 1000);
  let requests = 0;
  const call = createLLM({
    apiKey: 'test-key', now: () => 2000, logDegraded: event => events.push(event),
    request: async (_, options) => {
      requests += 1;
      assert.doesNotMatch(String(options?.body), /hidden@example\.test/u);
      return completion({ answer: 'Александр работает с React.' });
    },
  });
  const params = { kind: 'answer_question', question: 'Какой опыт с React?', resume: resume + ' hidden@example.test', lang: 'ru' } as const;
  for (let i = 0; i < 25; i++) assert.equal((await call(session, params)).ok, true);
  assert.equal((await call(session, params)).degraded, true);
  assert.equal(requests, 25);
  assert.deepEqual(session.usage, { apiCalls: 25, inputTokens: 300, outputTokens: 100, lastCallAt: 2000, degraded: true });
  assert.deepEqual(events, [{ degraded: true, reason: 'session_limit' }]);
});

test('ввод, число сессий и двухчасовой TTL проверяются маршрутом API', async () => {
  let time = 1000;
  const app = buildServer({ now: () => time });
  try {
    const chat = await openChat(app);
    assert.equal((await chat.send('ю'.repeat(4001))).statusCode, 400);
    for (let i = 0; i < 4; i++) await openChat(app);
    assert.equal((await app.inject('/api/chat')).statusCode, 429);
    time += SESSION_TTL;
    assert.equal((await chat.send('Проект')).json().code, 'session_expired');
    assert.equal((await app.inject('/api/chat')).statusCode, 200);
  } finally {
    await app.close();
  }
});

test('IP ограничен двадцатью запросами в минуту и двумястами в час', async () => {
  let time = 1000;
  const app = buildServer({ now: () => time });
  try {
    const chat = await openChat(app);
    const request = () => app.inject({ url: '/api/chat', headers: { cookie: chat.cookie } });
    for (let i = 0; i < 19; i++) assert.equal((await request()).statusCode, 200);
    assert.equal((await request()).statusCode, 429);
    for (let minute = 1; minute < 10; minute++) {
      time += 60_000;
      for (let i = 0; i < 20; i++) assert.equal((await request()).statusCode, 200);
    }
    time += 60_000;
    assert.equal((await request()).statusCode, 429);
    assert.equal((await app.inject({ url: '/api/chat', remoteAddress: '127.0.0.2' })).statusCode, 200);
    time += 60 * 60_000;
    assert.equal((await request()).statusCode, 200);
  } finally {
    await app.close();
  }
});

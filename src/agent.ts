import { END, START, StateGraph, StateSchema } from '@langchain/langgraph';
import { z } from 'zod';
import { createClosingBranch } from './chat/branches/closing.ts';
import { createContactsBranch } from './chat/branches/contacts.ts';
import { createJobBranch } from './chat/branches/job.ts';
import { createQuestionsBranch } from './chat/branches/questions.ts';
import { copy } from './chat/copy.ts';
import { canAskApi, routeSchema } from './chat/llm.ts';
import type { CallLLM } from './chat/llm.ts';
import { detectLanguage, extractContact, extractDetails, hasContactData, quickBranch, stub } from './chat/local.ts';
import { withReply } from './chat/session.ts';
import { MAX_UNCLEAR_TURNS } from './chat/types.ts';
import type { ChatSession, MessageAttachment, PublicContacts } from './chat/types.ts';

// Супервизор хранит исходное сообщение и решение о ветке на время одного вызова.
const state = new StateSchema({
  session: z.custom<ChatSession>(),
  text: z.string(),
  attachment: z.custom<MessageAttachment>().optional(),
  branch: z.enum(['questions', 'job', 'contacts', 'closing', 'clarify', 'describe_attachment']).default('clarify'),
  opening: z.boolean().default(false),
});

/** Обновляет язык при первом содержательном сообщении и записывает ввод в историю. */
function recordVisitor(session: ChatSession, text: string, attachment?: MessageAttachment): ChatSession {
  const fixed = session.messages.some(message => message.role === 'visitor' && detectLanguage(message.text));
  const lang = fixed ? session.lang : detectLanguage(text) ?? session.lang;
  const messages = [...session.messages];
  if (lang !== session.lang) messages[0] = { ...messages[0], text: copy[lang].greeting };
  messages.push({ role: 'visitor', text, at: session.updatedAt, attachment });
  return { ...session, lang, messages };
}

/** Компилирует супервизор и четыре независимых субграфа при запуске сервера. */
export function createAgent(callLLM: CallLLM, resume: string, contacts: PublicContacts = {}) {
  const runQuestions = createQuestionsBranch(callLLM, resume);
  const runJob = createJobBranch(callLLM);
  const runContacts = createContactsBranch(contacts);
  const runClosing = createClosingBranch();

  return new StateGraph(state)
    .addNode('router', async ({ session: previous, text, attachment }) => {
      const session = recordVisitor(previous, text, attachment);
      if (attachment && !text) return { session, branch: 'describe_attachment' as const };
      if (session.closed) return { session, branch: 'closing' as const };
      const command = quickBranch(text);
      if (command) return { session, branch: command, opening: true };

      // Если в одном ответе пришли условия и контакт, сначала сохраняем условия в job.
      if (session.branch === 'job' && session.step === 'need_details' && extractContact(text)) {
        const { budget, deadline } = extractDetails(text);
        if (budget || deadline) return { session, branch: 'job' as const };
      }

      // Контактные данные обрабатываются локально, даже если модель доступна.
      if (hasContactData(text)) return { session, branch: 'contacts' as const };

      // Передаём классификатору текущую реплику и шаг. История остаётся в сессии.
      const context = { branch: session.branch, step: session.step };
      const params = { kind: 'route', text, lang: session.lang, context } as const;
      const result = canAskApi(session) ? await callLLM(session, params) : stub(params);
      const { branch: intent } = routeSchema.parse(JSON.parse(result.text));
      const continuingBranch = session.branch === 'job' && session.step === 'done' ? 'contacts' : session.branch;
      const branch = intent === 'continue' ? continuingBranch : intent;
      return { session, branch: branch === 'router' ? 'clarify' as const : branch };
    })
    .addNode('questions', async ({ session, text, opening }) => ({ session: await runQuestions(session, text, opening) }))
    .addNode('job', async ({ session, text, opening }) => ({ session: await runJob(session, text, opening) }))
    .addNode('contacts', async ({ session, text }) => ({ session: await runContacts(session, text) }))
    .addNode('closing', async ({ session }) => ({ session: await runClosing(session) }))
    .addNode('describe_attachment', ({ session }) => {
      // Файл уже записан в историю. Описание пользователь отправит отдельной репликой.
      const waiting = session.closed || session.branch === 'job' ? session : { ...session, branch: 'job' as const, step: 'need_task' };
      return { session: withReply(waiting, copy[session.lang].describeAttachment) };
    })
    .addNode('clarify', ({ session }) => {
      // Лимит общий для сессии. После второй непонятной реплики canAskApi блокирует и роутер, и ответы веток.
      const unclearTurns = Math.min((session.unclearTurns ?? 0) + 1, MAX_UNCLEAR_TURNS);
      const phrases = copy[session.lang];
      const reply = unclearTurns === MAX_UNCLEAR_TURNS ? phrases.chooseAction : phrases.clarify;
      return { session: withReply({ ...session, unclearTurns }, reply) };
    })
    .addEdge(START, 'router')
    .addConditionalEdges('router', ({ branch }) => branch,
      ['questions', 'job', 'contacts', 'closing', 'clarify', 'describe_attachment'])
    .addConditionalEdges('job', ({ session, text }) => session.step === 'done' && extractContact(text) ? 'contacts' : END,
      ['contacts', END])
    .addEdge('questions', END).addEdge('contacts', END).addEdge('closing', END).addEdge('clarify', END)
    .addEdge('describe_attachment', END)
    .compile();
}

/** Запускает один ход. END возвращает сессию, которую сервер сохранит до следующего запроса. */
export async function updateSession(
  agent: ReturnType<typeof createAgent>, session: ChatSession, text: string, attachment?: MessageAttachment,
): Promise<ChatSession> {
  return (await agent.invoke({ session, text, attachment })).session;
}

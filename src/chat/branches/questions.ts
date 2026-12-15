import { END, START, StateGraph, StateSchema } from '@langchain/langgraph';
import { z } from 'zod';
import { copy } from '../copy.ts';
import { canAskApi, llmContext, questionReplySchema } from '../llm.ts';
import type { CallLLM } from '../llm.ts';
import { stub, zeroUsage } from '../local.ts';
import { withReply } from '../session.ts';
import type { ChatSession, Lang, Question, UsageDelta } from '../types.ts';

export const QUESTION_LIMIT = 10;

export type QuestionsSubState = {
  question: string;
  history: Question[];
  count: number;
  reply: string;
  askApi: boolean;
  lang: Lang;
  usageDelta: UsageDelta;
};

const state = new StateSchema({
  question: z.string(),
  history: z.custom<Question[]>(),
  count: z.number(),
  reply: z.string(),
  askApi: z.boolean(),
  lang: z.enum(['ru', 'en']),
  usageDelta: z.custom<UsageDelta>(),
});

/** Берёт последний вопрос, историю и лимиты. Пустой вопрос означает выбор ветки через кнопку. */
export function toQuestionsSubState(session: ChatSession, text: string, opening: boolean): QuestionsSubState {
  return {
    question: opening ? '' : text, history: session.questions, count: session.questionCount,
    reply: '', askApi: session.questionCount < QUESTION_LIMIT && canAskApi(session), lang: session.lang,
    usageDelta: { ...zeroUsage },
  };
}

/** Обновляет историю вопросов. Расход API уже учтён единым callLLM во время вызова. */
export function fromQuestionsSubState(session: ChatSession, out: QuestionsSubState): ChatSession {
  return withReply({
    ...session, branch: 'questions', step: 'ask',
    questions: out.history, questionCount: out.count,
    userInput: out.question ? { ...session.userInput, question: out.question } : session.userInput,
  }, out.reply);
}

/** Записывает одну пару вопрос–ответ и расход этого хода в DTO. */
function answer(state: QuestionsSubState, reply: string, usageDelta: UsageDelta = zeroUsage): Partial<QuestionsSubState> {
  return {
    count: state.count + 1,
    history: [...state.history, { text: state.question, answer: reply }],
    reply, usageDelta,
  };
}

/** Компилирует ветку и связывает её вызов с текущей сессией при каждом ходе. */
export function createQuestionsBranch(callLLM: CallLLM, resume: string) {
  const graph = new StateGraph(state, llmContext)
    .addNode('prompt', ({ lang }) => ({ reply: copy[lang].askQuestion }))
    .addNode('limit', (s) => answer(s, copy[s.lang].questionLimit))
    .addNode('template', (s) => {
      const result = stub({ kind: 'answer_question', question: s.question, lang: s.lang, resume });
      return answer(s, questionReplySchema.parse(JSON.parse(result.text)).answer, result.usage);
    })
    .addNode('model', async (s, runtime) => {
      const result = await runtime.context!.callLLM({ kind: 'answer_question', question: s.question, lang: s.lang, resume });
      return answer(s, questionReplySchema.parse(JSON.parse(result.text)).answer, result.usage);
    })
    // Лимит проверяется до узла model. Приветствие ветки также обходится без API.
    .addConditionalEdges(START, (s) => !s.question ? 'prompt'
      : s.count >= QUESTION_LIMIT ? 'limit' : s.askApi ? 'model' : 'template', ['prompt', 'limit', 'model', 'template'])
    .addEdge('prompt', END).addEdge('limit', END).addEdge('model', END).addEdge('template', END)
    .compile();

  /** Передаёт проекцию в граф и применяет только результат этой ветки. */
  return async function runQuestions(session: ChatSession, text: string, opening: boolean): Promise<ChatSession> {
    const out = await graph.invoke(toQuestionsSubState(session, text, opening), {
      context: { callLLM: params => callLLM(session, params) },
    });
    return fromQuestionsSubState(session, out);
  };
}

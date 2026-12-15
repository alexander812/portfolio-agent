import { END, START, StateGraph, StateSchema } from '@langchain/langgraph';
import { z } from 'zod';
import { copy } from '../copy.ts';
import { withReply } from '../session.ts';
import type { ChatSession, Lang } from '../types.ts';

export type ClosingSubState = { lang: Lang; reply: string };

const state = new StateSchema({ lang: z.enum(['ru', 'en']), reply: z.string() });

/** Передаёт закрывающему узлу язык сессии. */
export function toClosingSubState(session: ChatSession): ClosingSubState {
  return { lang: session.lang, reply: '' };
}

/** Оставляет текст посетителя в истории и добавляет дежурное подтверждение. */
export function fromClosingSubState(session: ChatSession, out: ClosingSubState): ChatSession {
  return withReply({ ...session, branch: 'closing', step: 'done', closed: true }, out.reply);
}

/** Компилирует субграф для новых сообщений после получения контакта. */
export function createClosingBranch() {
  const graph = new StateGraph(state)
    .addNode('acknowledge', ({ lang }) => ({ reply: copy[lang].closed }))
    .addEdge(START, 'acknowledge').addEdge('acknowledge', END).compile();

  /** Вызывает локальный узел подтверждения. */
  return async function runClosing(session: ChatSession): Promise<ChatSession> {
    const out = await graph.invoke(toClosingSubState(session));
    return fromClosingSubState(session, out);
  };
}

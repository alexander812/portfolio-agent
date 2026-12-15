import { randomBytes } from 'node:crypto';
import { copy } from './copy.ts';
import { zeroUsage } from './local.ts';
import type { ChatSession, Lang, MessageLink } from './types.ts';

/** Создаёт сессию и приветствие. Первый содержательный ввод уточнит язык. */
export function createSession(lang: Lang, now: number): ChatSession {
  return {
    id: randomBytes(24).toString('hex'),
    branch: 'router', step: 'welcome', lang,
    messages: [{ role: 'agent', text: copy[lang].greeting, at: now }],
    userInput: {}, jobAnalysis: null, questions: [], questionCount: 0, unclearTurns: 0,
    usage: { ...zeroUsage, lastCallAt: 0, degraded: false },
    createdAt: now, updatedAt: now, closed: false,
  };
}

/** Добавляет ответ к версии сессии, которую вернул субграф. */
export function withReply(session: ChatSession, text: string, links?: MessageLink[]): ChatSession {
  return { ...session, messages: [...session.messages, { role: 'agent', text, at: session.updatedAt, links }] };
}

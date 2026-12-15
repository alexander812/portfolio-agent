import { END, START, StateGraph, StateSchema } from '@langchain/langgraph';
import { z } from 'zod';
import { copy } from '../copy.ts';
import { stub, zeroUsage } from '../local.ts';
import { withReply } from '../session.ts';
import type { ChatSession, Lang, MessageLink, PublicContacts, UsageDelta } from '../types.ts';

export type ContactsSubState = {
  text: string;
  contact: string | null;
  reply: string;
  askApi: false;
  step: 'need_contact' | 'done';
  lang: Lang;
  usageDelta: UsageDelta;
};

const state = new StateSchema({
  text: z.string(), contact: z.string().nullable(), reply: z.string(),
  askApi: z.literal(false), step: z.enum(['need_contact', 'done']),
  lang: z.enum(['ru', 'en']), usageDelta: z.custom<UsageDelta>(),
});

/** Даёт контактному графу только текущую реплику и язык. */
export function toContactsSubState(session: ChatSession, text: string): ContactsSubState {
  return { text, contact: null, reply: '', askApi: false, step: 'need_contact', lang: session.lang, usageDelta: { ...zeroUsage } };
}

/** Сохраняет распознанный контакт и переводит сессию в ветку closing. */
export function fromContactsSubState(session: ChatSession, out: ContactsSubState, links: MessageLink[]): ChatSession {
  return withReply({
    ...session, branch: out.contact ? 'closing' : 'contacts', step: out.step, closed: Boolean(out.contact),
    userInput: out.contact ? { ...session.userInput, contact: out.contact } : session.userInput,
  }, out.reply, out.contact || !links.length ? undefined : links);
}

/** Компилирует локальную ветку извлечения и подтверждения контакта. */
export function createContactsBranch({ email, telegram }: PublicContacts) {
  const links: MessageLink[] = [];
  if (email) links.push({ label: email, href: 'mailto:' + encodeURIComponent(email).replace('%40', '@') });
  if (telegram) links.push({ label: '@' + telegram, href: 'https://t.me/' + telegram });

  const graph = new StateGraph(state)
    .addNode('extract', ({ text }) => {
      const result = stub({ kind: 'extract_contact', text });
      const { contact } = JSON.parse(result.text) as { contact: string | null };
      return { contact };
    })
    .addNode('request', ({ lang }) => ({ reply: links.length ? copy[lang].directContact : copy[lang].askContact }))
    .addNode('confirm', ({ lang }) => ({ step: 'done' as const, reply: copy[lang].contactReceived }))
    .addEdge(START, 'extract')
    .addConditionalEdges('extract', ({ contact }) => contact ? 'confirm' : 'request', ['confirm', 'request'])
    .addEdge('confirm', END).addEdge('request', END).compile();

  /** Запускает обработку контакта без сетевых зависимостей. */
  return async function runContacts(session: ChatSession, text: string): Promise<ChatSession> {
    const out = await graph.invoke(toContactsSubState(session, text));
    return fromContactsSubState(session, out, links);
  };
}

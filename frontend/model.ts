import { combine, createEffect, createEvent, createStore, sample } from 'effector';
import { attachmentProblem } from '../src/chat/file-policy.ts';
import { MAX_MESSAGE_LENGTH } from '../src/chat/types.ts';
import type { ChatView, Lang, Message } from '../src/chat/types.ts';
import { ChatRequestError, loadChat, sendChat } from './api.ts';

type Send = { text: string; clearDraft: boolean; attachment?: File; sendToTelegram?: boolean };

export const chatOpened = createEvent();
export const draftChanged = createEvent<string>();
export const attachmentChanged = createEvent<File | null>();
export const languageChanged = createEvent<Lang>();
export const messageRequested = createEvent<Send>();

const loadChatFx = createEffect(loadChat);

/** Начинает запрос после проверки реплики и вложения. */
const sendChatFx = createEffect(({ text, attachment, sendToTelegram }: Send) => sendChat(text, attachment, sendToTelegram));

export const $session = createStore<ChatView | null>(null)
  .on(loadChatFx.doneData, (_, chat) => chat)
  .on(sendChatFx.doneData, (_, chat) => chat);

// Восстановление сессии не запускает печать. Анимация нужна для нового приветствия и ответа.
export const $latestReplyIndex = createStore(-1)
  .on(loadChatFx.doneData, (_, chat) => chat.newSession ? 0 : -1)
  .on(sendChatFx.doneData, (_, chat) => chat.messages.findLastIndex(message => message.role === 'agent'))
  .reset(loadChatFx, sendChatFx);

// Пока идёт запрос, клиент показывает свою реплику. После ответа её заменяет серверная история.
export const $pendingMessage = createStore<Message | null>(null)
  .on(sendChatFx, (_, { text, attachment }) => ({
    role: 'visitor', text, at: Date.now(), attachment: attachment ? { name: attachment.name } : undefined,
  }))
  .reset(sendChatFx.finally);

export const $draft = createStore('')
  .on(draftChanged, (_, text) => text)
  .on(sendChatFx, (draft, { clearDraft }) => clearDraft ? '' : draft)
  .on(sendChatFx.fail, (draft, { params }) => params.clearDraft ? params.text : draft);

export const $attachment = createStore<File | null>(null)
  .on(attachmentChanged, (_, file) => file)
  .on(sendChatFx, (file, { clearDraft }) => clearDraft ? null : file)
  .on(sendChatFx.fail, (file, { params }) => params.clearDraft ? params.attachment ?? null : file);

export const $lang = createStore<Lang>(navigator.language.toLowerCase().startsWith('en') ? 'en' : 'ru')
  .on(languageChanged, (_, lang) => lang)
  .on(loadChatFx.doneData, (_, chat) => chat.lang)
  .on(sendChatFx.doneData, (_, chat) => chat.lang);

export const $busy = combine(loadChatFx.pending, sendChatFx.pending, (loading, sending) => loading || sending);

/** Сообщение с сервера остаётся на языке сессии, а сетевой сбой переводится в компоненте. */
export const $error = createStore<{ text: string; expired: boolean } | null>(null)
  .on([loadChatFx.failData, sendChatFx.failData], (_, error) => ({
    text: error instanceof ChatRequestError ? error.message : '',
    expired: error instanceof ChatRequestError && error.code === 'session_expired',
  }))
  .reset(loadChatFx, sendChatFx);

sample({ clock: chatOpened, source: $lang, target: loadChatFx });

// Гейт Effector проверяет состояние на момент клика, даже при нескольких быстрых событиях подряд.
sample({
  clock: messageRequested,
  source: combine({ session: $session, busy: $busy, error: $error }),
  filter: ({ session, busy, error }, { text, attachment }) => Boolean(session) && !busy && !error?.expired
    && Boolean(text.trim() || attachment) && text.trim().length <= MAX_MESSAGE_LENGTH
    && (!attachment || !attachmentProblem(attachment.name, attachment.type, attachment.size)),
  fn: (_, input) => ({ ...input, text: input.text.trim() }),
  target: sendChatFx,
});

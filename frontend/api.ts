import type { ChatView, Lang } from '../src/chat/types.ts';

export class ChatRequestError extends Error {
  readonly code?: string;

  /** Сохраняет код ошибки, по которому интерфейс предлагает открыть новую сессию. */
  constructor(message: string, code?: string) {
    super(message);
    this.code = code;
  }
}

/** Читает ответ сервера и сохраняет локализованную причину отказа. */
async function readChat(response: Response): Promise<ChatView> {
  if (!response.ok) {
    const body: { error?: string; code?: string } | null = await response.json().catch(() => null);
    throw new ChatRequestError(body?.error ?? '', body?.code);
  }
  return response.json();
}

/** Загружает текущую историю или создаёт сессию. lang выбирает язык первого приветствия. */
export async function loadChat(lang: Lang): Promise<ChatView> {
  return readChat(await fetch('/api/chat?lang=' + lang));
}

/** Отправляет одну реплику. Cookie сессии браузер добавляет к запросу того же источника. */
export async function sendChat(text: string, attachment?: File, sendToTelegram?: boolean): Promise<ChatView> {
  if (attachment) {
    // Браузер указывает границу частей формы вместе с заголовком Content-Type.
    const form = new FormData();
    form.set('text', text);
    form.set('attachment', attachment);
    if (sendToTelegram) form.set('sendToTelegram', '1');
    return readChat(await fetch('/api/chat', { method: 'POST', body: form }));
  }
  const result = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  });
  return readChat(result);
}

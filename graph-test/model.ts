import { createEffect, createEvent, createStore, sample } from 'effector';
import type { GraphTestResult } from './contract.ts';

export const graphInputChanged = createEvent<string>();
export const graphSubmitted = createEvent();
export const $graphInput = createStore('').on(graphInputChanged, (_, text) => text);

/** Возвращает один и тот же идентификатор сессии при новых запросах и перезагрузке вкладки. */
function getGraphSessionId(): string {
  const key = 'graph-test-session-id';
  const existingId = sessionStorage.getItem(key);
  if (existingId) return existingId;

  const sessionId = crypto.randomUUID();
  sessionStorage.setItem(key, sessionId);
  return sessionId;
}

/** Отправляет новый ввод вместе с ключом сохранённого состояния графа. */
const graphRunFx = createEffect(async (text: string): Promise<GraphTestResult> => {
  const response = await fetch('/api/graph-test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, sessionId: getGraphSessionId() }),
  });
  if (!response.ok) {
    const body: { error?: string } | null = await response.json().catch(() => null);
    throw new Error(body?.error || 'Не удалось запустить граф.');
  }

  const result: GraphTestResult = await response.json();
  // Этот эффект выполняется в браузере, поэтому ответ виден в консоли DevTools.
  console.log('[graph-test] Ответ API', result);
  return result;
});

export const $graphPending = graphRunFx.pending;

// По submit читаем текущий текст. Изменение поля само по себе эффект не запускает.
sample({
  clock: graphSubmitted,
  source: $graphInput,
  filter: $graphPending.map(pending => !pending),
  target: graphRunFx,
});

type Outcome = { result: GraphTestResult } | { error: string };

// Результат относится к отправленному значению и сохраняется, пока редактируется новый ввод.
export const $graphOutcome = createStore<Outcome | null>(null)
  .reset(graphRunFx)
  .on(graphRunFx.doneData, (_, result) => ({ result }))
  .on(graphRunFx.failData, (_, error) => ({
    error: error instanceof TypeError ? 'Нет связи с сервером.' : error.message,
  }));

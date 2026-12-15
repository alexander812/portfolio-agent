import { END, MemorySaver, START, StateGraph, StateSchema } from '@langchain/langgraph';
import { z } from 'zod';
import { MAX_GRAPH_INPUT_LENGTH } from './contract.ts';
import type { GraphTestResult } from './contract.ts';

export const graphTestInput = z.object({
  text: z.string().max(MAX_GRAPH_INPUT_LENGTH),
  sessionId: z.uuid().optional(),
});

const state = new StateSchema({
  text: z.string(),
  nodeRuns: z.number().default(0),
  test: z.string().optional(),
  age: z.number().optional(),
  name: z.string().optional(),
  // В новой сессии сообщений ещё нет. Узел добавляет первый вопрос в пустой массив.
  messages: z.array(z.string()).default(() => []),
});

const questions = {
  addAge: 'Please enter you age',
  addName: 'Please enter your name',
};

/** Выбирает узел для следующего ввода по первому отсутствующему полю. */
function nextInputNode({ age, name }: Pick<GraphTestResult, 'age' | 'name'>): keyof typeof questions | typeof END {
  if (age === undefined) return 'addAge';
  if (name === undefined) return 'addName';
  return END;
}

const graphDefinition = new StateGraph(state)
  // Сохраняет текст пользователя и записывает возраст, если он прошёл проверку.
  .addNode('addAge', ({ messages, text }) => {
    const age = Number(text);
    const updatedMessages = [...messages, text];
    if (!Number.isFinite(age) || age <= 0) {
      return { messages: updatedMessages };
    }

    return { age, messages: updatedMessages };
  })
  // Сохраняет имя после удаления крайних пробелов.
  .addNode('addName', ({ messages, text }) => {
    const name = text.trim();
    if (!name) return {};

    return { name, messages: [...messages, name] };
  })
  // После обработки ввода добавляет вопрос для поля, которое ещё нужно заполнить.
  .addNode('askNextQuestion', state => {
    const nextNode = nextInputNode(state);
    if (nextNode === END) return {};

    return { messages: [...state.messages, questions[nextNode]] };
  })
  .addConditionalEdges(START, nextInputNode, ['addAge', 'addName', END])
  .addEdge('addAge', 'askNextQuestion')
  .addEdge('addName', 'askNextQuestion')
  .addEdge('askNextQuestion', END);

// MemorySaver хранит состояние каждого thread_id в памяти процесса API.
const graph = graphDefinition.compile({ checkpointer: new MemorySaver() });
const statelessGraph = graphDefinition.compile();
const pendingRuns = new Map<string, Promise<GraphTestResult>>();

/** Передаёт графу свежий текст и восстанавливает остальное состояние по sessionId. */
export async function runGraphTest(text: string, sessionId?: string): Promise<GraphTestResult> {
  if (!sessionId) return statelessGraph.invoke({ text });

  // Запуски одной сессии выполняются по очереди, чтобы читать последнюю контрольную точку.
  const previousRun = pendingRuns.get(sessionId) ?? Promise.resolve();
  const currentRun = previousRun.catch(() => undefined).then(() =>
    graph.invoke({ text }, { configurable: { thread_id: sessionId } }),
  );
  pendingRuns.set(sessionId, currentRun);

  try {
    return await currentRun;
  } finally {
    if (pendingRuns.get(sessionId) === currentRun) pendingRuns.delete(sessionId);
  }
}

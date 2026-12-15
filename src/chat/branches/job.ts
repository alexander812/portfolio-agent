import { END, START, StateGraph, StateSchema } from '@langchain/langgraph';
import { z } from 'zod';
import { copy } from '../copy.ts';
import { analysisSchema, canAskApi, llmContext } from '../llm.ts';
import type { CallLLM } from '../llm.ts';
import { extractContact, isBareJobOffer, stub, zeroUsage } from '../local.ts';
import { withReply } from '../session.ts';
import type { Analysis, ChatSession, Lang, UsageDelta } from '../types.ts';

export type JobSubState = {
  task: string | null;
  comment: string | null;
  analysis: Analysis | null;
  reply: string;
  askApi: boolean;
  step: 'need_task' | 'analyzing' | 'need_details' | 'done';
  lang: Lang;
  usageDelta: UsageDelta;
};

const state = new StateSchema({
  task: z.string().nullable(),
  comment: z.string().nullable(),
  analysis: analysisSchema.nullable(),
  reply: z.string(),
  askApi: z.boolean(),
  step: z.enum(['need_task', 'analyzing', 'need_details', 'done']),
  lang: z.enum(['ru', 'en']),
  usageDelta: z.custom<UsageDelta>(),
});

/** Решает, является ли новый текст описанием задачи или ответом про условия. */
export function toJobSubState(session: ChatSession, text: string, opening: boolean): JobSubState {
  const waitingDetails = !opening && session.branch === 'job' && session.step === 'need_details';
  const task = waitingDetails ? session.userInput.task ?? null : opening || isBareJobOffer(text) ? null : text;
  return {
    task, comment: waitingDetails ? text : null, analysis: waitingDetails ? session.jobAnalysis : null,
    reply: '', askApi: !waitingDetails && canAskApi(session),
    step: waitingDetails ? 'need_details' : task ? 'analyzing' : 'need_task',
    lang: session.lang, usageDelta: { ...zeroUsage },
  };
}

/** Сохраняет исходный пользовательский текст и результат оценки в общей сессии. */
export function fromJobSubState(session: ChatSession, out: JobSubState): ChatSession {
  const userInput = { ...session.userInput };
  if (out.task !== null) userInput.task = out.task;
  if (out.comment !== null) userInput.comment = out.comment;
  return withReply({ ...session, branch: 'job', step: out.step, userInput, jobAnalysis: out.analysis }, out.reply);
}

/** Компилирует граф, который принимает описание, оценивает область задачи и собирает условия. */
export function createJobBranch(callLLM: CallLLM) {
  const graph = new StateGraph(state, llmContext)
    .addNode('prompt', ({ lang }) => ({ reply: copy[lang].askTask }))
    .addNode('assess', async (s, runtime) => {
      if (s.task === null) throw new Error('Job assessment requires a task');
      const params = { kind: 'analyze_job', task: s.task, lang: s.lang } as const;
      // Модель получает описание. В локальном режиме область оценивается по формулировке задачи.
      const result = s.askApi ? await runtime.context!.callLLM(params) : stub(params);
      const analysis = analysisSchema.parse(JSON.parse(result.text));
      return { analysis, reply: analysis.reply, step: analysis.area === 'related' ? 'need_details' as const : 'need_task' as const, usageDelta: result.usage };
    })
    .addNode('details', ({ comment, lang }) => {
      const result = stub({ kind: 'extract_details', text: comment ?? '' });
      const { budget, deadline } = JSON.parse(result.text) as { budget: string | null; deadline: string | null };
      const phrases = copy[lang];
      const receipt = [budget && phrases.budgetLabel + ' — ' + budget, deadline && phrases.deadlineLabel + ' — ' + deadline].filter(Boolean);
      // Подтверждаем распознанные условия. Полный комментарий всё равно хранится в userInput.
      const askContact = extractContact(comment ?? '') ? [] : [phrases.askContact];
      return { step: 'done' as const, reply: [phrases.detailsSaved, ...receipt, ...askContact].join('\n') };
    })
    .addConditionalEdges(START, (s) => s.step === 'analyzing' ? 'assess' : s.step === 'need_details' ? 'details' : 'prompt',
      ['assess', 'details', 'prompt'])
    .addEdge('prompt', END).addEdge('assess', END).addEdge('details', END).compile();

  /** Передаёт ветке описание или условия и возвращает обновлённую сессию. */
  return async function runJob(session: ChatSession, text: string, opening: boolean): Promise<ChatSession> {
    const out = await graph.invoke(toJobSubState(session, text, opening), {
      context: { callLLM: params => callLLM(session, params) },
    });
    return fromJobSubState(session, out);
  };
}

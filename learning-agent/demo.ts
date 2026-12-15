import { AnalysisError } from './agent.ts';
import type { Analysis } from './agent.ts';

// Ключ в Map — текст учебной задачи. Значение — готовый Analysis того же вида,
// что возвращает DeepSeek. Так обе ветки диалога можно пройти без ключа.
const reports = new Map<string, Analysis>([
  ['Нужно сверстать страницу и подключить форму к REST API.', {
    requiredSkills: ['Вёрстка', 'Работа с REST API'],
    matchedSkills: ['Вёрстка', 'Работа с REST API'],
    close: true,
    reply: 'В учебном резюме есть опыт вёрстки и подключения форм к REST API. Подскажите, пожалуйста, какой у вас бюджет и к какому сроку нужна страница?',
  }],
  ['Нужно спроектировать вентиляцию для ресторана.', {
    requiredSkills: ['Расчёт воздухообмена', 'Проектирование вентиляции'],
    matchedSkills: [],
    close: false,
    reply: 'В учебном резюме описана веб-разработка. Данных об опыте проектирования вентиляции нет. Попробуйте уточнить задачу или описать другую.',
  }],
]);

// Сервер включает эти тексты в ChatView. Браузер делает из них кнопки для подстановки примеров.
export const demoExamples = [...reports.keys()];

/** Возвращает готовый разбор для введённого примера или подсказывает выбрать один из списка. */
export function analyzeDemo(task: string): Analysis {
  const analysis = reports.get(task);
  if (!analysis) throw new AnalysisError('В учебном режиме выберите один из двух примеров над чатом.');
  return analysis;
}

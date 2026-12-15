import { copy, quickReplies } from './copy.ts';
import type { ActiveBranch, Analysis, ChatSession, Lang, PublicContacts } from './types.ts';

const email = /[\p{L}\p{N}][\p{L}\p{N}.!#$%&'*+/=?^_{}~-]*@(?:[\p{L}\p{N}-]+\.)+[\p{L}]{2,}/iu;
const telegram = /(?:https?:\/\/)?(?:t\.me|telegram\.me)\/[a-z0-9_]{3,32}\b|(?<![\p{L}\p{N}.@])@[a-z0-9_]{3,32}\b/iu;
const phone = /(?<!\d)(?:\+\d{1,3}[\s.()-]*)?(?:\(?\d{2,4}\)?[\s.-]+)?\d{3}[\s.-]+\d{2}[\s.-]+\d{2,4}(?!\d)|(?<!\d)\+?\d{10,15}(?!\d)/u;
const quickCommands = Object.values(quickReplies).flat();

/** Нормализует быстрые команды и делает поиск ключевых слов регистронезависимым. */
export function normalize(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/gu, ' ');
}

/** Кириллица определяет русский. Текст без букв не фиксирует язык новой сессии. */
export function detectLanguage(text: string): Lang | null {
  if (/\p{Script=Cyrillic}/u.test(text)) return 'ru';
  return /\p{L}/u.test(text) ? 'en' : null;
}

/** Быстрые команды распознаются одинаково после клика и при ручном вводе. */
export function quickBranch(text: string): ActiveBranch | undefined {
  return quickCommands.find(command => command.text.toLowerCase() === normalize(text))?.branch;
}

/** Извлекает контакт локально. Телефон скрываем от модели, но собираем email и Telegram. */
export function extractContact(text: string): string | null {
  return text.match(email)?.[0] ?? text.match(telegram)?.[0] ?? null;
}

/** Использует заданные публичные контакты или ищет их в резюме. */
export function resolvePublicContacts(resume: string, configured: PublicContacts): PublicContacts {
  const configuredEmail = configured.email?.trim();
  const handle = (configured.telegram?.trim() || resume.match(telegram)?.[0])
    ?.match(/^(?:@|(?:https?:\/\/)?(?:t\.me|telegram\.me)\/)?([a-z0-9_]{3,32})\/?$/iu)?.[1];
  return {
    email: configuredEmail && configuredEmail.match(email)?.[0] === configuredEmail ? configuredEmail : resume.match(email)?.[0],
    telegram: handle,
  };
}

/** Убирает узнаваемые контакты из строк, предназначенных для внешнего API. */
export function redactContacts(text: string): string {
  return [email, telegram, phone].reduce((value, pattern) => {
    return value.replace(new RegExp(pattern.source, pattern.flags + 'g'), '[redacted]');
  }, text);
}

/** Проверяет, нужно ли оставить обработку сообщения на локальном сервере. */
export function hasContactData(text: string): boolean {
  return extractContact(text) !== null || phone.test(text);
}

const contactWords = /контакт|связат|телефон|почт[ауеы]|написать|telegram|e-?mail|\b(?:contact|reach|phone)\b/iu;
const questionWords = /вопрос|спрос|узна|расскаж|навык|опыт|технолог|\b(?:question|ask|what|skills?|experience|technolog\w*)\b/iu;
const jobWords = /работ[аыу]|предлаг|проект|задач|ваканси|нужно сделать|\b(?:job|offer|project|task|vacancy|hire)\b/iu;
const jobOffer = /предлага(?:ю|ем)|ищ(?:у|ем)\s+(?:исполнител|разработчик|сотрудник)|нужно\s+(?:сделать|разработать|написать|создать)|\b(?:we need to|we need a|looking to hire|we are hiring|i have a task|i want to offer)\b/iu;

/** Выделяет явное предложение работы внутри открытой ветки вопросов. */
export function isJobOffer(text: string): boolean {
  return jobOffer.test(text);
}

/** Выделяет вопрос о навыках, когда посетитель вместо описания меняет тему. */
export function isSkillQuestion(text: string): boolean {
  return questionWords.test(text) && /[?？]|^(?:расскаж|како[йея]|какие|what|which|tell me|do you|does alexander)/iu.test(text);
}

/** Распознаёт явную просьбу связаться независимо от текущего шага. */
export function isContactRequest(text: string): boolean {
  const message = normalize(text);
  return /остав(?:ить|лю|им) (?:(?:вам|свои|мои) )?контакт|свяжитесь со мной|напишите мне|\b(?:leave my contacts|contact me|reach me|get in touch with me)\b/u.test(message)
    || /^(?:(?:а|и) )?как (?:(?:мне|нам|можно) )?связаться(?: с (?:александром|ним|вами))?[?!.]*$/u.test(message)
    || /^how (?:can|could|do) (?:i|we) (?:contact|reach|get in touch with) (?:alexander|him|you)[?!.]*$/u.test(message);
}

type RouteContext = Pick<ChatSession, 'branch' | 'step'>;

/** Подбирает маршрут без модели для узнаваемых запросов и ответов на текущем шаге. */
export function routeLocally(text: string, context: RouteContext): ActiveBranch | 'continue' | 'clarify' {
  if (extractContact(text) || isContactRequest(text)) return 'contacts';
  if (context.branch === 'job' && context.step === 'need_details') {
    const { budget, deadline } = extractDetails(text);
    if (budget || deadline) return 'continue';
  }
  if (isSkillQuestion(text)) return 'questions';
  if (isJobOffer(text)) return 'job';
  if (questionWords.test(text)) return 'questions';
  if (jobWords.test(text)) return 'job';
  if (context.branch === 'job' && context.step === 'need_task'
    && /^(?:нуж(?:ен|на|но|ны)|треб(?:уется|уются)|сделать|разработать|написать|создать|build|design|develop|create|implement)(?=\s|$)/iu.test(text.trim())) return 'continue';
  if (contactWords.test(text)) return 'contacts';
  return 'clarify';
}

/** Узнаёт короткое предложение без описания результата, чтобы сначала попросить задачу. */
export function isBareJobOffer(text: string): boolean {
  const value = normalize(text).replace(/[.!?]+$/u, '');
  return /^(?:(?:я )?(?:(?:хочу|хотел(?:а)? бы) )?предлож(?:ить|у|аю) (?:вам )?(?:работу|проект|задачу|вакансию)|(?:у меня )?есть (?:работа|проект|задача|вакансия)(?: для вас)?|работа|проект|вакансия|job|(?:i (?:want to|would like to) )?offer (?:you )?(?:a )?(?:job|project|task)|(?:i|we) have (?:a )?(?:job|project|task)(?: for you)?)$/iu.test(value);
}

/** Без модели распознаёт типичные описания веб-задач и работ из других областей. */
function classifyJobArea(task: string): Analysis['area'] {
  const native = /десктоп|настольн\p{L}* приложени|встраиваем\p{L}* систем|прошивк|драйвер|\b(?:desktop|embedded|firmware|device drivers?)\b/iu;
  const web = /веб|вёрстк|верстк|сайт|браузер|фронтенд|бэкенд|админк|лендинг|интернет-магазин|бот(?:а|ов)?(?=[\s.!?,]|$)|\b(?:web\w*|frontend|backend|browser|api|bot|landing page|react|angular|vue|svelte|rails|django|fastify|laravel|php|next\.js|node\.js)\b/iu;
  const other = /аналитик|анализ\s+данн|отч[её]т\s+по\s+данн|прогноз|вентиляц|(?:^|\s)(?:си|c)\s*\+\+|\b(?:analyst|data analysis|forecast\w*|ventilation)\b/iu;
  if (native.test(task)) return 'unrelated';
  if (web.test(task)) return 'related';
  return other.test(task) ? 'unrelated' : 'unclear';
}

/** Извлекает суммы и длительность, сохраняя свободный комментарий в ветке job отдельно. */
export function extractDetails(text: string): { budget: string | null; deadline: string | null } {
  const budget = text.match(/(?:[$€₽]|\b(?:usd|eur|rub)\b)\s*\d+(?:[ .,\u00a0]\d+)*(?:\s*k\b)?|\d+(?:[ .,\u00a0]\d+)*(?:\s*(?:тыс\.?|k))?\s*(?:₽|руб(?:лей|ля|\.)?|\$|€|usd\b|eur\b|rub\b)/iu)?.[0]?.trim() ?? null;
  const deadline = text.match(/\d{4}-\d{2}-\d{2}|\d{1,2}[./]\d{1,2}(?:[./]\d{2,4})?|\d+\s*(?:рабочих\s+)?(?:дн(?:я|ей)|день|недел[яьи]|месяц(?:а|ев)?|час(?:а|ов)?|days?\b|weeks?\b|months?\b|hours?\b)/iu)?.[0] ?? null;
  return { budget, deadline };
}

const stopWords = new Set(normalize(
  'резюме ключевые слова навыки технологии опыт работа работал проект проекты задача задачи разработка разработчик помощью занимался делал создание требуется нужен нужно русский английский образование время результат компания сайты сайт это для над при учебное вымышленный пример практики включая числе сделать создал resume skills technologies experience work project projects task developer development worked built using with from this that have and for the are our need website application example sample including',
).split(' '));

/** Берёт термины из резюме, пропуская названия разделов и общеупотребительные слова. */
function terms(text: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const value of redactContacts(text).match(/[\p{L}][\p{L}\p{N}.+#-]{1,}/gu) ?? []) {
    const name = value.replace(/[.-]+$/u, '');
    const key = name.toLowerCase();
    if (key.length < 2 || key === 'redacted' || stopWords.has(key) || found.has(key)) continue;
    found.set(key, name);
  }
  return found;
}

const skillLabel = /^(?:ключевые слова|навыки|компетенции|стек|технологии|keywords|skills|competencies|tech stack|technologies)$/iu;
const technicalName = /^(?:html|css|javascript|typescript|react|vue|angular|redux|effector|vite|node\.js|fastify|python|django|fastapi|java|kotlin|swift|sql|postgresql|postgres|mysql|sqlite|redis|mongodb|docker|kubernetes|rest|graphql|api|git|ci\/cd|figma|webpack|playwright|linux|aws|azure|go|rust|php|c\+\+|c#)$/iu;

/** Берёт явный список навыков из раздела Markdown или строки вида «Навыки — …». */
function listedSkills(resume: string): Map<string, string> {
  const skills: string[] = [];
  let inSkills = false;
  for (const line of resume.split(/\r?\n/u)) {
    const heading = line.trim().match(/^#{1,6}\s+(.+)$/u);
    if (heading) {
      inSkills = skillLabel.test(heading[1].trim());
      continue;
    }
    if (inSkills) skills.push(line);
    const field = line.trim().match(/^(?:[-*]\s+)?([^:—]+)\s*[:—]\s*(.+)$/u);
    if (field && skillLabel.test(field[1].trim())) skills.push(field[2]);
  }
  return terms(skills.join(' '));
}

export type StubTask =
  | { kind: 'route'; text: string; lang: Lang; context: RouteContext }
  | { kind: 'answer_question'; question: string; resume: string; lang: Lang }
  | { kind: 'analyze_job'; task: string; lang: Lang }
  | { kind: 'extract_contact'; text: string }
  | { kind: 'extract_details'; text: string };

export const zeroUsage = { apiCalls: 0, inputTokens: 0, outputTokens: 0 };

/** Выполняет короткий локальный анализ. Текст результата имеет тот же JSON-формат, что результат модели. */
export function stub(task: StubTask): { text: string; usage: typeof zeroUsage } {
  const result = (value: object) => ({ text: JSON.stringify(value), usage: { ...zeroUsage } });
  switch (task.kind) {
    case 'route':
      return result({ branch: routeLocally(task.text, task.context) });
    case 'extract_contact':
      return result({ contact: extractContact(task.text) });
    case 'extract_details':
      return result(extractDetails(task.text));
    case 'answer_question': {
      const phrases = copy[task.lang];
      // Для ответа используем явный список навыков и узнаваемые названия из текста резюме.
      const list = [...new Map([
        ...[...terms(task.resume)].filter(([, value]) => technicalName.test(value)),
        ...listedSkills(task.resume),
      ]).values()].slice(0, 8);
      const topic = /технолог|инструмент|стек|technolog|tools?|stack/iu.test(task.question) ? phrases.questionTech
        : /опыт|работал|experience|worked/iu.test(task.question) ? phrases.questionExperience
          : /навык|уме[ею]|компетенц|skills?|competenc/iu.test(task.question) ? phrases.questionSkills : '';
      return result({ answer: topic && list.length ? topic + ' — ' + list.join(', ') + '.' : phrases.questionLimit });
    }
    case 'analyze_job': {
      const area = classifyJobArea(task.task);
      const { jobMatch, jobMismatch, jobUnclear } = copy[task.lang];
      return result({ area, reply: { related: jobMatch, unrelated: jobMismatch, unclear: jobUnclear }[area] });
    }
  }
}

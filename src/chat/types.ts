export type Lang = 'ru' | 'en';
export type ActiveBranch = 'questions' | 'job' | 'contacts';
export type Branch = 'router' | ActiveBranch | 'closing';

export type MessageAttachment = { name: string; delivery?: 'telegram' | 'stored' };
export type MessageLink = { label: string; href: string };
export type PublicContacts = { email?: string; telegram?: string };
export type Message = {
  role: 'agent' | 'visitor';
  text: string;
  at: number;
  attachment?: MessageAttachment;
  links?: MessageLink[];
};
export type Question = { text: string; answer: string };
export type Analysis = { area: 'related' | 'unrelated' | 'unclear'; reply: string };

export type UsageDelta = { apiCalls: number; inputTokens: number; outputTokens: number };
export type Usage = UsageDelta & { lastCallAt: number; degraded: boolean };

// Только ChatSession сохраняется между ходами. Субграфы работают со своими проекциями.
export type ChatSession = {
  id: string;
  branch: Branch;
  step: string;
  lang: Lang;
  messages: Message[];
  userInput: Partial<{ task: string; comment: string; contact: string; question: string }>;
  jobAnalysis: Analysis | null;
  questions: Question[];
  questionCount: number;
  unclearTurns: number;
  usage: Usage;
  createdAt: number;
  updatedAt: number;
  closed: boolean;
};

export type QuickReply = { branch: ActiveBranch; label: string; text: string };

// Публичный ответ содержит данные, которые нужны интерфейсу.
export type ChatView = {
  lang: Lang;
  branch: Branch;
  messages: Message[];
  quickReplies: QuickReply[];
  closed: boolean;
  newSession?: boolean;
  telegramAttachments?: boolean;
};

export const MAX_MESSAGE_LENGTH = 4000;
export { MAX_ATTACHMENT_SIZE } from './file-policy.ts';
export const MAX_UNCLEAR_TURNS = 2;

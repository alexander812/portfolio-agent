import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useUnit } from 'effector-react';
import { copy, quickReplies } from '../src/chat/copy.ts';
import { MAX_ATTACHMENT_SIZE, MAX_MESSAGE_LENGTH } from '../src/chat/types.ts';
import type { Message } from '../src/chat/types.ts';
import {
  $attachment, $busy, $draft, $error, $lang, $pendingMessage, $session,
  attachmentChanged, chatOpened, draftChanged, languageChanged, messageRequested,
} from './model.ts';

const ui = {
  ru: {
    title: 'Ассистент Александра', caption: 'Профессиональный опыт и предложения о работе',
    chat: 'Переписка', you: 'Вы', assistant: 'Ассистент',
    language: 'Язык интерфейса', message: 'Сообщение', placeholder: 'Напишите сообщение…',
    send: 'Отправить', waiting: 'Ассистент пишет ответ…', opening: 'Загружаем чат…',
    attach: 'Прикрепить файл', remove: 'Удалить вложение', file: 'Файл', describe: 'Опишите задачу текстом…',
    retry: 'Открыть чат', error: 'Не удалось связаться с сервером. Попробуйте ещё раз.',
    actions: 'Быстрые действия',
  },
  en: {
    title: 'Alexander’s assistant', caption: 'Professional experience and work opportunities',
    chat: 'Conversation', you: 'You', assistant: 'Assistant',
    language: 'Interface language', message: 'Message', placeholder: 'Write a message…',
    send: 'Send', waiting: 'The assistant is writing a reply…', opening: 'Loading the chat…',
    attach: 'Attach a file', remove: 'Remove attachment', file: 'File', describe: 'Describe the task in the chat…',
    retry: 'Open chat', error: 'The server could not be reached. Please try again.',
    actions: 'Quick actions',
  },
} as const;

/** Показывает реплику, имя вложения и публичные ссылки из ответа ассистента. */
function ChatMessage({ message, sender, file }: { message: Message; sender: string; file: string }) {
  return (
    <article className={'message ' + message.role}>
      <p className="sender">{sender}</p>
      <div className="bubble">
        {message.text && <div>{message.text}</div>}
        {message.attachment && <div className="message-file">{file} · {message.attachment.name}</div>}
        {message.links && (
          <ul className="message-links">
            {message.links.map(link => <li key={link.href}><a href={link.href} target="_blank" rel="noopener noreferrer">{link.label}</a></li>)}
          </ul>
        )}
      </div>
    </article>
  );
}

/** Показывает историю, отправляемую реплику и индикатор ожидания ответа. */
export function Chat() {
  const { session, lang, draft, busy, error, attachment, pending, changeDraft, changeAttachment, changeLanguage, open, send } = useUnit({
    session: $session, lang: $lang, draft: $draft, busy: $busy, error: $error, attachment: $attachment, pending: $pendingMessage,
    changeDraft: draftChanged, changeAttachment: attachmentChanged, changeLanguage: languageChanged, open: chatOpened, send: messageRequested,
  });

  const log = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [fileError, setFileError] = useState<'attachmentTooLarge' | 'invalidAttachment' | null>(null);
  const text = ui[lang];
  const isIntro = Boolean(session && !session.messages.some(message => message.role === 'visitor'));
  const disabled = !session || busy || Boolean(error?.expired);

  // Язык переключателя определяет приветствие и быстрые команды до первой реплики.
  const actions = isIntro ? quickReplies[lang] : session?.quickReplies ?? [];

  useEffect(() => {
    document.documentElement.lang = lang;
    document.title = text.title;
  }, [lang, text.title]);

  // Эффект срабатывает до отрисовки кадра и держит последнюю реплику в области просмотра.
  useLayoutEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [session, pending]);

  return (
    <section className="chat" aria-labelledby="chat-title">
      <header className="chat-header">
        <div>
          <h1 id="chat-title">{text.title}</h1>
          <p>{text.caption}</p>
        </div>
        {isIntro && (
          <div className="languages" aria-label={text.language}>
            <button type="button" aria-pressed={lang === 'ru'} disabled={busy} onClick={() => changeLanguage('ru')}>RU</button>
            <button type="button" aria-pressed={lang === 'en'} disabled={busy} onClick={() => changeLanguage('en')}>EN</button>
          </div>
        )}
      </header>

      <div ref={log} className="messages" role="log" aria-label={text.chat}>
        {session?.messages.map((message, index) => (
          <ChatMessage key={message.at + '-' + index} message={isIntro && index === 0 ? { ...message, text: copy[lang].greeting } : message}
            sender={message.role === 'agent' ? text.assistant : text.you} file={text.file} />
        ))}
        {pending && <ChatMessage message={pending} sender={text.you} file={text.file} />}
        {pending && (
          <p className="typing">
            <span className="typing-dots" aria-hidden="true"><i /><i /><i /></span>
            {text.waiting}
          </p>
        )}
      </div>

      <div className="entry">
        {actions.length > 0 && (
          <div className="actions" aria-label={text.actions}>
            {actions.map(action => (
              <button key={action.branch} type="button" disabled={disabled}
                onClick={() => send({ text: action.text, clearDraft: false })}>
                {action.label}
              </button>
            ))}
          </div>
        )}

        <p className={error ? 'status error' : 'status'} role="status">
          {error ? error.text || text.error : busy && !session ? text.opening : ''}
        </p>

        {(!session || error?.expired) && !busy ? (
          <button type="button" className="primary" onClick={() => open()}>{text.retry}</button>
        ) : (
          <form className="composer" onSubmit={event => {
            event.preventDefault();
            setFileError(null);
            send({ text: draft, attachment: attachment ?? undefined, clearDraft: true });
          }}>
            <textarea aria-label={text.message} rows={2} maxLength={MAX_MESSAGE_LENGTH}
              placeholder={attachment ? text.describe : text.placeholder} value={draft} disabled={disabled}
              onChange={event => changeDraft(event.target.value)}
              onKeyDown={event => {
                // Shift+Enter оставляет перенос строки, а обычный Enter отправляет текущую форму.
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }} />
            <div className="composer-tools">
              <input ref={picker} type="file" hidden disabled={disabled} onChange={event => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                if (!file) return;
                if (!file.size || file.size > MAX_ATTACHMENT_SIZE) {
                  setFileError(file.size ? 'attachmentTooLarge' : 'invalidAttachment');
                  return;
                }
                setFileError(null);
                changeAttachment(file);
              }} />
              <button type="button" className="attach" disabled={disabled} onClick={() => picker.current?.click()}>{text.attach}</button>
              <button type="submit" className="primary" disabled={disabled || (!draft.trim() && !attachment)}>{text.send}</button>
            </div>
            {fileError && <p className="status error" role="alert">{copy[lang][fileError]}</p>}
            {attachment && (
              <div className="attachment">
                <span>{attachment.name}</span>
                <button type="button" className="attach" disabled={disabled} onClick={() => {
                  changeAttachment(null);
                  setFileError(null);
                }}>{text.remove}</button>
              </div>
            )}
          </form>
        )}
      </div>
    </section>
  );
}

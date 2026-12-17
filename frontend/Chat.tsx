import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useUnit } from 'effector-react';
import { copy, quickReplies } from '../src/chat/copy.ts';
import { ATTACHMENT_ACCEPT, attachmentProblem } from '../src/chat/file-policy.ts';
import { MAX_MESSAGE_LENGTH } from '../src/chat/types.ts';
import type { Message } from '../src/chat/types.ts';
import {
  $attachment, $busy, $draft, $error, $lang, $latestReplyIndex, $pendingMessage, $session,
  attachmentChanged, chatOpened, draftChanged, languageChanged, messageRequested,
} from './model.ts';

const ui = {
  ru: {
    title: 'Ассистент Александра', caption: 'Профессиональный опыт и предложения о работе',
    chat: 'Переписка', you: 'Вы', assistant: 'Ассистент',
    language: 'Язык интерфейса', message: 'Сообщение', placeholder: 'Напишите сообщение…',
    send: 'Отправить', waiting: 'Ассистент пишет ответ…', opening: 'Загружаем чат…',
    attach: 'Прикрепить файл', remove: 'Удалить вложение', file: 'Файл', describe: 'Опишите задачу текстом…',
    telegramConsent: 'Передать файл Александру в Telegram. Если отправка не удастся, файл сохранится на сервере.',
    telegram: 'Передано Александру в Telegram', stored: 'Сохранено на сервере чата',
    retry: 'Открыть чат', error: 'Не удалось связаться с сервером. Попробуйте ещё раз.',
    actions: 'Быстрые действия',
  },
  en: {
    title: 'Alexander’s assistant', caption: 'Professional experience and work opportunities',
    chat: 'Conversation', you: 'You', assistant: 'Assistant',
    language: 'Interface language', message: 'Message', placeholder: 'Write a message…',
    send: 'Send', waiting: 'The assistant is writing a reply…', opening: 'Loading the chat…',
    attach: 'Attach a file', remove: 'Remove attachment', file: 'File', describe: 'Describe the task in the chat…',
    telegramConsent: 'Send the file to Alexander in Telegram. If delivery fails, the file will be stored on the server.',
    telegram: 'Sent to Alexander in Telegram', stored: 'Stored on the chat server',
    retry: 'Open chat', error: 'The server could not be reached. Please try again.',
    actions: 'Quick actions',
  },
} as const;

function AnimatedReply({ text, onProgress }: { text: string; onProgress: () => void }) {
  const characters = useMemo(() => Array.from(text), [text]);
  const [visible, setVisible] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches ? characters.length : 0);

  useEffect(() => {
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    if (motion.matches) return;
    const duration = Math.max(280, Math.min(2200, characters.length * 17));
    let start: number | undefined;
    let frame: number;
    const tick = (now: number) => {
      start ??= now;
      const count = Math.min(characters.length, 1 + Math.floor(characters.length * (now - start) / duration));
      setVisible(count);
      if (count < characters.length) frame = requestAnimationFrame(tick);
    };
    const motionChanged = () => {
      if (!motion.matches) return;
      cancelAnimationFrame(frame);
      setVisible(characters.length);
    };
    frame = requestAnimationFrame(tick);
    motion.addEventListener('change', motionChanged);
    return () => {
      cancelAnimationFrame(frame);
      motion.removeEventListener('change', motionChanged);
    };
  }, [characters]);

  useLayoutEffect(onProgress, [onProgress, visible]);

  return <div>
    <span className="screen-reader-text">{text}</span>
    <span aria-hidden="true" className={visible < characters.length ? 'reply-cursor' : undefined}>
      {characters.slice(0, visible).join('')}
    </span>
  </div>;
}

/** Показывает реплику, имя вложения и публичные ссылки из ответа ассистента. */
function ChatMessage({ message, sender, labels, animate }: {
  message: Message; sender: string; labels: (typeof ui)[keyof typeof ui]; animate?: () => void;
}) {
  return (
    <article className={'message ' + message.role}>
      <p className="sender"><span className="terminal-prompt" aria-hidden="true">{message.role === 'visitor' ? '$ ' : '› '}</span>{sender}</p>
      <div className="bubble">
        {message.text && (animate ? <AnimatedReply text={message.text} onProgress={animate} /> : <div>{message.text}</div>)}
        {message.attachment && <div className="message-file">
          {labels.file} · {message.attachment.name}
          {message.attachment.delivery && <div>{labels[message.attachment.delivery]}</div>}
        </div>}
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
  const { session, lang, draft, busy, error, attachment, pending, latestReplyIndex, changeDraft, changeAttachment, changeLanguage, open, send } = useUnit({
    session: $session, lang: $lang, draft: $draft, busy: $busy, error: $error, attachment: $attachment, pending: $pendingMessage,
    latestReplyIndex: $latestReplyIndex,
    changeDraft: draftChanged, changeAttachment: attachmentChanged, changeLanguage: languageChanged, open: chatOpened, send: messageRequested,
  });

  const log = useRef<HTMLDivElement>(null);
  const followOutput = useRef(true);
  const picker = useRef<HTMLInputElement>(null);
  const [fileError, setFileError] = useState<'attachmentTooLarge' | 'invalidAttachment' | null>(null);
  const [sendToTelegram, setSendToTelegram] = useState(false);
  const text = ui[lang];
  const isIntro = Boolean(session && !session.messages.some(message => message.role === 'visitor'));
  const disabled = !session || busy || Boolean(error?.expired);
  const terminal = document.documentElement.dataset.embed === 'portfolio';

  // Язык переключателя определяет приветствие и быстрые команды до первой реплики.
  const actions = isIntro ? quickReplies[lang] : session?.quickReplies ?? [];

  useEffect(() => {
    document.documentElement.lang = lang;
    document.title = text.title;
  }, [lang, text.title]);

  // Эффект срабатывает до отрисовки кадра и держит последнюю реплику в области просмотра.
  const scrollToReply = useCallback(() => {
    if (followOutput.current && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, []);
  useLayoutEffect(scrollToReply, [scrollToReply, session, pending]);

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

      <div ref={log} className="messages" role="log" aria-label={text.chat} onScroll={event => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
        followOutput.current = scrollHeight - scrollTop - clientHeight < 28;
      }}>
        {session?.messages.map((message, index) => (
          <ChatMessage key={message.at + '-' + index} message={isIntro && index === 0 ? { ...message, text: copy[lang].greeting } : message}
            sender={message.role === 'agent' ? text.assistant : text.you} labels={text}
            animate={terminal && index === latestReplyIndex ? scrollToReply : undefined} />
        ))}
        {pending && <ChatMessage message={pending} sender={text.you} labels={text} />}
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
            send({ text: draft, attachment: attachment ?? undefined, clearDraft: true,
              sendToTelegram: Boolean(attachment && session?.telegramAttachments && sendToTelegram) });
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
              <input ref={picker} type="file" accept={ATTACHMENT_ACCEPT} hidden disabled={disabled} onChange={event => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                if (!file) return;
                const problem = attachmentProblem(file.name, file.type, file.size);
                if (problem) {
                  setFileError(problem);
                  return;
                }
                setFileError(null);
                setSendToTelegram(false);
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
                  setSendToTelegram(false);
                }}>{text.remove}</button>
              </div>
            )}
            {attachment && session?.telegramAttachments && (
              <label className="attachment-delivery">
                <input type="checkbox" checked={sendToTelegram} disabled={disabled} onChange={event => setSendToTelegram(event.target.checked)} />
                {text.telegramConsent}
              </label>
            )}
          </form>
        )}
      </div>
    </section>
  );
}

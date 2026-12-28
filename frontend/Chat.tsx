import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { UIEvent } from 'react';
import { useUnit } from 'effector-react';
import { copy, quickReplies } from '../src/chat/copy.ts';
import { ATTACHMENT_ACCEPT, attachmentProblem } from '../src/chat/file-policy.ts';
import { MAX_MESSAGE_LENGTH } from '../src/chat/types.ts';
import type { Message } from '../src/chat/types.ts';
import { ComposerInput } from './ComposerInput.tsx';
import {
  $attachment, $busy, $draft, $error, $lang, $latestReplyIndex, $pendingMessage, $session,
  attachmentChanged, chatOpened, draftChanged, languageChanged, messageRequested,
} from './model.ts';

const ui = {
  ru: {
    title: 'Ассистент Александра', caption: 'Профессиональный опыт и предложения о работе',
    chat: 'Переписка', you: 'Вы', user: 'Пользователь', assistant: 'Ассистент',
    language: 'Язык интерфейса', message: 'Сообщение', placeholder: 'Напишите сообщение…',
    send: 'Отправить', waiting: 'Ассистент пишет ответ…', opening: 'Загружаем чат…',
    attach: 'Прикрепить файл', remove: 'Удалить вложение', file: 'Файл', describe: 'Опишите задачу текстом…',
    telegramConsent: 'Передать файл Александру в Telegram. Если отправка не удастся, файл сохранится на сервере.',
    telegram: 'Передано Александру в Telegram', stored: 'Сохранено на сервере чата',
    retry: 'Открыть чат', error: 'Не удалось связаться с сервером. Попробуйте ещё раз.',
    actions: 'Быстрые действия', newline: 'новая строка', input: 'Введите текст…',
    greeting: 'Здравствуйте! Я ассистент Александра. Могу обсудить с вами профессиональный опыт, помочь передать ваше предложение или контакты для связи. Вы можете написать свой вопрос или выбрать один из вариантов ниже.',
  },
  en: {
    title: 'Alexander’s assistant', caption: 'Professional experience and work opportunities',
    chat: 'Conversation', you: 'You', user: 'User', assistant: 'Assistant',
    language: 'Interface language', message: 'Message', placeholder: 'Write a message…',
    send: 'Send', waiting: 'The assistant is writing a reply…', opening: 'Loading the chat…',
    attach: 'Attach a file', remove: 'Remove attachment', file: 'File', describe: 'Describe the task in the chat…',
    telegramConsent: 'Send the file to Alexander in Telegram. If delivery fails, the file will be stored on the server.',
    telegram: 'Sent to Alexander in Telegram', stored: 'Stored on the chat server',
    retry: 'Open chat', error: 'The server could not be reached. Please try again.',
    actions: 'Quick actions', newline: 'new line', input: 'Type a message…',
    greeting: 'Hello! I’m Alexander’s assistant. I can talk about his professional experience or help pass along your proposal or contact details. Type a question or choose an option below.',
  },
} as const;

const assistantPrompt = 'aleksandr@assistant:~$';
const visitorPrompt = 'user@portfolio:~$';
type ReplyAnimation = { onProgress: () => void; onComplete: () => void };

function AnimatedReply({ text, onProgress, onComplete }: { text: string } & ReplyAnimation) {
  const characters = useMemo(() => Array.from(text), [text]);
  const revealTimes = useMemo(() => {
    let elapsed = 0;
    return characters.map((character, index) => {
      const revealAt = elapsed;
      const endOfWord = /\s/u.test(characters[index + 1] ?? '');
      if (character === '\n') elapsed += 280;
      else if (endOfWord && /[.!?…]/u.test(character)) elapsed += 220;
      else if (endOfWord && /[,;:—]/u.test(character)) elapsed += 115;
      else if (/\s/u.test(character)) elapsed += 48;
      else elapsed += 18 + (index * 7) % 13;
      return revealAt;
    });
  }, [characters]);
  const [visible, setVisible] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches ? characters.length : 0);

  useEffect(() => {
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    if (motion.matches) return;
    const speed = Math.max(1, (revealTimes.at(-1) ?? 0) / 11_000);
    let start: number | undefined;
    let frame: number;
    let count = 0;
    const tick = (now: number) => {
      start ??= now;
      const elapsed = (now - start) * speed;
      const previous = count;
      while (count < revealTimes.length && revealTimes[count] <= elapsed) count++;
      if (count !== previous) setVisible(count);
      if (count < revealTimes.length) frame = requestAnimationFrame(tick);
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
  }, [characters, revealTimes]);

  const complete = visible >= characters.length;
  useLayoutEffect(() => {
    onProgress();
    if (complete) onComplete();
  }, [complete, onComplete, onProgress, visible]);

  return <span>
    <span className="screen-reader-text">{text}</span>
    <span aria-hidden="true" className={complete ? undefined : 'reply-cursor'}>
      {characters.slice(0, visible).join('')}
    </span>
  </span>;
}

/** Показывает реплику, имя вложения и публичные ссылки из ответа ассистента. */
function ChatMessage({ message, labels, terminal, animation }: {
  message: Message; labels: (typeof ui)[keyof typeof ui]; terminal: boolean; animation?: ReplyAnimation;
}) {
  const isAssistant = message.role === 'agent';
  const sender = isAssistant ? labels.assistant : terminal ? labels.user : labels.you;
  return (
    <article className={'message ' + message.role}>
      {!terminal && <p className="sender">{sender}</p>}
      <div className="bubble">
        {terminal && <>
          <span className="screen-reader-text">{sender}{' '}</span>
          <code className="shell-prompt" aria-hidden="true">{isAssistant ? assistantPrompt : visitorPrompt}</code>{' '}
        </>}
        {message.text && (animation ? <AnimatedReply text={message.text} {...animation} /> : <span>{message.text}</span>)}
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

  const historyScroll = useRef<HTMLDivElement>(null);
  const terminalScroll = useRef<HTMLElement>(null);
  const entry = useRef<HTMLDivElement>(null);
  const followOutput = useRef(true);
  const picker = useRef<HTMLInputElement>(null);
  const [fileError, setFileError] = useState<'attachmentTooLarge' | 'invalidAttachment' | null>(null);
  const [sendToTelegram, setSendToTelegram] = useState(false);
  const [finishedReply, setFinishedReply] = useState<string>();
  const text = ui[lang];
  const isIntro = Boolean(session && !session.messages.some(message => message.role === 'visitor'));
  const disabled = !session || busy || Boolean(error?.expired);
  const terminal = document.documentElement.dataset.embed === 'portfolio';
  const canSend = Boolean(draft.trim() || attachment);
  const animatedMessage = terminal ? session?.messages[latestReplyIndex] : undefined;
  const replyKey = animatedMessage?.text ? animatedMessage.at + '-' + latestReplyIndex : undefined;
  const showComposer = !terminal || (!disabled && (replyKey === undefined || finishedReply === replyKey));
  const scrollPort = terminal ? terminalScroll : historyScroll;

  // Язык переключателя определяет приветствие и быстрые команды до первой реплики.
  const actions = isIntro ? quickReplies[lang] : session?.quickReplies ?? [];
  const attachButton = (
    <button type="button" className="attach" disabled={disabled} onClick={() => picker.current?.click()}>
      {terminal && <span aria-hidden="true">[+]</span>} {text.attach}
    </button>
  );
  const actionButtons = (terminal || actions.length > 0) && (
    <div className="actions" aria-label={text.actions}>
      {actions.map(action => (
        <button key={action.branch} type="button" disabled={disabled}
          onClick={() => send({ text: action.text, clearDraft: false })}>
          {terminal && <span aria-hidden="true">[</span>}
          {quickReplies[lang].find(({ branch }) => branch === action.branch)?.label ?? action.label}
          {terminal && <span aria-hidden="true">]</span>}
        </button>
      ))}
      {terminal && attachButton}
    </div>
  );

  useEffect(() => {
    document.documentElement.lang = lang;
    document.title = text.title;
  }, [lang, text.title]);

  // Эффект срабатывает до отрисовки кадра и держит последнюю реплику в области просмотра.
  const scrollToReply = useCallback(() => {
    const port = scrollPort.current;
    if (followOutput.current && port) port.scrollTop = port.scrollHeight;
  }, [scrollPort]);
  const finishReply = useCallback(() => setFinishedReply(replyKey), [replyKey]);
  useLayoutEffect(scrollToReply, [scrollToReply, session, pending, showComposer]);
  // Перенос строк в поле ввода и поворот экрана меняют высоту истории.
  useLayoutEffect(() => {
    if (!terminal || !terminalScroll.current || !entry.current) return;
    const observer = new ResizeObserver(scrollToReply);
    observer.observe(terminalScroll.current);
    observer.observe(entry.current);
    return () => observer.disconnect();
  }, [terminal, scrollToReply]);

  const trackScroll = (event: UIEvent<HTMLElement>) => {
    const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
    followOutput.current = scrollHeight - scrollTop - clientHeight < 28;
  };

  return <>
    <section className="chat" aria-label={terminal ? text.title : undefined} aria-labelledby={terminal ? undefined : 'chat-title'}
      ref={terminal ? terminalScroll : undefined} onScroll={terminal ? trackScroll : undefined}>
      {!terminal && (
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
      )}

      <div ref={historyScroll} className="messages" role="log" aria-label={text.chat}
        onScroll={terminal ? undefined : trackScroll}>
        {session?.messages.map((message, index) => {
          const isGreeting = index === 0 && message.role === 'agent';
          const greeting = terminal ? text.greeting : copy[lang].greeting;
          const key = message.at + '-' + index;
          return <ChatMessage key={key}
            message={isGreeting && (terminal || isIntro) ? { ...message, text: greeting } : message}
            labels={text} terminal={terminal}
            animation={key === replyKey ? { onProgress: scrollToReply, onComplete: finishReply } : undefined} />;
        })}
        {pending && <ChatMessage message={pending} labels={text} terminal={terminal} />}
        {pending && (
          <p className={terminal ? 'typing terminal-typing' : 'typing'}>
            {terminal && <code className="shell-prompt" aria-hidden="true">{assistantPrompt}</code>}
            <span className={terminal ? 'typing-blocks' : 'typing-dots'} aria-hidden="true"><i /><i /><i /></span>
            <span className={terminal ? 'screen-reader-text' : undefined}>{text.waiting}</span>
          </p>
        )}
      </div>

      <div ref={entry} className="entry">
        {!terminal && actionButtons}

        <p className={error ? 'status error' : 'status'} role="status">
          {error ? error.text || text.error : busy && !session ? text.opening : ''}
        </p>

        {(!session || error?.expired) && !busy ? (
          <button type="button" className="primary" onClick={() => open()}>{text.retry}</button>
        ) : showComposer && (
          <form className="composer" onSubmit={event => {
            event.preventDefault();
            setFileError(null);
            send({ text: draft, attachment: attachment ?? undefined, clearDraft: true,
              sendToTelegram: Boolean(attachment && session?.telegramAttachments && sendToTelegram) });
          }}>
            <div className="composer-row">
              {terminal && <code className="shell-prompt input-prompt" aria-hidden="true">{visitorPrompt}</code>}
              <ComposerInput terminal={terminal} aria-label={text.message} rows={terminal ? 1 : 2}
                enterKeyHint={terminal ? 'send' : undefined}
                maxLength={MAX_MESSAGE_LENGTH} placeholder={attachment ? text.describe : terminal ? text.input : text.placeholder}
                value={draft} disabled={disabled} onChange={event => changeDraft(event.target.value)}
                onKeyDown={event => {
                  // Shift+Enter оставляет перенос строки, а обычный Enter отправляет текущую форму.
                  if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    event.currentTarget.form?.requestSubmit();
                  }
                }} />
            </div>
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
              if (terminal) event.currentTarget.form?.querySelector('textarea')?.focus({ preventScroll: true });
            }} />
            {terminal ? actionButtons : (
              <div className="composer-tools">
                {attachButton}
                <button type="submit" className="primary" disabled={disabled || !canSend}>{text.send}</button>
              </div>
            )}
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
    {terminal && (
      <footer className="key-hints">
        <span><kbd>Enter</kbd> — {text.send.toLowerCase()}</span>
        <span><kbd>Shift + Enter</kbd> — {text.newline}</span>
      </footer>
    )}
  </>;
}

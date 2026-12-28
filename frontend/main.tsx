import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { chatOpened, languageChanged } from './model.ts';
import './style.css';

const root = document.getElementById('root');
if (!root) throw new Error('Контейнер приложения не найден.');

const options = new URLSearchParams(location.search);
const language = options.get('lang');
if (language === 'ru' || language === 'en') languageChanged(language);

const embedded = options.get('embed') === '1' && window.parent !== window;
const parentOrigin = embedded && document.referrer ? new URL(document.referrer).origin : undefined;
if (embedded) document.documentElement.dataset.embed = 'portfolio';

if (parentOrigin) {
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') window.parent.postMessage('portfolio-chat:close', parentOrigin);
  });
  window.addEventListener('message', event => {
    if (event.origin === parentOrigin && event.source === window.parent && event.data === 'portfolio-chat:focus') {
      document.querySelector<HTMLTextAreaElement>('.composer textarea')?.focus({ preventScroll: true });
    }
  });
}

// React монтирует экран, а одно стартовое событие Effector загружает историю.
createRoot(root).render(<StrictMode><App /></StrictMode>);
chatOpened();
if (parentOrigin) window.parent.postMessage('portfolio-chat:ready', parentOrigin);

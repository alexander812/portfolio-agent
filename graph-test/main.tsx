import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { GraphTest } from './GraphTest.tsx';

// Это точка входа страницы тестового графа.
const element = document.getElementById('root');
if (!element) throw new Error('На странице отсутствует контейнер графа.');
createRoot(element).render(<StrictMode><GraphTest /></StrictMode>);

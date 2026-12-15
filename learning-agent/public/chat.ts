// Эти импорты связывают клиент с контрактами API. При сборке TypeScript-типы удаляются.
import type { ChatAction } from '../agent.ts';
import type { ChatView } from '../server.ts';

/**
 * Находит узел по ID и проверяет его тип. После instanceof TypeScript знает,
 * какие свойства можно использовать, например value у поля и reset у формы.
 */
function getElement<T extends HTMLElement>(id: string, elementType: { new(): T }): T {
  const element = document.getElementById(id);
  if (!(element instanceof elementType)) throw new Error(`Проверьте элемент #${id} в index.html.`);
  return element;
}

// Связываем элементы из index.html с обработчиками и отрисовкой ниже.
const taskForm = getElement('task-form', HTMLFormElement);
const detailsForm = getElement('details-form', HTMLFormElement);
const task = getElement('task', HTMLTextAreaElement);
const messages = getElement('messages', HTMLDivElement);
const analysis = getElement('analysis', HTMLDetailsElement);
const analysisData = getElement('analysis-data', HTMLPreElement);
const demo = getElement('demo', HTMLElement);
const examples = getElement('examples', HTMLDivElement);
const status = getElement('status', HTMLParagraphElement);
const newChat = getElement('new-chat', HTMLButtonElement);

// session хранит последний ответ сервера. До первого POST она пуста, а busy отмечает запрос в процессе.
let session: ChatView | undefined;
let busy = false;

/**
 * Обновляет формы, переписку и разбор из текущего ChatView. Вызывается при начале запроса
 * и после его завершения, чтобы экран показывал ожидание, результат или ошибку.
 */
function render() {
  // step определяет активную форму. На шаге done вместо формы показываем кнопку нового диалога.
  taskForm.hidden = session?.step !== 'task';
  detailsForm.hidden = session?.step !== 'details';
  newChat.hidden = Boolean(session && session.step !== 'done');
  demo.hidden = session?.step !== 'task' || !session.examples.length;

  // Строим историю из сообщений сервера. textContent отображает реплики как обычный текст.
  messages.replaceChildren(...(session?.messages ?? []).map(({ role, text }) => {
    const message = document.createElement('article');
    message.className = `message ${role}`;
    const sender = document.createElement('span');
    sender.textContent = role === 'agent' ? 'Ассистент' : 'Вы';
    const body = document.createElement('p');
    body.textContent = text;
    message.append(sender, body);
    return message;
  }));
  // После обновления истории прокручиваем её до последней реплики.
  messages.scrollTop = messages.scrollHeight;

  // Разбор разворачивается отдельно. Здесь виден тот же analysis, который использовал агент.
  analysis.hidden = !session?.analysis;
  analysisData.textContent = session?.analysis ? JSON.stringify(session.analysis, null, 2) : '';

  // Кнопка подставляет готовое описание в поле. Саму отправку выполняет форма задачи.
  examples.replaceChildren(...(session?.examples ?? []).map(text => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    button.addEventListener('click', () => {
      task.value = text;
      task.focus();
    });
    return button;
  }));

  // На время запроса отключаем элементы ввода и кнопки, чтобы пользователь случайно не отправил второй ход.
  const controls = document.querySelectorAll<HTMLButtonElement | HTMLTextAreaElement | HTMLInputElement>('button, textarea, input');
  for (const control of controls) control.disabled = busy;
}

/**
 * Выполняет POST к локальному API. Создание сессии идёт без тела, а для хода
 * записываем ChatAction в JSON. Успешный ответ содержит ChatView.
 */
async function post(path: string, action?: ChatAction): Promise<ChatView> {
  const response = await fetch(path, {
    method: 'POST',
    ...(action && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(action) }),
  });
  if (!response.ok) {
    // Берём понятное сообщение из тела ошибки. Если тело оказалось в другом формате, используем общий текст.
    const error: { error?: string } | null = await response.json().catch(() => null);
    throw new Error(error?.error || 'Не удалось продолжить диалог.');
  }
  return response.json();
}

/**
 * Выполняет один запрос и управляет состоянием ожидания. При успехе заменяет ChatView.
 * При ошибке показывает статус и оставляет на экране последний полученный ChatView.
 */
async function run(pendingMessage: string, work: () => Promise<ChatView>): Promise<void> {
  if (busy) return;
  busy = true;
  status.textContent = pendingMessage;
  render();
  try {
    session = await work();
    status.textContent = '';
  } catch (error) {
    status.textContent = error instanceof TypeError
      ? 'Связь с сервером прервалась. Попробуйте ещё раз.'
      : error instanceof Error ? error.message : 'Не удалось продолжить диалог.';
  } finally {
    // Возвращаем кнопки и отрисовываем итог при любом исходе запроса.
    busy = false;
    render();
  }
}

/** Открывает новый диалог при загрузке страницы или нажатии кнопки после завершения. */
function startChat() {
  void run('Открываю чат…', async () => {
    // POST /api/chat создаёт новую сессию. ID и приветствие приходят в ответе сервера.
    const next = await post('/api/chat');
    taskForm.reset();
    detailsForm.reset();
    analysis.open = false;
    return next;
  });
}

/** Отправляет действие в текущую сессию. Поля формы очищаются после успешного ответа. */
function send(action: ChatAction, form: HTMLFormElement, pendingMessage: string) {
  const id = session?.id;
  if (!id) return;
  void run(pendingMessage, async () => {
    // POST /api/chat/:id применяет действие к сессии с этим ID и возвращает следующий шаг.
    const next = await post(`/api/chat/${id}`, action);
    form.reset();
    return next;
  });
}

// На первом шаге передаём описание в userInput.task. preventDefault оставляет диалог на текущей странице.
taskForm.addEventListener('submit', event => {
  event.preventDefault();
  send({ kind: 'task', userInput: { task: task.value } }, taskForm, 'Сравниваю задачу с резюме…');
});

// На втором шаге читаем поля по их name из index.html и собираем userInput для действия details.
detailsForm.addEventListener('submit', event => {
  event.preventDefault();
  const data = new FormData(detailsForm);
  const budget = String(data.get('budget') ?? '');
  const deadline = String(data.get('deadline') ?? '');
  send({ kind: 'details', userInput: { budget, deadline } }, detailsForm, 'Сохраняю данные…');
});

// Подключаем кнопку и открываем первый диалог после регистрации обработчиков форм.
newChat.addEventListener('click', startChat);
startChat();

# Учебный чат «Ассистент Александра»

Агент приветствует посетителя, сравнивает его задачу с резюме и при достаточном совпадении запрашивает бюджет и сроки. После получения этих данных он завершает диалог подтверждением.

## Запуск

Команды выполняются из корня репозитория. Нужен Node.js 24. Учебный чат использует Fastify, LangGraph, Zod, TypeScript и Vite из зависимостей проекта. Если их ещё нет, выполните `npm ci`.

```sh
npm --prefix learning-agent run demo
```

Откройте [учебный чат на порту 3103](http://127.0.0.1:3103). Кнопки над чатом подставляют две готовые задачи. Задача о вёрстке открывает форму бюджета и сроков. Задача о вентиляции оставляет форму описания доступной, чтобы её можно было уточнить. После каждой оценки можно раскрыть «Посмотреть разбор компетенций» и увидеть объект `analysis`.

### Свободный ввод с DeepSeek

Добавьте `DEEPSEEK_API_KEY` в `.env` в корне проекта или в папке учебного чата. Подставьте реальный технический опыт Александра в [resume.md](./resume.md) или укажите абсолютный путь к файлу через `LEARNING_RESUME_PATH`. DeepSeek получает текст задачи и резюме и возвращает оценку навыков вместе с готовой репликой для посетителя.

```sh
npm --prefix learning-agent start
```

Если порт уже занят, остановите учебный сервер или запустите второй экземпляр с `LEARNING_PORT=3104`. Диалоги сохраняются в памяти до остановки сервера. Финальная реплика моделирует подтверждение приёма заявки.

При запуске TypeScript проверяет сервер и клиент. Затем Vite собирает `public/chat.ts` в JavaScript для браузера, а Node.js запускает `server.ts`. Отдельная проверка типов доступна командой `npm --prefix learning-agent run check`.

## Граф одного хода

Один запуск LangGraph обрабатывает одно действие пользователя. `StateSchema` объявляет два поля состояния — `session` содержит данные диалога, `action` содержит ввод текущего хода. Узлы обновляют `session` и оставляют `action` доступным остальным узлам. К следующему запросу сервер сохраняет только итоговую сессию в памяти.

```mermaid
flowchart TD
    START((START)) -->|task| analyzeTask[analyzeTask]
    START -->|details| saveDetails[saveDetails]
    analyzeTask -->|close true| requestDetails[requestDetails]
    analyzeTask -->|close false| requestClarification[requestClarification]
    requestDetails --> END((END))
    requestClarification --> END
    saveDetails --> END
```

`addNode()` регистрирует функции, `addConditionalEdges()` выбирает следующий узел, а `addEdge()` задаёт переход, который выполняется всегда. `compile()` подготавливает граф к запуску. По достижении `END` `invoke()` возвращает результат этого хода, а `session.step` определяет, какие данные запрашивать у посетителя дальше. [Схема состояния](./agent.ts#L141) · [Узлы](./agent.ts#L159) · [Переходы](./agent.ts#L194) · [Запуск](./agent.ts#L215)

## Пошаговый разбор всего диалога

| Что происходит | Строка в коде |
|---|---|
| 1. Сервер выбирает анализатор и один раз собирает граф. В деморежиме анализатор берёт готовые результаты, а с ключом обращается к DeepSeek. | [Режим запуска](./server.ts#L91) · [Создание графа](./server.ts#L39) |
| 2. Страница открывается. `startChat()` отправляет `POST /api/chat`. `createSession()` создаёт `step: 'task'`, пустой `userInput` и приветствие. Сервер сохраняет сессию в `Map`, а браузер показывает первое сообщение. | [Клиент](./public/chat.ts#L118) · [Маршрут](./server.ts#L49) · [Приветствие](./agent.ts#L126) |
| 3. Посетитель отправляет `task` с полем `userInput.task`. `parseFromClient()` проверяет JSON, а сервер сверяет `action.kind` с текущим `session.step`. | [Отправка](./public/chat.ts#L142) · [Проверка](./server.ts#L56) |
| 4. `updateSession()` вызывает `agent.invoke({ session, action })`. Условный переход из `START` отправляет `task` в `analyzeTask`, а `details` — в `saveDetails`. | [Вызов графа](./agent.ts#L215) · [Выбор первого узла](./agent.ts#L194) |
| 5. `analyzeTask` вызывает `analyze(task)`, сохраняет описание и результат оценки в сессии и добавляет реплику посетителя в историю. DeepSeek получает описание и резюме. В деморежиме `analyzeDemo()` ищет готовый разбор по тексту. | [Узел анализа](./agent.ts#L161) · [DeepSeek](./agent.ts#L91) · [Учебный анализатор](./demo.ts#L25) |
| 6. Для ответа DeepSeek схемы проверяют внешний ответ API и JSON внутри `message.content`. Модель возвращает списки навыков, `close` и готовую реплику `reply`. | [Схема результата](./agent.ts#L9) · [Проверка ответа](./agent.ts#L114) |
| 7. После анализа граф читает `session.analysis.close`. При `true` он выбирает `requestDetails`, при `false` — `requestClarification`. Оба узла добавляют `analysis.reply` в историю, а следующий шаг получается `details` или `task`. | [Условный переход](./agent.ts#L199) · [Узлы ответа](./agent.ts#L175) · [Запись реплики](./agent.ts#L147) |
| 8. Граф достигает `END`. Сервер сохраняет итоговую сессию, собирает `ChatView` и возвращает ответ. Браузер показывает реплику и новую форму по `step`. | [Конец хода](./agent.ts#L203) · [Сохранение и ответ](./server.ts#L72) · [Формы](./public/chat.ts#L35) |
| 9. После совпадения посетитель отправляет бюджет и сроки в `userInput`. Новый запуск графа идёт из `START` в `saveDetails`. Узел дополняет ввод, ставит `step: 'done'` и добавляет «Спасибо, данные получены. С вами свяжутся.» | [Отправка полей](./public/chat.ts#L148) · [Выбор ветки](./agent.ts#L194) · [Завершение](./agent.ts#L177) |
| 10. Сервер сохраняет результат и возвращает его клиенту. При `done` интерфейс показывает подтверждение и кнопку **«Начать новую задачу»**. Она снова вызывает `startChat()`. | [Ответ сервера](./server.ts#L72) · [Показ кнопки](./public/chat.ts#L39) · [Обработчик кнопки](./public/chat.ts#L157) |

При ошибке анализа граф прерывает текущий ход, а сервер оставляет последнюю сохранённую сессию. Ошибка `AnalysisError` превращается в ответ `503`, сообщение из него появляется рядом с формой. [Обработка на сервере](./server.ts#L74) · [Обработка на клиенте](./public/chat.ts#L106)

## Как увидеть реальные узлы в терминале

Из корня репозитория можно запустить граф с учебными данными. `streamMode: 'updates'` выводит обновление после каждого отработавшего узла. Здесь имена узлов берутся из самих обновлений LangGraph.

```sh
node --input-type=module <<'JS'
import { createAgent, createSession } from './learning-agent/agent.ts';
import { analyzeDemo, demoExamples } from './learning-agent/demo.ts';

const graph = createAgent(analyzeDemo);
let session = createSession();

async function showTurn(action) {
  for await (const update of await graph.stream({ session, action }, { streamMode: 'updates' })) {
    for (const [node, state] of Object.entries(update)) {
      session = state.session;
      console.log(node, session.step);
    }
  }
}

await showTurn({ kind: 'task', userInput: { task: demoExamples[1] } });
await showTurn({ kind: 'task', userInput: { task: demoExamples[0] } });
await showTurn({ kind: 'details', userInput: { budget: '60 000 ₽', deadline: 'Две недели' } });
JS
```

## Что менять во время обучения

| Хочу изменить | Где это сделать |
|---|---|
| Приветствие | [Текст первой реплики](./agent.ts#L134) |
| Критерий, по которому модель считает опыт близким | [Инструкции модели](./agent.ts#L64) |
| Как модель формулирует ответ | [Инструкция для `reply`](./agent.ts#L67) |
| Выбор ветки после разбора | [Проверка `analysis.close`](./agent.ts#L199) |
| Подтверждение после сбора данных | [Реплика завершения](./agent.ts#L188) |

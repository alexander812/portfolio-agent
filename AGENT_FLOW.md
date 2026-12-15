# Цепочка вызовов основного агента

В правом столбце имя файла открывает исходник по относительному пути. `L12` означает строку 12. Ссылка с номером ведёт на строку в редакторах, которые поддерживают якоря `#L…`. В остальных редакторах открой файл и перейди к указанной строке.

## Запуск и первое приветствие

| Действие | Исходный код |
|---|---|
| `npm run dev` запускает Fastify и Vite. При запуске Fastify Node.js читает `.env`. | [package.json](./package.json) · [L10](./package.json#L10) |
| Сервер настраивает DeepSeek, загружает резюме и публичные контакты, собирает супервизор с подграфами. | [src/server.ts](./src/server.ts) · [L179](./src/server.ts#L179) · [L184](./src/server.ts#L184) · [L78](./src/server.ts#L78) · [src/chat/local.ts](./src/chat/local.ts) · [L31](./src/chat/local.ts#L31) |
| На VPS systemd запускает Fastify, а Caddy принимает HTTPS. Fastify доверяет заголовкам локального прокси, чтобы определять IP для лимитов и ставить Secure cookie. | [deploy/portfolio-agent.service](./deploy/portfolio-agent.service) · [L14](./deploy/portfolio-agent.service#L14) · [deploy/Caddyfile](./deploy/Caddyfile) · [L7](./deploy/Caddyfile#L7) · [src/server.ts](./src/server.ts) · [L76](./src/server.ts#L76) · [L53](./src/server.ts#L53) · [L104](./src/server.ts#L104) |
| HTML загружает `main.tsx`. При открытии из портфолио клиент выбирает язык из URL и включает оформление для диалога. React монтирует экран, затем `chatOpened()` загружает чат. | [frontend/index.html](./frontend/index.html) · [L11](./frontend/index.html#L11) · [frontend/main.tsx](./frontend/main.tsx) · [L10](./frontend/main.tsx#L10) · [L14](./frontend/main.tsx#L14) · [L26](./frontend/main.tsx#L26) |
| Effector передаёт выбранный язык в `loadChatFx`, а `loadChat` отправляет `GET /api/chat?lang=…`. В режиме разработки Vite передаёт API-запросы Fastify. | [frontend/model.ts](./frontend/model.ts) · [L55](./frontend/model.ts#L55) · [frontend/api.ts](./frontend/api.ts) · [L23](./frontend/api.ts#L23) · [vite.config.ts](./vite.config.ts) · [L15](./vite.config.ts#L15) |
| Fastify ищет сессию по cookie. При первом открытии `createSession` создаёт историю с приветствием, а сервер ставит cookie. | [src/server.ts](./src/server.ts) · [L112](./src/server.ts#L112) · [src/chat/session.ts](./src/chat/session.ts) · [L7](./src/chat/session.ts#L7) |
| `parseToClient` собирает `ChatView` с историей, языком, веткой, быстрыми действиями и статусом закрытия. Effector записывает ответ в `$session`, React показывает историю. | [src/server.ts](./src/server.ts) · [L38](./src/server.ts#L38) · [frontend/model.ts](./frontend/model.ts) · [L19](./frontend/model.ts#L19) · [frontend/Chat.tsx](./frontend/Chat.tsx) · [L92](./frontend/Chat.tsx#L92) |


## От сообщения до выбора ветки

| Действие | Исходный код |
|---|---|
| Отправка текста, файла или нажатие быстрой кнопки вызывает событие `messageRequested`. | [frontend/Chat.tsx](./frontend/Chat.tsx) · [L111](./frontend/Chat.tsx#L111) · [L125](./frontend/Chat.tsx#L125) · [L141](./frontend/Chat.tsx#L141) |
| Effector проверяет сессию, занятость, длину текста и размер файла. `sendChatFx` сразу добавляет временную реплику. React показывает её и три точки с подписью «Ассистент пишет ответ…». | [frontend/model.ts](./frontend/model.ts) · [L58](./frontend/model.ts#L58) · [L24](./frontend/model.ts#L24) · [frontend/Chat.tsx](./frontend/Chat.tsx) · [L97](./frontend/Chat.tsx#L97) |
| `sendChat` отправляет `POST /api/chat`. Для текста используется JSON, для текста с файлом — `FormData`. | [frontend/model.ts](./frontend/model.ts) · [L17](./frontend/model.ts#L17) · [frontend/api.ts](./frontend/api.ts) · [L28](./frontend/api.ts#L28) |
| Fastify проверяет лимиты и источник запроса. Для вложения он читает форму из тела запроса. Обработчик POST читает сессию и проверяет ввод через `parseFromClient`. | [src/server.ts](./src/server.ts) · [L100](./src/server.ts#L100) · [L88](./src/server.ts#L88) · [L122](./src/server.ts#L122) · [L24](./src/server.ts#L24) |
| Обработчик вызывает `updateSession` с сессией, текстом и именем файла при его наличии. `updateSession` передаёт их в `agent.invoke()`. | [src/server.ts](./src/server.ts) · [L138](./src/server.ts#L138) · [src/agent.ts](./src/agent.ts) · [L94](./src/agent.ts#L94) |
| `START` ведёт в `router`. Он записывает реплику в историю. Быстрые команды, сообщения с одним файлом, распознанные контактные данные и закрытые диалоги получают маршрут локально. | [src/agent.ts](./src/agent.ts) · [L83](./src/agent.ts#L83) · [L42](./src/agent.ts#L42) · [L55](./src/agent.ts#L55) |
| Для обычной реплики классификатор получает текст, текущую ветку и шаг. Он может выбрать новую ветку, продолжить текущую или вернуть `clarify`. Когда API недоступен для этой сессии, решение принимает локальный обработчик. | [src/agent.ts](./src/agent.ts) · [L58](./src/agent.ts#L58) · [L84](./src/agent.ts#L84) · [src/chat/llm.ts](./src/chat/llm.ts) · [L57](./src/chat/llm.ts#L57) · [src/chat/local.ts](./src/chat/local.ts) · [L79](./src/chat/local.ts#L79) |
| Первый `clarify` просит уточнить запрос. Второй за сессию предлагает нажать кнопку и отключает вызовы модели в роутере и подграфах. Понятная реплика между попытками сохраняет накопленный счётчик. | [src/agent.ts](./src/agent.ts) · [L76](./src/agent.ts#L76) · [src/chat/llm.ts](./src/chat/llm.ts) · [L49](./src/chat/llm.ts#L49) |


## Что происходит в ветках

| Действие | Исходный код |
|---|---|
| `job` подготавливает отдельное состояние из общей сессии. При открытии ветки `prompt` просит описать задачу. | [src/chat/branches/job.ts](./src/chat/branches/job.ts) · [L78](./src/chat/branches/job.ts#L78) · [L33](./src/chat/branches/job.ts#L33) · [L55](./src/chat/branches/job.ts#L55) |
| Когда задача описана, `assess` определяет её область по ожидаемому результату. Для близкой области следующим шагом становятся условия работы. При недоступной модели область оценивается локально. | [src/chat/branches/job.ts](./src/chat/branches/job.ts) · [L56](./src/chat/branches/job.ts#L56) · [src/chat/llm.ts](./src/chat/llm.ts) · [L76](./src/chat/llm.ts#L76) · [src/chat/local.ts](./src/chat/local.ts) · [L102](./src/chat/local.ts#L102) |
| `details` извлекает бюджет и срок. Ветка сохраняет исходный комментарий в `userInput`, оценку в `jobAnalysis` и добавляет ответ в историю. Если условия содержат контакт, супервизор может запустить `contacts` в том же ходе. | [src/chat/branches/job.ts](./src/chat/branches/job.ts) · [L64](./src/chat/branches/job.ts#L64) · [L45](./src/chat/branches/job.ts#L45) · [src/agent.ts](./src/agent.ts) · [L86](./src/agent.ts#L86) |
| `questions` просит ввести вопрос при открытии ветки. Для содержательного вопроса выбирает ответ по резюме через модель или локальный шаблон с учётом лимита. | [src/chat/branches/questions.ts](./src/chat/branches/questions.ts) · [L79](./src/chat/branches/questions.ts#L79) · [L73](./src/chat/branches/questions.ts#L73) · [L68](./src/chat/branches/questions.ts#L68) |
| `contacts` извлекает email или Telegram посетителя локально. Если пользователь спрашивает, как связаться, ветка предлагает публичные ссылки и возможность оставить свои данные. Полученный контакт сохраняется в `userInput`, после чего сессия переходит в `closing`. | [src/chat/branches/contacts.ts](./src/chat/branches/contacts.ts) · [L44](./src/chat/branches/contacts.ts#L44) · [L49](./src/chat/branches/contacts.ts#L49) · [L30](./src/chat/branches/contacts.ts#L30) |
| Если пользователь отправил файл без текста, `describe_attachment` просит описать задачу. Если текст есть, маршрутизируется только этот текст. | [src/agent.ts](./src/agent.ts) · [L44](./src/agent.ts#L44) · [L71](./src/agent.ts#L71) · [L58](./src/agent.ts#L58) |
| `closing` отвечает на сообщения в закрытом диалоге. | [src/chat/branches/closing.ts](./src/chat/branches/closing.ts) · [L22](./src/chat/branches/closing.ts#L22) · [src/agent.ts](./src/agent.ts) · [L70](./src/agent.ts#L70) |


## Вызов DeepSeek и возврат ответа

| Действие | Исходный код |
|---|---|
| `callLLM` проверяет доступность модели для сессии и наличие ключа. `prompt` собирает данные операции. В вопросах об опыте добавляется резюме, а при оценке задачи достаточно её описания. | [src/chat/llm.ts](./src/chat/llm.ts) · [L116](./src/chat/llm.ts#L116) · [L54](./src/chat/llm.ts#L54) · [L70](./src/chat/llm.ts#L70) |
| Адаптер отправляет запрос в DeepSeek, проверяет JSON и учитывает токены. Для `route` выбирается `DEEPSEEK_ROUTER_MODEL`, по умолчанию `deepseek-flash`. При сбое используется локальный обработчик. | [src/server.ts](./src/server.ts) · [L179](./src/server.ts#L179) · [src/chat/llm.ts](./src/chat/llm.ts) · [L135](./src/chat/llm.ts#L135) · [L151](./src/chat/llm.ts#L151) · [L159](./src/chat/llm.ts#L159) |
| Ветка добавляет ответ через `withReply`. Супервизор возвращает обновлённую `ChatSession`. Fastify сохраняет байты вложения при его наличии, записывает сессию в памяти и отдаёт `ChatView`. | [src/chat/session.ts](./src/chat/session.ts) · [L19](./src/chat/session.ts#L19) · [src/agent.ts](./src/agent.ts) · [L97](./src/agent.ts#L97) · [src/server.ts](./src/server.ts) · [L140](./src/server.ts#L140) · [src/chat/attachments.ts](./src/chat/attachments.ts) · [L12](./src/chat/attachments.ts#L12) · [src/storage.ts](./src/storage.ts) · [L67](./src/storage.ts#L67) |
| Клиент читает JSON. Effector обновляет `$session` и скрывает временную реплику. React показывает подтверждённую историю. При ошибке Effector возвращает текст и файл в форму. | [frontend/api.ts](./frontend/api.ts) · [L14](./frontend/api.ts#L14) · [frontend/model.ts](./frontend/model.ts) · [L19](./frontend/model.ts#L19) · [L28](./frontend/model.ts#L28) · [L33](./frontend/model.ts#L33) · [L38](./frontend/model.ts#L38) · [frontend/Chat.tsx](./frontend/Chat.tsx) · [L92](./frontend/Chat.tsx#L92) |

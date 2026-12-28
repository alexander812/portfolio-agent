# Цепочка вызовов основного агента

В правом столбце имя файла открывает исходник по относительному пути. `L12` означает строку 12. Ссылка с номером ведёт на строку в редакторах, которые поддерживают якоря `#L…`. В остальных редакторах открой файл и перейди к указанной строке.

## Запуск и первое приветствие

| Действие | Исходный код |
|---|---|
| `npm run dev` запускает Fastify и Vite. При запуске Fastify Node.js читает `.env`. | [package.json](./package.json) · [L10](./package.json#L10) |
| Сервер настраивает DeepSeek, загружает резюме и публичные контакты, собирает супервизор с подграфами. | [src/server.ts](./src/server.ts) · [L204](./src/server.ts#L204) · [L209](./src/server.ts#L209) · [L85](./src/server.ts#L85) · [src/chat/local.ts](./src/chat/local.ts) · [L31](./src/chat/local.ts#L31) |
| На VPS systemd запускает Fastify, а Caddy принимает HTTPS. Fastify доверяет заголовкам локального прокси, чтобы определять IP для лимитов и ставить Secure cookie. | [deploy/portfolio-agent.service](./deploy/portfolio-agent.service) · [L14](./deploy/portfolio-agent.service#L14) · [deploy/Caddyfile](./deploy/Caddyfile) · [L7](./deploy/Caddyfile#L7) · [src/server.ts](./src/server.ts) · [L83](./src/server.ts#L83) · [L59](./src/server.ts#L59) · [L112](./src/server.ts#L112) |
| HTML загружает `main.tsx`. При открытии из портфолио клиент выбирает язык из URL и включает оформление для диалога. React монтирует экран, затем `chatOpened()` загружает чат. | [frontend/index.html](./frontend/index.html) · [L11](./frontend/index.html#L11) · [frontend/main.tsx](./frontend/main.tsx) · [L10](./frontend/main.tsx#L10) · [L14](./frontend/main.tsx#L14) · [L31](./frontend/main.tsx#L31) |
| Effector передаёт выбранный язык в `loadChatFx`, а `loadChat` отправляет `GET /api/chat?lang=…`. В режиме разработки Vite передаёт API-запросы Fastify. | [frontend/model.ts](./frontend/model.ts) · [L62](./frontend/model.ts#L62) · [frontend/api.ts](./frontend/api.ts) · [L23](./frontend/api.ts#L23) · [vite.config.ts](./vite.config.ts) · [L15](./vite.config.ts#L15) |
| Fastify ищет сессию по cookie. При первом открытии `createSession` создаёт историю с приветствием, а сервер ставит cookie. | [src/server.ts](./src/server.ts) · [L120](./src/server.ts#L120) · [src/chat/session.ts](./src/chat/session.ts) · [L7](./src/chat/session.ts#L7) |
| `parseToClient` собирает `ChatView` с историей, языком, веткой, быстрыми действиями и статусом закрытия. Effector записывает ответ в `$session`, React показывает историю. | [src/server.ts](./src/server.ts) · [L43](./src/server.ts#L43) · [frontend/model.ts](./frontend/model.ts) · [L20](./frontend/model.ts#L20) · [frontend/Chat.tsx](./frontend/Chat.tsx) · [L226](./frontend/Chat.tsx#L226) |
| GET помечает созданную сессию. Effector выбирает приветствие для анимации только при создании сессии. При восстановлении React сразу показывает историю, строку ввода и быстрые действия. | [src/server.ts](./src/server.ts) · [L126](./src/server.ts#L126) · [frontend/model.ts](./frontend/model.ts) · [L26](./frontend/model.ts#L26) · [frontend/Chat.tsx](./frontend/Chat.tsx) · [L156](./frontend/Chat.tsx#L156) · [L226](./frontend/Chat.tsx#L226) |


## От сообщения до выбора ветки

| Действие | Исходный код |
|---|---|
| Во встроенном чате Enter отправляет текст или выбранный файл, а Shift+Enter добавляет перенос строки. Быстрые действия отправляют готовую реплику. Поле получает фокус при появлении и повторном открытии. | [frontend/Chat.tsx](./frontend/Chat.tsx) · [L170](./frontend/Chat.tsx#L170) · [L258](./frontend/Chat.tsx#L258) · [L267](./frontend/Chat.tsx#L267) · [L275](./frontend/Chat.tsx#L275) · [frontend/ComposerInput.tsx](./frontend/ComposerInput.tsx) · [L25](./frontend/ComposerInput.tsx#L25) · [frontend/main.tsx](./frontend/main.tsx) · [L24](./frontend/main.tsx#L24) |
| Effector проверяет сессию, занятость, длину текста и размер файла. `sendChatFx` сразу добавляет временную реплику. React показывает реплику и индикатор ожидания. Во встроенном чате после приглашения ассистента по очереди подсвечиваются три блока. | [frontend/model.ts](./frontend/model.ts) · [L65](./frontend/model.ts#L65) · [L31](./frontend/model.ts#L31) · [frontend/Chat.tsx](./frontend/Chat.tsx) · [L235](./frontend/Chat.tsx#L235) · [L237](./frontend/Chat.tsx#L237) |
| `sendChat` отправляет `POST /api/chat`. Для текста используется JSON, для текста с файлом — `FormData`. | [frontend/model.ts](./frontend/model.ts) · [L18](./frontend/model.ts#L18) · [frontend/api.ts](./frontend/api.ts) · [L28](./frontend/api.ts#L28) |
| Fastify проверяет лимиты и источник запроса. Для вложения он читает форму из тела запроса. Обработчик POST проверяет сессию, поля формы, тип, сигнатуру и размер файла. | [src/server.ts](./src/server.ts) · [L108](./src/server.ts#L108) · [L96](./src/server.ts#L96) · [L130](./src/server.ts#L130) · [L27](./src/server.ts#L27) · [src/chat/attachments.ts](./src/chat/attachments.ts) · [L7](./src/chat/attachments.ts#L7) |
| Обработчик вызывает `updateSession` с сессией, текстом и именем файла при его наличии. `updateSession` передаёт их в `agent.invoke()`. | [src/server.ts](./src/server.ts) · [L151](./src/server.ts#L151) · [src/agent.ts](./src/agent.ts) · [L94](./src/agent.ts#L94) |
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
| Адаптер отправляет запрос в DeepSeek, проверяет JSON и учитывает токены. Для `route` выбирается `DEEPSEEK_ROUTER_MODEL`, по умолчанию `deepseek-flash`. При сбое используется локальный обработчик. | [src/server.ts](./src/server.ts) · [L204](./src/server.ts#L204) · [src/chat/llm.ts](./src/chat/llm.ts) · [L135](./src/chat/llm.ts#L135) · [L151](./src/chat/llm.ts#L151) · [L159](./src/chat/llm.ts#L159) |
| Ветка добавляет ответ через `withReply`. Супервизор возвращает обновлённую `ChatSession`. Fastify пересылает веб-вложение в Telegram при согласии и доступном получателе. В остальных случаях Fastify сохраняет файл на сервере. Затем он записывает сессию и отдаёт `ChatView`. | [src/chat/session.ts](./src/chat/session.ts) · [L19](./src/chat/session.ts#L19) · [src/agent.ts](./src/agent.ts) · [L97](./src/agent.ts#L97) · [src/server.ts](./src/server.ts) · [L153](./src/server.ts#L153) · [L161](./src/server.ts#L161) · [src/chat/attachments.ts](./src/chat/attachments.ts) · [L25](./src/chat/attachments.ts#L25) · [src/storage.ts](./src/storage.ts) · [L67](./src/storage.ts#L67) |
| Клиент читает JSON. Effector обновляет `$session` и скрывает временную реплику. React показывает подтверждённую историю. Во встроенном чате новый ответ ассистента печатается с паузами после слов и знаков препинания сразу после приглашения `aleksandr@assistant:~$`. При ошибке Effector возвращает текст и файл в форму. | [frontend/api.ts](./frontend/api.ts) · [L14](./frontend/api.ts#L14) · [frontend/model.ts](./frontend/model.ts) · [L20](./frontend/model.ts#L20) · [L35](./frontend/model.ts#L35) · [L40](./frontend/model.ts#L40) · [L45](./frontend/model.ts#L45) · [L25](./frontend/model.ts#L25) · [frontend/Chat.tsx](./frontend/Chat.tsx) · [L226](./frontend/Chat.tsx#L226) · [L116](./frontend/Chat.tsx#L116) · [L45](./frontend/Chat.tsx#L45) |

## Telegram

| Действие | Исходный код |
|---|---|
| При наличии настроек Fastify регистрирует вебхук. Запрос проходит проверку секрета и типа личного чата. | [src/server.ts](./src/server.ts) · [L215](./src/server.ts#L215) · [L187](./src/server.ts#L187) · [src/telegram/bot.ts](./src/telegram/bot.ts) · [L51](./src/telegram/bot.ts#L51) · [L198](./src/telegram/bot.ts#L198) |
| Бот читает или создаёт сессию по ID личного чата, проверяет размер и формат вложения и передаёт реплику тому же `updateSession`. | [src/telegram/bot.ts](./src/telegram/bot.ts) · [L136](./src/telegram/bot.ts#L136) · [L180](./src/telegram/bot.ts#L180) · [L186](./src/telegram/bot.ts#L186) · [src/agent.ts](./src/agent.ts) · [L94](./src/agent.ts#L94) |
| Посетитель просматривает сводку и подтверждает её передачу. Если есть вложение, бот отправляет сводку с файлом по `file_id` в личный чат владельца. | [src/telegram/bot.ts](./src/telegram/bot.ts) · [L157](./src/telegram/bot.ts#L157) · [L171](./src/telegram/bot.ts#L171) · [L232](./src/telegram/bot.ts#L232) |
| Обработчик сохраняет список ожидающих ответов по `update_id`. При повторной доставке Telegram он досылает оставшиеся сообщения. | [src/telegram/bot.ts](./src/telegram/bot.ts) · [L225](./src/telegram/bot.ts#L225) · [L250](./src/telegram/bot.ts#L250) |

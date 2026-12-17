const enable = process.argv[2] === 'enable';
const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
const username = process.env.TELEGRAM_BOT_USERNAME?.trim();
const secret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
const owner = process.env.TELEGRAM_OWNER_CHAT_ID?.trim();
const url = 'https://agent.carpeflorem.dev/api/telegram/webhook';

if (!token || !/^\d+:[A-Za-z0-9_-]+$/u.test(token) || !username) {
  console.error('Укажите TELEGRAM_BOT_TOKEN и TELEGRAM_BOT_USERNAME.');
  process.exit(1);
}

async function telegram(method, body = {}) {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(12_000),
  }).catch(() => { throw new Error(`Telegram API недоступен (${method}).`); });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.ok) throw new Error(`Telegram API отклонил ${method} (HTTP ${response.status}).`);
  return payload.result;
}

try {
  const bot = await telegram('getMe');
  if (bot.username?.toLowerCase() !== username.toLowerCase()) throw new Error('Токен принадлежит другому боту.');
  const webhook = await telegram('getWebhookInfo');
  if (webhook.url && webhook.url !== url) throw new Error('У бота есть другой вебхук. Сначала согласуйте переключение действующей интеграции.');
  if (enable) {
    if (!secret || !/^[A-Za-z0-9_-]{32,256}$/u.test(secret)) throw new Error('Задайте секрет вебхука длиной не менее 32 символов.');
    if (owner) {
      const ownerChat = await telegram('getChat', { chat_id: owner });
      if (ownerChat.type !== 'private' || String(ownerChat.id) !== owner) throw new Error('ID получателя должен указывать на личный чат.');
    }
    const probe = await fetch(url, {
      method: 'POST', body: '{}', signal: AbortSignal.timeout(12_000),
      headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': secret },
    }).catch(() => { throw new Error('HTTPS-вебхук недоступен.'); });
    if (probe.status !== 204) throw new Error(`Вебхук не готов (HTTP ${probe.status}).`);
    await telegram('setWebhook', { url, secret_token: secret, allowed_updates: ['message', 'callback_query'] });
  }
  const current = enable ? await telegram('getWebhookInfo') : webhook;
  if (enable && current.url !== url) throw new Error('Telegram не подтвердил адрес вебхука.');
  console.log(`@${bot.username}. Вебхук ${current.url === url ? 'подключён' : 'ещё не задан'}. Событий в очереди ${current.pending_update_count}.`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

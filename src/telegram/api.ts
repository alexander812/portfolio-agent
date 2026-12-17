export type TelegramCall = (method: 'sendMessage' | 'answerCallbackQuery' | 'sendPhoto' | 'sendDocument', body: object) => Promise<void>;

export class TelegramApiError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`Telegram Bot API error (${status})`);
    this.status = status;
  }

  get permanent() {
    return this.status >= 400 && this.status < 500 && this.status !== 429;
  }
}

export function createTelegramCall(token: string): TelegramCall {
  return async (method, body) => {
    try {
      const upload = body instanceof FormData;
      const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST',
        headers: upload ? undefined : { 'Content-Type': 'application/json' },
        body: upload ? body : JSON.stringify(body),
        signal: AbortSignal.timeout(upload ? 20_000 : 8_000),
      });
      const result = await response.json() as { ok?: boolean; error_code?: number };
      if (!response.ok || result.ok !== true) throw new TelegramApiError(result.error_code ?? response.status);
    } catch (error) {
      if (error instanceof TelegramApiError) throw error;
      // Не включаем URL с токеном в журналы и ответы Fastify.
      throw new TelegramApiError(502);
    }
  };
}

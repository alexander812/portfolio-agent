import { createSession } from './chat/session.ts';
import type { ChatSession, Lang } from './chat/types.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
export const SESSION_TTL = 2 * HOUR;
const MAX_ACTIVE_SESSIONS = 5;

/** Создаёт память сессий и окна запросов. Часы передаются явно для проверки TTL и лимитов. */
export function openStorage(now = Date.now) {
  const sessions = new Map<string, ChatSession>();
  const owners = new Map<string, string>();
  const calls = new Map<string, number[]>();

  /** Удаляет сессию вместе со служебной привязкой к IP. */
  function remove(id: string) {
    sessions.delete(id);
    owners.delete(id);
  }

  /** Убирает данные с истёкшим сроком, даже пока в чат никто не пишет. */
  function sweep() {
    const time = now();
    for (const [id, session] of sessions) {
      if (time - session.updatedAt >= SESSION_TTL) remove(id);
    }
    for (const [ip, times] of calls) {
      const recent = times.filter(at => time - at < HOUR);
      if (recent.length) calls.set(ip, recent);
      else calls.delete(ip);
    }
  }

  const cleanup = setInterval(sweep, MINUTE).unref();

  return {
    /** Учитывает входящие API-запросы в двух скользящих окнах. */
    admit(ip: string): boolean {
      const time = now();
      const recent = (calls.get(ip) ?? []).filter(at => time - at < HOUR);
      if (recent.length >= 200 || recent.filter(at => time - at < MINUTE).length >= 20) return false;
      calls.set(ip, [...recent, time]);
      return true;
    },

    /** Создаёт сессию после проверки числа активных диалогов для этого IP. */
    create(ip: string, lang: Lang): ChatSession | null {
      sweep();
      if ([...owners.values()].filter(owner => owner === ip).length >= MAX_ACTIVE_SESSIONS) return null;
      const session = createSession(lang, now());
      sessions.set(session.id, session);
      owners.set(session.id, ip);
      return session;
    },

    /** Читает состояние и проверяет точный момент истечения, независимо от фоновой очистки. */
    get(id: string | undefined): ChatSession | null {
      if (!id) return null;
      const session = sessions.get(id);
      if (!session) return null;
      if (now() - session.updatedAt < SESSION_TTL) return session;
      remove(id);
      return null;
    },

    /** Сохраняет изменения и отсчитывает TTL от последней активности. */
    save(session: ChatSession): ChatSession {
      const saved = { ...session, updatedAt: now() };
      sessions.set(saved.id, saved);
      return saved;
    },

    /** Останавливает фоновую очистку при остановке Fastify. */
    close() {
      clearInterval(cleanup);
    },
  };
}

import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

/** Убирает из исходного имени путь и символы, которые нельзя использовать в имени файла. */
export function attachmentName(name: string): string {
  const filename = basename(name.replaceAll('\\', '/')).replace(/[^\p{L}\p{M}\p{N} ._()-]/gu, '_').trim();
  return filename || 'attachment';
}

/** Сохраняет файл целиком в каталоге сессии, пока сервер готовит ответ. */
export async function saveAttachment(directory: string, sessionId: string, name: string, file: File): Promise<void> {
  const folder = join(directory, sessionId);
  const path = join(folder, randomUUID() + '-' + Array.from(name).slice(0, 40).join(''));
  const temporary = path + '.pending';
  await mkdir(folder, { recursive: true, mode: 0o700 });
  try {
    await writeFile(temporary, new Uint8Array(await file.arrayBuffer()), { flag: 'wx', mode: 0o600 });
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

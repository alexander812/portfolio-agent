import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { attachmentType } from './file-policy.ts';

/** Сверяет заголовок файла с заявленным типом перед записью или пересылкой. */
export async function hasAttachmentSignature(file: File): Promise<boolean> {
  const bytes = Buffer.from(await file.slice(0, 1024).arrayBuffer());
  switch (attachmentType(file.name, file.type)) {
    case 'application/pdf': return bytes.includes('%PDF-');
    case 'image/jpeg': return bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
    case 'image/png': return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    case 'image/webp': return bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
    default: return false;
  }
}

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

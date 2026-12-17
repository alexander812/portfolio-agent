export const MAX_PHOTO_SIZE = 5 * 1024 * 1024;
export const MAX_ATTACHMENT_SIZE = 10 * 1024 * 1024;
export const ATTACHMENT_ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp';

const extensions = {
  pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
} as const;
type AttachmentType = (typeof extensions)[keyof typeof extensions];

export function attachmentType(name: string, mime: string): AttachmentType | undefined {
  const extension = name.split('.').at(-1)?.toLowerCase();
  if (!name.includes('.') || !extension || !Object.hasOwn(extensions, extension)) return;
  const expected = extensions[extension as keyof typeof extensions];
  return !mime || mime === 'application/octet-stream' || mime === expected ? expected : undefined;
}

export function attachmentProblem(name: string, mime: string, size: number): 'invalidAttachment' | 'attachmentTooLarge' | undefined {
  const type = attachmentType(name, mime);
  if (!type || size <= 0) return 'invalidAttachment';
  if (size > (type === 'application/pdf' ? MAX_ATTACHMENT_SIZE : MAX_PHOTO_SIZE)) return 'attachmentTooLarge';
}

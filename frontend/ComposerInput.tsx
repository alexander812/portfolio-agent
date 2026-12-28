import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { ComponentPropsWithoutRef } from 'react';

type Props = ComponentPropsWithoutRef<'textarea'> & { terminal: boolean; value: string };

export function ComposerInput({ terminal, value, onChange, ...props }: Props) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState({ offset: 0, selected: false, width: 0, top: 0, left: 0 });

  const syncCaret = useCallback(() => {
    const textarea = field.current;
    if (!textarea) return;
    setCaret({
      offset: textarea.selectionEnd,
      selected: textarea.selectionStart !== textarea.selectionEnd,
      width: textarea.clientWidth,
      top: textarea.scrollTop,
      left: textarea.scrollLeft,
    });
  }, []);

  useLayoutEffect(() => {
    const textarea = field.current;
    if (!terminal || !textarea) return;
    textarea.focus({ preventScroll: true });
    syncCaret();
    const observer = new ResizeObserver(syncCaret);
    observer.observe(textarea);
    return () => observer.disconnect();
  }, [terminal, syncCaret]);

  return (
    <div className="composer-input">
      <textarea {...props} ref={field} value={value}
        onChange={event => {
          onChange?.(event);
          if (terminal) syncCaret();
        }}
        onFocus={terminal ? syncCaret : undefined}
        onSelect={terminal ? syncCaret : undefined}
        onScroll={terminal ? syncCaret : undefined} />
      {terminal && (
        <div className="caret-overlay" aria-hidden="true">
          {/* Копия текста повторяет переносы внутри textarea и показывает положение курсора. */}
          <div className="caret-text" style={{
            width: caret.width || undefined,
            transform: `translate(${-caret.left}px, ${-caret.top}px)`,
          }}>
            {value.slice(0, caret.offset)}
            {!caret.selected && <span className="input-caret" />}
            {value.slice(caret.offset)}{'\u200b'}
          </div>
        </div>
      )}
    </div>
  );
}

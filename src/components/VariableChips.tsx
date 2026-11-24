import React from 'react';

/**
 * Các biến/spintax bấm 1 lần là chèn vào đúng vị trí con trỏ trong ô soạn tin.
 */
export function insertAtCursor(
  el: HTMLTextAreaElement | null,
  value: string,
  token: string,
  onChange: (next: string) => void
) {
  const start = el?.selectionStart ?? value.length;
  const end = el?.selectionEnd ?? value.length;
  const before = value.slice(0, start);
  const after = value.slice(end);
  // Tự thêm khoảng trắng để biến không dính vào chữ bên cạnh
  const padLeft = before && !/\s$/.test(before) ? ' ' : '';
  const padRight = after && !/^[\s.,!?;:]/.test(after) ? ' ' : '';
  const inserted = padLeft + token + padRight;
  onChange(before + inserted + after);
  const caret = before.length + padLeft.length + token.length;
  requestAnimationFrame(() => {
    if (!el) return;
    el.focus();
    el.setSelectionRange(caret, caret);
  });
}

interface VariableChipsProps {
  tokens: string[];
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (next: string) => void;
  label?: string;
  className?: string;
}

export default function VariableChips({ tokens, textareaRef, value, onChange, label = 'Biến hỗ trợ:', className = '' }: VariableChipsProps) {
  return (
    <div className={`flex flex-wrap items-center gap-1.5 text-[10px] text-slate-400 ${className}`}>
      {label && <span>{label}</span>}
      {tokens.map(token => (
        <button
          key={token}
          type="button"
          // Giữ con trỏ trong ô soạn tin khi bấm
          onMouseDown={e => e.preventDefault()}
          onClick={() => insertAtCursor(textareaRef.current, value, token, onChange)}
          title="Bấm để chèn vào nội dung tin nhắn"
          className="px-1.5 py-0.5 rounded bg-slate-800 text-[#D4AF37] font-mono border border-transparent hover:border-[#D4AF37]/60 hover:bg-[#D4AF37]/10 active:scale-95 transition-all cursor-pointer"
        >
          {token}
        </button>
      ))}
    </div>
  );
}

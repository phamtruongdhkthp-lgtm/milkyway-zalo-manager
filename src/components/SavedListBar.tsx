import React, { useState } from 'react';
import { FolderOpen, Save, Trash2, Tag } from 'lucide-react';
import { loadLists, saveList, deleteList, findList, fmtListTime } from '../utils/savedLists';

interface Props {
  scope: string;                 // 'mc' (nhắn tin) | 'fr' (kết bạn)
  name: string;
  onNameChange: (name: string) => void;
  text: string;
  count: number;                 // số dòng hợp lệ hiện tại
  onLoad: (text: string, name: string) => void;
  disabled?: boolean;
  nameInputRef?: React.Ref<HTMLInputElement>;
}

// Thanh "Tên danh sách" + mở lại danh sách đã lưu: tránh nhầm danh sách giữa các lần chạy
export default function SavedListBar({ scope, name, onNameChange, text, count, onLoad, disabled, nameInputRef }: Props) {
  const [version, setVersion] = useState(0);
  const lists = React.useMemo(() => loadLists(scope), [scope, version, name]);
  const current = name.trim() ? findList(scope, name) : undefined;
  const changedSinceSave = !!current && current.text !== text;

  const handleSave = () => {
    if (!name.trim()) { alert('Hãy đặt tên cho danh sách trước khi lưu.'); return; }
    if (!text.trim()) { alert('Danh sách đang trống.'); return; }
    if (!saveList(scope, name, text, count)) alert('Không lưu được: bộ nhớ đầy (danh sách quá lớn). Hãy xoá bớt danh sách cũ.');
    setVersion(v => v + 1);
  };

  const handleOpen = (n: string) => {
    const l = lists.find(x => x.name === n);
    if (l) onLoad(l.text, l.name);
  };

  const handleDelete = () => {
    if (!current) return;
    if (!confirm(`Xoá danh sách đã lưu "${current.name}"? (Không ảnh hưởng nội dung đang hiện trong ô)`)) return;
    deleteList(scope, current.name);
    setVersion(v => v + 1);
  };

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-xs font-bold text-white flex items-center gap-1.5 whitespace-nowrap">
          <Tag className="w-3.5 h-3.5 text-[#D4AF37]" />
          Tên danh sách <span className="text-red-400">*</span>
        </label>
        <input
          ref={nameInputRef}
          type="text"
          value={name}
          onChange={e => onNameChange(e.target.value)}
          disabled={disabled}
          placeholder="Vd: Khách Vinhomes Q9 - đợt 1"
          className="flex-1 min-w-[180px] px-3 py-1.5 rounded-lg glass-input text-xs font-medium"
        />
        <button
          type="button"
          onClick={handleSave}
          disabled={disabled}
          className="px-2.5 py-1.5 rounded-lg bg-slate-800 border border-white/10 text-slate-200 hover:text-white text-xs font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
          title="Lưu danh sách này theo tên để lần sau mở lại"
        >
          <Save className="w-3.5 h-3.5 text-[#D4AF37]" /> Lưu
        </button>
        <div className="relative">
          <FolderOpen className="w-3.5 h-3.5 text-[#D4AF37] absolute left-2 top-2 pointer-events-none" />
          <select
            value=""
            onChange={e => e.target.value && handleOpen(e.target.value)}
            disabled={disabled || !lists.length}
            className="pl-7 pr-2 py-1.5 rounded-lg glass-input text-xs max-w-[240px] disabled:opacity-50"
            title="Mở lại danh sách đã lưu"
          >
            <option value="">{lists.length ? `Mở danh sách đã lưu (${lists.length})` : 'Chưa có danh sách lưu'}</option>
            {lists.map(l => (
              <option key={l.name} value={l.name}>
                {l.name} · {l.count} dòng · {l.runs ? `đã chạy ${l.runs} lần, gần nhất ${fmtListTime(l.lastRunAt)}` : 'chưa chạy'}
              </option>
            ))}
          </select>
        </div>
        {current && (
          <button
            type="button"
            onClick={handleDelete}
            disabled={disabled}
            className="p-1.5 rounded-lg text-slate-400 hover:text-red-300 hover:bg-white/5 cursor-pointer disabled:opacity-50"
            title="Xoá danh sách đã lưu này"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
      {current && (
        <p className={`text-[10px] ${current.runs ? 'text-amber-300' : 'text-slate-400'}`}>
          {current.runs
            ? `⚠ Danh sách "${current.name}" đã chạy ${current.runs} lần, gần nhất lúc ${fmtListTime(current.lastRunAt)}.`
            : `Danh sách "${current.name}" đã lưu lúc ${fmtListTime(current.updatedAt)}, chưa chạy lần nào.`}
          {changedSinceSave ? ' Nội dung trong ô đã khác bản đã lưu (bấm Lưu để cập nhật).' : ''}
        </p>
      )}
    </div>
  );
}

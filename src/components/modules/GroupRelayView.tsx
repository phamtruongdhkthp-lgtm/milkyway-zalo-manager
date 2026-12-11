// Chuyển tin nhóm: lấy bài từ nhóm Zalo A -> AI viết lại (giữ nguyên ảnh/video/file) -> tự gửi sang nhóm Zalo B.
// Cài đặt riêng cho từng tài khoản Zalo: quy tắc nguồn/đích, phần liên hệ, giới hạn gửi, đăng lại.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePersisted } from '../../utils/usePersisted';
import {
  Repeat2, Power, Plus, Trash2, Save, Loader2, PauseCircle, AlertTriangle, Search, Images, ScrollText,
  Sparkles, RotateCcw, Send, Video, FileText, CheckCircle2, Clock, Pencil,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';

const api = () => (window as any).electronAPI;
const uidOf = (a: any) => String(a?.zaloId || String(a?.id || '').replace(/^zacc-/, ''));
const fmt = (t: number) => (t ? new Date(t).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }) : '—');
const newId = () => Math.random().toString(16).slice(2, 14);

interface Grp { id: string; name: string }
interface Rule { id: string; name: string; enabled: boolean; sources: Grp[]; targets: Grp[]; includeKw: string; excludeKw: string; onlySenders: string; minMedia: number; createdAt?: number }
type SourceMode = 'groups' | 'library' | 'both';
interface Settings { enabled: boolean; sourceMode: SourceMode; contact: string; dailyLimit: number; minGapMin: number; fromHour: number; toHour: number; repost: { enabled: boolean; minMinutes: number; keepDays: number }; rules: Rule[] }
interface Status { date: string; sent: number; limit: number; lastSentAt: number; inHours: boolean; sending: boolean; pendingNew: number; preparing: number; library: number }
interface Post { id: string; at: number; status: string; active: boolean; reason: string; source: Grp; sender: Grp; text: string; aiText: string; images: number; videos: number; files: number; thumbs: string[]; customTargets?: boolean; manual?: boolean; sends: { gid: string; name: string; count: number; lastAt: number; dead: boolean }[] }
interface Log { id: string; at: number; action: string; postId?: string; sourceName?: string; targetName?: string; sender?: string; note?: string; text?: string }

const STATUS: Record<string, [string, string]> = {
  new: ['Chờ AI', 'text-sky-300 border-sky-500/40 bg-sky-500/10'],
  preparing: ['Đang tải ảnh / AI đọc', 'text-sky-300 border-sky-500/40 bg-sky-500/10'],
  ready: ['Trong kho gửi', 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10'],
  skipped: ['AI bỏ qua', 'text-slate-300 border-white/15'],
  error: ['Lỗi', 'text-rose-300 border-rose-500/40 bg-rose-500/10'],
};
const ACTIONS: Record<string, [string, string]> = {
  captured: ['Lấy bài', 'text-sky-300 border-sky-500/40 bg-sky-500/10'],
  ready: ['Sẵn sàng', 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10'],
  sent: ['Đã gửi', 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10'],
  reposted: ['Đăng lại', 'text-[#F5E08F] border-[#D4AF37]/40 bg-[#D4AF37]/10'],
  skip_notpost: ['Bỏ (không phải bài)', 'text-slate-300 border-white/15'],
  skip_filter: ['Bỏ (bộ lọc)', 'text-slate-300 border-white/15'],
  skip_dup: ['Bỏ (trùng)', 'text-slate-300 border-white/15'],
  paused: ['Zalo Web đang mở', 'text-amber-300 border-amber-500/40 bg-amber-500/10'],
  manual: ['Thêm bài tay', 'text-[#F5E08F] border-[#D4AF37]/40 bg-[#D4AF37]/10'],
  pull: ['Lấy lại bài cũ', 'text-sky-300 border-sky-500/40 bg-sky-500/10'],
  error: ['Lỗi', 'text-rose-300 border-rose-500/40 bg-rose-500/10'],
};

const card = 'rounded-2xl border border-white/10 bg-slate-900/50 backdrop-blur';
const input = 'bg-slate-950 border border-white/15 rounded-lg px-3 py-2 text-sm text-white';

type GroupLoad = { state: 'loading' | 'ok' | 'error'; error?: string; reload: () => void };
const groupCacheKey = (uid: string) => `relayGroups_${uid}`;

function GroupPicker({ label, groups, value, onChange, hint, load }: { label: string; groups: Grp[]; value: Grp[]; onChange: (v: Grp[]) => void; hint: string; load: GroupLoad }) {
  const [q, setQ] = useState('');
  const sel = new Set(value.map(g => g.id));
  const shown = groups.filter(g => !q.trim() || g.name.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 300);
  const toggle = (g: Grp) => onChange(sel.has(g.id) ? value.filter(x => x.id !== g.id) : [...value, { id: g.id, name: g.name }]);
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
        <span>{label} <span className="text-slate-400 font-normal">— {hint}</span></span>
        <span className="ml-auto font-normal text-[11px] text-slate-400">
          {load.state === 'loading' ? (groups.length ? 'Đang cập nhật danh sách nhóm...' : '') : `${groups.length} nhóm`}
          {load.state !== 'loading' && <button onClick={load.reload} className="ml-2 cursor-pointer text-[#F5E08F] hover:underline">Tải lại</button>}
        </span>
      </div>
      {value.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {value.map(g => (
            <span key={g.id} className="text-[11px] px-2 py-1 rounded-lg border border-[#D4AF37]/40 bg-[#D4AF37]/10 text-[#F5E08F] flex items-center gap-1">
              {g.name}<button onClick={() => toggle(g)} className="cursor-pointer text-slate-300 hover:text-white">×</button>
            </span>
          ))}
        </div>
      )}
      <div className="relative">
        <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-500" />
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Tìm nhóm..." className={`${input} w-full pl-8 py-1.5 text-xs`} />
      </div>
      <div className="max-h-44 overflow-y-auto rounded-lg border border-white/10 divide-y divide-white/5">
        {!groups.length && load.state === 'loading' && <div className="p-3 text-xs text-slate-400">Đang tải danh sách nhóm từ Zalo... (lần đầu mất ít giây, các lần sau hiện ngay)</div>}
        {!groups.length && load.state === 'error' && <div className="p-3 text-xs text-rose-300">Không tải được danh sách nhóm: {load.error || 'lỗi không rõ'}. Bấm "Tải lại" để thử lại.</div>}
        {!groups.length && load.state === 'ok' && <div className="p-3 text-xs text-slate-400">Tài khoản này chưa tham gia nhóm nào.</div>}
        {shown.map(g => (
          <label key={g.id} className="flex items-center gap-2 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/5 cursor-pointer">
            <input type="checkbox" checked={sel.has(g.id)} onChange={() => toggle(g)} />
            <span className="truncate">{g.name}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

export function GroupRelayView() {
  const { accounts } = useApp();
  const zaloAccounts = useMemo(() => accounts.filter(a => /^\d{3,25}$/.test(uidOf(a))), [accounts]);
  const [uid, setUid] = usePersisted<string>('relay_uid', '');
  const account = zaloAccounts.find(a => uidOf(a) === uid);
  const [draft, setDraft] = useState<Settings | null>(null);
  const [saved, setSaved] = useState<string>('');
  const [status, setStatus] = useState<Status | null>(null);
  const [flags, setFlags] = useState({ webOpen: false, connected: true });
  const [posts, setPosts] = useState<Post[]>([]);
  const [logs, setLogs] = useState<Log[]>([]);
  const [groups, setGroups] = useState<Grp[]>([]);
  const [tab, setTab] = usePersisted<'rules' | 'posts' | 'log' | 'test'>('relay_tab', 'rules');
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState('');
  const [testText, setTestText] = useState('');
  const [testOut, setTestOut] = useState<{ is_post: boolean; reason: string; text: string } | null>(null);

  const [groupLoad, setGroupLoad] = useState<{ state: 'loading' | 'ok' | 'error'; error?: string }>({ state: 'loading' });
  const loadSeq = useRef(0);
  // Hiện ngay danh sách đã lưu lần trước, rồi lấy bản mới từ Zalo ở phía sau
  const loadGroups = useCallback(() => {
    if (!uid) return;
    const seq = ++loadSeq.current;
    let cached: Grp[] = [];
    try { cached = JSON.parse(localStorage.getItem(groupCacheKey(uid)) || '[]'); } catch {}
    setGroups(Array.isArray(cached) ? cached : []);
    setGroupLoad({ state: 'loading' });
    if (!account) { setGroupLoad({ state: 'error', error: 'không tìm thấy tài khoản' }); return; }
    api().getRealGroups(account.id).then((g: any) => {
      if (seq !== loadSeq.current) return;
      if (!g?.success) { setGroupLoad({ state: 'error', error: g?.error || 'tài khoản chưa kết nối' }); return; }
      const list: Grp[] = (g.groups || []).map((x: any) => ({ id: String(x.id), name: String(x.name || x.id) })).sort((a: Grp, b: Grp) => a.name.localeCompare(b.name, 'vi'));
      setGroups(list); setGroupLoad({ state: 'ok' });
      try { localStorage.setItem(groupCacheKey(uid), JSON.stringify(list)); } catch {}
    }).catch((e: any) => { if (seq === loadSeq.current) setGroupLoad({ state: 'error', error: e?.message || String(e) }); });
  }, [uid, account?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const load: GroupLoad = { ...groupLoad, reload: loadGroups };

  const dirty = !!draft && JSON.stringify(draft) !== saved;
  const flash = (text: string, bad = false) => { setMsg({ text, bad }); setTimeout(() => setMsg(null), 5000); };

  useEffect(() => { if (zaloAccounts.length && !zaloAccounts.some(a => uidOf(a) === uid)) setUid(uidOf(zaloAccounts[0])); }, [zaloAccounts, uid]);

  const refresh = useCallback(async (withSettings = false) => {
    if (!uid) return;
    const r = await api().relayGet(uid);
    if (!r?.ok) return;
    setStatus(r.status); setPosts(r.posts || []); setFlags({ webOpen: !!r.webOpen, connected: !!r.connected });
    if (withSettings) { setDraft(r.settings); setSaved(JSON.stringify(r.settings)); }
    const l = await api().relayLogs(uid);
    if (l?.ok) setLogs(l.logs || []);
  }, [uid]);

  useEffect(() => {
    if (!uid) return;
    setDraft(null); setTestOut(null);
    refresh(true);
    loadGroups();
  }, [uid]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { const t = setInterval(() => refresh(false), 10000); return () => clearInterval(t); }, [refresh]);
  useEffect(() => {
    const off = api()?.onRelayUpdate?.((d: any) => { if (String(d?.uid) === uid) refresh(false); });
    return () => { try { off?.(); } catch {} };
  }, [uid, refresh]);

  const switchAccount = (next: string) => {
    if (dirty && !window.confirm('Cài đặt của tài khoản này chưa lưu. Bỏ thay đổi và chuyển tài khoản?')) return;
    setUid(next);
  };
  const set = (patch: Partial<Settings>) => setDraft(d => (d ? { ...d, ...patch } : d));
  const setRule = (id: string, patch: Partial<Rule>) => setDraft(d => (d ? { ...d, rules: d.rules.map(r => (r.id === id ? { ...r, ...patch } : r)) } : d));

  const save = async (next?: Settings) => {
    const s = next || draft;
    if (!s) return;
    if (s.enabled && !s.contact.trim()) { flash('Hãy viết phần liên hệ của anh/chị trước khi bật.', true); return; }
    for (const r of s.rules) {
      const both = r.sources.filter(g => r.targets.some(t => t.id === g.id));
      if (both.length) { flash(`Quy tắc "${r.name || 'chưa đặt tên'}": nhóm "${both[0].name}" vừa là nguồn vừa là đích.`, true); return; }
    }
    setBusy('save');
    const r = await api().relaySave(uid, s);
    setBusy('');
    if (!r?.ok) { flash(r?.error || 'Lưu lỗi', true); return; }
    setDraft(r.settings); setSaved(JSON.stringify(r.settings));
    flash('Đã lưu');
    refresh(false);
  };
  const toggle = () => { if (!draft) return; save({ ...draft, enabled: !draft.enabled }); };

  const addRule = () => set({ rules: [...(draft?.rules || []), { id: newId(), name: `Quy tắc ${(draft?.rules.length || 0) + 1}`, enabled: true, sources: [], targets: [], includeKw: '', excludeKw: '', onlySenders: '', minMedia: 0 }] });

  const postAction = async (id: string, action: string) => {
    if (action === 'delete' && !window.confirm('Xoá bài này khỏi kho (không gửi/đăng lại nữa)?')) return;
    const r = await api().relayPostAction(uid, id, action);
    if (!r?.ok) flash(r?.error || 'Lỗi', true);
    refresh(false);
  };
  const [editTg, setEditTg] = useState<{ postId: string; targets: Grp[] } | null>(null);
  const saveTargets = async (id: string, targets: Grp[] | null) => {
    setBusy('tg');
    try {
      const r = await api().relaySetTargets(uid, id, targets);
      if (!r?.ok) { flash(r?.error || 'Lỗi', true); return; }
      setEditTg(null); flash(`Đã lưu: bài này đăng vào ${(r.targets || []).length} nhóm`);
      refresh(false);
    } finally { setBusy(''); }
  };
  const [adding, setAdding] = useState<{ text: string; files: { path: string; name: string; size: number }[]; targets: Grp[]; rewrite: boolean } | null>(null);
  const openAdd = () => {
    const t = new Map<string, Grp>();
    for (const r of draft?.rules || []) if (r.enabled) for (const g of r.targets) t.set(g.id, g);
    setAdding({ text: '', files: [], targets: [...t.values()], rewrite: true });
  };
  const addFiles = (r: any) => {
    if (!r?.ok) { flash(r?.error || 'Không chọn được file', true); return; }
    const list = r.files || [];
    if (r.unreadable > 0 || (r.empty && !list.length)) flash('Có file không đọc được (thường là file đang nằm trên điện thoại / thẻ nhớ cắm qua USB). Hãy chép video vào máy tính rồi chọn lại.', true);
    if (list.length) setAdding(a => (a ? { ...a, files: [...a.files, ...list.filter((x: any) => !a.files.some(f => f.path === x.path))] } : a));
  };
  const pickFiles = async () => addFiles(await api().relayPickMedia());
  const [dragOver, setDragOver] = useState(false);
  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault(); setDragOver(false);
    const paths = Array.from(e.dataTransfer.files || []).map(f => api().pathForFile(f)).filter(Boolean);
    if (!paths.length) { flash('Không lấy được file vừa kéo vào. Hãy dùng nút "Chọn ảnh / video / file".', true); return; }
    addFiles(await api().relayFileInfo(paths));
  };
  const submitAdd = async () => {
    if (!adding) return;
    if (!adding.text.trim() && !adding.files.length) { flash('Bài cần có nội dung hoặc ảnh/video.', true); return; }
    if (!adding.targets.length) { flash('Hãy chọn ít nhất 1 nhóm đích.', true); return; }
    setBusy('add');
    const r = await api().relayAddPost(uid, { text: adding.text, files: adding.files.map(f => f.path), targets: adding.targets, rewrite: adding.rewrite });
    setBusy('');
    if (!r?.ok) { flash(r?.error || 'Lỗi', true); return; }
    setAdding(null);
    flash(draft?.enabled ? 'Đã thêm bài vào kho, app sẽ gửi theo lịch.' : 'Đã thêm bài vào kho. Lưu ý: Chuyển tin đang TẮT nên chưa gửi.');
    refresh(false);
  };
  const setActive = async (ids: string[], active: boolean) => {
    setPosts(ps => ps.map(p => (!ids.length || ids.includes(p.id) ? { ...p, active } : p)));
    const r = await api().relaySetActive(uid, ids, active);
    if (!r?.ok) flash(r?.error || 'Lỗi', true);
    refresh(false);
  };
  const pullRecent = async () => {
    setBusy('pull');
    const r = await api().relayPullRecent(uid, 24);
    setBusy('');
    if (!r?.ok) { flash(r?.error || 'Lỗi', true); return; }
    flash(`Đã đọc lại ${r.read} tin nhóm trong ${r.hours} giờ qua. Bài mới tìm được sẽ hiện ở đây sau ít giây.`);
    refresh(false);
  };
  const runTest = async () => {
    if (!testText.trim()) return;
    setBusy('test'); setTestOut(null);
    const r = await api().relayTestRewrite(uid, testText);
    setBusy('');
    if (!r?.ok) { flash(r?.error || 'AI lỗi', true); return; }
    setTestOut({ is_post: r.is_post, reason: r.reason, text: r.text });
  };

  const tabBtn = (id: typeof tab, label: string, Icon: React.ElementType, extra?: string) => (
    <button onClick={() => setTab(id)} className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer border transition-colors ${tab === id ? 'bg-[#D4AF37]/20 border-[#D4AF37]/50 text-[#F5E08F]' : 'border-white/10 text-slate-300 hover:bg-white/5'}`}>
      <Icon className="w-4 h-4" /> {label}{extra ? <span className="text-[10px] text-slate-400">{extra}</span> : null}
    </button>
  );
  const num = (v: number, on: (n: number) => void, w = 'w-20', step = 1) => (
    <input type="number" step={step} value={Number.isFinite(v) ? v : ''} onChange={e => on(Number(e.target.value))} className={`${input} ${w} py-1.5 text-center`} />
  );

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold text-white flex items-center gap-2"><Repeat2 className="w-5 h-5 text-[#D4AF37]" /> Chuyển tin nhóm</h2>
        <p className="text-xs text-slate-400 mt-1">Tự lấy bài đăng ở nhóm Zalo nguồn (A), AI viết lại cho dễ đọc và gắn phần liên hệ của anh/chị, rồi gửi sang các nhóm đích (B) — giữ nguyên toàn bộ ảnh, video, file.</p>
      </div>

      {!zaloAccounts.length ? (
        <div className={`${card} p-8 text-center text-sm text-slate-400`}>Chưa có tài khoản Zalo nào. Hãy đăng nhập tài khoản ở mục "Quản lý tài khoản" trước.</div>
      ) : (
        <>
          <div className={`${card} p-4 flex flex-col md:flex-row md:items-center gap-3`}>
            <label className="text-xs text-slate-300 font-semibold flex-shrink-0">Tài khoản Zalo</label>
            <select value={uid} onChange={e => switchAccount(e.target.value)} className={`${input} flex-1`}>
              {zaloAccounts.map(a => <option key={a.id} value={uidOf(a)}>{a.name}{a.phone ? ` (${a.phone})` : ''}</option>)}
            </select>
          </div>

          {!draft ? (
            <div className={`${card} p-8 flex justify-center`}><Loader2 className="w-5 h-5 animate-spin text-slate-400" /></div>
          ) : (
            <>
              {/* Bật/tắt + trạng thái */}
              <div className={`${card} p-4 space-y-3`}>
                <div className="flex flex-col md:flex-row md:items-center gap-3">
                  <button onClick={toggle} disabled={busy === 'save'} className={`flex items-center justify-center gap-2 px-4 py-2 rounded-lg font-bold text-sm cursor-pointer flex-shrink-0 ${draft.enabled ? 'bg-emerald-500 hover:bg-emerald-400 text-black' : 'bg-slate-700 hover:bg-slate-600 text-white'}`}>
                    <Power className="w-4 h-4" /> {draft.enabled ? 'Chuyển tin: ĐANG BẬT' : 'Chuyển tin: ĐANG TẮT'}
                  </button>
                  {status && (
                    <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-300">
                      <span>Hôm nay đã gửi <b className="text-white">{status.sent}</b> / {status.limit} tin</span>
                      <span>Bài mới chờ gửi: <b className="text-white">{status.pendingNew}</b></span>
                      <span>Đang chuẩn bị: <b className="text-white">{status.preparing}</b></span>
                      <span>Kho đăng lại: <b className="text-white">{status.library}</b> bài</span>
                      <span>Lần gửi gần nhất: <b className="text-white">{fmt(status.lastSentAt)}</b></span>
                      {status.sending && <span className="text-emerald-300 flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" /> Đang gửi...</span>}
                    </div>
                  )}
                </div>
                {draft.enabled && flags.webOpen && (
                  <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                    <PauseCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                    <span>Khung chat Zalo Web của tài khoản này đang mở trong tool nên app <b>tạm thời không lấy được bài mới</b> từ nhóm nguồn (Zalo chỉ cho 1 nơi nghe tin). Bài trong kho vẫn được gửi. Đóng khung chat thì app tự lấy bù.</span>
                  </div>
                )}
                {draft.enabled && !flags.webOpen && !flags.connected && (
                  <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                    <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                    <span>Bộ nghe tin nhắn của tài khoản này đang mất kết nối, app sẽ tự kết nối lại.</span>
                  </div>
                )}
                {draft.enabled && status && !status.inHours && (
                  <div className="flex items-start gap-2 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-xs text-sky-200">
                    <Clock className="w-4 h-4 flex-shrink-0 mt-0.5" />
                    <span>Ngoài khung giờ gửi ({draft.fromHour}h–{draft.toHour}h): vẫn lấy bài, sẽ gửi khi vào giờ.</span>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                {tabBtn('rules', 'Cài đặt & quy tắc', Repeat2, dirty ? '• chưa lưu' : undefined)}
                {tabBtn('posts', 'Kho bài', Images, `(${posts.length})`)}
                {tabBtn('log', 'Nhật ký', ScrollText)}
                {tabBtn('test', 'Thử viết lại', Sparkles)}
              </div>

              {msg && <div className={`text-xs px-3 py-2 rounded-lg border ${msg.bad ? 'border-rose-500/40 bg-rose-500/10 text-rose-200' : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'}`}>{msg.text}</div>}

              {tab === 'rules' && (
                <div className="space-y-4">
                  <div className={`${card} p-4 space-y-4`}>
                    <div className="space-y-2">
                      <div className="text-xs font-semibold text-slate-200">Nguồn bài để gửi</div>
                      <div className="grid md:grid-cols-3 gap-2">
                        {([
                          ['groups', 'Tự lấy bài ở nhóm A rồi gửi', 'Chỉ gửi bài lấy từ các nhóm nguồn trong quy tắc. Bài thêm tay vẫn nằm trong kho nhưng không gửi.'],
                          ['library', 'Chỉ gửi bài trong kho', 'Chỉ gửi bài anh/chị tự thêm vào kho. Không lấy bài từ nhóm A.'],
                          ['both', 'Cả hai nguồn', 'Lấy bài nhóm A và gửi cả bài trong kho — ưu tiên gửi hết bài trong kho trước.'],
                        ] as [SourceMode, string, string][]).map(([v, label, desc]) => (
                          <label key={v} className={`flex items-start gap-2 p-3 rounded-lg border cursor-pointer text-xs ${(draft.sourceMode || 'both') === v ? 'border-[#D4AF37]/60 bg-[#D4AF37]/10 text-[#F5E08F]' : 'border-white/10 text-slate-300 hover:bg-white/5'}`}>
                            <input type="checkbox" className="mt-0.5" checked={(draft.sourceMode || 'both') === v} onChange={() => set({ sourceMode: v })} />
                            <span><b>{label}</b><span className="block text-[11px] text-slate-400 font-normal mt-0.5">{desc}</span></span>
                          </label>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <div className="text-xs font-semibold text-slate-200">Phần liên hệ gắn cuối mỗi bài <span className="text-slate-400 font-normal">— riêng cho tài khoản này</span></div>
                      <textarea rows={3} value={draft.contact} onChange={e => set({ contact: e.target.value })} className={`${input} w-full`} placeholder={'VD:\n📞 Liên hệ: Phạm Đức Trường – 09xx xxx xxx (Zalo)\nMôi giới BĐS uy tín, hỗ trợ xem nhà 24/7'} />
                    </div>
                    <div className="grid md:grid-cols-2 gap-4 text-xs text-slate-300">
                      <div className="space-y-2">
                        <div className="font-semibold text-slate-200">Giới hạn gửi</div>
                        <div className="flex items-center gap-2">Tối đa {num(draft.dailyLimit, n => set({ dailyLimit: n }))} tin / ngày</div>
                        <div className="flex items-center gap-2">Mỗi tin cách nhau tối thiểu {num(draft.minGapMin, n => set({ minGapMin: n }), 'w-20', 0.5)} phút</div>
                        <div className="flex items-center gap-2">Chỉ gửi từ {num(draft.fromHour, n => set({ fromHour: n }), 'w-16')} h đến {num(draft.toHour, n => set({ toHour: n }), 'w-16')} h</div>
                        <div className="text-[11px] text-slate-400">1 tin = 1 bài gửi vào 1 nhóm. Thêm 0–60 giây ngẫu nhiên giữa các tin cho tự nhiên.</div>
                      </div>
                      <div className="space-y-2">
                        <label className="flex items-center gap-2 font-semibold text-slate-200 cursor-pointer">
                          <input type="checkbox" checked={draft.repost.enabled} onChange={e => set({ repost: { ...draft.repost, enabled: e.target.checked } })} /> Đăng lại (gửi trùng) để đủ tin trong ngày
                        </label>
                        <div className={`space-y-2 ${draft.repost.enabled ? '' : 'opacity-40 pointer-events-none'}`}>
                          <div className="flex flex-wrap items-center gap-2">Cùng 1 bài vào cùng 1 nhóm cách nhau ít nhất {num(draft.repost.minMinutes, n => set({ repost: { ...draft.repost, minMinutes: n } }), 'w-20')} phút</div>
                          <div className="flex flex-wrap items-center gap-2">Đăng lại bài trong vòng {num(draft.repost.keepDays, n => set({ repost: { ...draft.repost, keepDays: n } }), 'w-16')} ngày kể từ khi lấy <span className="text-[11px] text-slate-400">(bài lấy từ nhóm A; bài anh/chị tự thêm vào kho thì đăng lại mãi, không hết hạn)</span></div>
                        </div>
                        <div className="text-[11px] text-slate-400 leading-relaxed">
                          Bài mới luôn được gửi trước, ngay khi đủ khoảng cách. Khi không còn bài mới, app xoay vòng đăng lại các bài trong kho (bài gửi ít lần nhất trước), rải đều cho hết số tin còn lại đến cuối khung giờ. Mỗi lần đăng lại AI viết một kiểu khác, ảnh giữ nguyên.
                        </div>
                      </div>
                    </div>
                  </div>

                  {draft.rules.map((r, i) => (
                    <div key={r.id} className={`${card} p-4 space-y-3`}>
                      <div className="flex items-center gap-3">
                        <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer flex-shrink-0">
                          <input type="checkbox" checked={r.enabled} onChange={e => setRule(r.id, { enabled: e.target.checked })} /> Bật
                        </label>
                        <input value={r.name} onChange={e => setRule(r.id, { name: e.target.value })} className={`${input} flex-1 py-1.5`} placeholder={`Quy tắc ${i + 1}`} />
                        <button onClick={() => { if (window.confirm('Xoá quy tắc này?')) set({ rules: draft.rules.filter(x => x.id !== r.id) }); }} className="p-2 rounded-lg border border-white/10 text-slate-400 hover:text-rose-300 cursor-pointer" title="Xoá quy tắc"><Trash2 className="w-4 h-4" /></button>
                      </div>
                      <div className="grid md:grid-cols-2 gap-4">
                        <GroupPicker label="Nhóm nguồn (A)" hint="lấy bài từ đây" groups={groups} load={load} value={r.sources} onChange={v => setRule(r.id, { sources: v })} />
                        <GroupPicker label="Nhóm đích (B)" hint="gửi bài vào đây" groups={groups} load={load} value={r.targets} onChange={v => setRule(r.id, { targets: v })} />
                      </div>
                      <details className="text-xs text-slate-300">
                        <summary className="cursor-pointer text-slate-400 hover:text-slate-200">Bộ lọc (không bắt buộc)</summary>
                        <div className="grid md:grid-cols-2 gap-3 mt-3">
                          <div className="space-y-1">Chỉ lấy bài có 1 trong các từ (cách nhau dấu phẩy)<input value={r.includeKw} onChange={e => setRule(r.id, { includeKw: e.target.value })} className={`${input} w-full py-1.5`} placeholder="VD: bán, cho thuê, giá" /></div>
                          <div className="space-y-1">Bỏ bài có 1 trong các từ<input value={r.excludeKw} onChange={e => setRule(r.id, { excludeKw: e.target.value })} className={`${input} w-full py-1.5`} placeholder="VD: cần mua, tuyển" /></div>
                          <div className="space-y-1">Chỉ lấy bài của các UID Zalo (để trống = mọi người)<input value={r.onlySenders} onChange={e => setRule(r.id, { onlySenders: e.target.value })} className={`${input} w-full py-1.5`} /></div>
                          <div className="flex items-center gap-2">Bài phải có ít nhất {num(r.minMedia, n => setRule(r.id, { minMedia: n }), 'w-16')} ảnh/video</div>
                        </div>
                      </details>
                    </div>
                  ))}

                  <div className="flex flex-wrap gap-2">
                    <button onClick={addRule} className="flex items-center gap-2 px-4 py-2 rounded-lg border border-white/15 text-sm text-slate-200 hover:bg-white/5 cursor-pointer"><Plus className="w-4 h-4" /> Thêm quy tắc</button>
                    <button onClick={() => save()} disabled={!dirty || busy === 'save'} className="flex items-center gap-2 px-4 py-2 rounded-lg bg-[#D4AF37] hover:bg-[#e5c34a] disabled:opacity-40 text-black font-bold text-sm cursor-pointer">
                      {busy === 'save' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Lưu cài đặt
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-500">Quy tắc mới chỉ lấy bài đăng từ lúc lưu trở đi. Chỉ nên lấy bài từ những nhóm cho phép đăng lại.</p>
                </div>
              )}

              {tab === 'posts' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <button onClick={openAdd} disabled={!!adding} className="flex items-center gap-2 px-4 py-2 rounded-lg bg-[#D4AF37] hover:bg-[#e5c34a] disabled:opacity-40 text-black font-bold text-sm cursor-pointer">
                      <Plus className="w-4 h-4" /> Thêm bài
                    </button>
                    <button onClick={pullRecent} disabled={busy === 'pull'} className="flex items-center gap-2 px-4 py-2 rounded-lg border border-white/15 text-sm text-slate-200 hover:bg-white/5 disabled:opacity-40 cursor-pointer">
                      {busy === 'pull' ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCcw className="w-4 h-4" />} Lấy lại bài trong 24 giờ qua
                    </button>
                    <span className="text-[11px] text-slate-400">Dùng khi nhóm nguồn có bài đăng trước lúc tạo quy tắc, hoặc lúc app đang tắt.</span>
                  </div>
                  {posts.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
                      <span>Đang chọn đăng <b className="text-white">{posts.filter(p => p.active).length}</b> / {posts.length} bài — chỉ bài có dấu tick mới được gửi và đăng lại.</span>
                      <button onClick={() => setActive([], true)} className="px-2 py-1 rounded-lg border border-white/15 hover:bg-white/5 cursor-pointer">Chọn tất cả</button>
                      <button onClick={() => setActive([], false)} className="px-2 py-1 rounded-lg border border-white/15 hover:bg-white/5 cursor-pointer">Bỏ chọn tất cả</button>
                    </div>
                  )}
                  {adding && (
                    <div onDragOver={e => { e.preventDefault(); setDragOver(true); }} onDragLeave={() => setDragOver(false)} onDrop={onDrop} className={`${card} p-4 space-y-3 ${dragOver ? 'border-emerald-400 bg-emerald-500/5' : 'border-[#D4AF37]/40'}`}>
                      <div className="text-sm font-bold text-white">Thêm bài vào kho</div>
                      <textarea rows={6} value={adding.text} onChange={e => setAdding({ ...adding, text: e.target.value })} className={`${input} w-full`} placeholder="Nội dung bài đăng (phần liên hệ của anh/chị sẽ tự gắn ở cuối)..." />
                      <div className="space-y-2">
                        <button onClick={pickFiles} className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-white/15 text-xs text-slate-200 hover:bg-white/5 cursor-pointer"><Images className="w-4 h-4" /> Chọn ảnh / video / file</button>
                        {adding.files.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {adding.files.map(f => (
                              <span key={f.path} className="text-[11px] px-2 py-1 rounded-lg border border-white/15 text-slate-200 flex items-center gap-1">
                                {/\.(mp4|mov|m4v)$/i.test(f.name) ? <Video className="w-3 h-3" /> : /\.(jpe?g|png|webp|gif)$/i.test(f.name) ? <Images className="w-3 h-3" /> : <FileText className="w-3 h-3" />}
                                {f.name} <span className="text-slate-500">({(f.size / 1048576).toFixed(1)} MB)</span>
                                <button onClick={() => setAdding({ ...adding, files: adding.files.filter(x => x.path !== f.path) })} className="cursor-pointer text-slate-400 hover:text-white">×</button>
                              </span>
                            ))}
                          </div>
                        )}
                        <div className="text-[11px] text-slate-500">Có thể kéo thả ảnh/video từ máy vào khung này. Ảnh gửi thành album theo đúng thứ tự đã chọn. Video .mp4 / .mov / .m4v phát được ngay trên Zalo; các đuôi video khác (avi, mkv, wmv...) Zalo chỉ nhận dạng file đính kèm.</div>
                      </div>
                      <GroupPicker label="Gửi vào nhóm" hint="mặc định là các nhóm đích trong quy tắc" groups={groups} load={load} value={adding.targets} onChange={v => setAdding({ ...adding, targets: v })} />
                      <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                        <input type="checkbox" checked={adding.rewrite} onChange={e => setAdding({ ...adding, rewrite: e.target.checked })} /> Cho AI viết lại cho dễ đọc (giữ nguyên thông tin; mỗi lần đăng lại viết một kiểu khác). Bỏ tick để giữ nguyên chữ của anh/chị.
                      </label>
                      <div className="flex gap-2">
                        <button onClick={submitAdd} disabled={busy === 'add'} className="flex items-center gap-2 px-4 py-2 rounded-lg bg-[#D4AF37] hover:bg-[#e5c34a] disabled:opacity-40 text-black font-bold text-sm cursor-pointer">
                          {busy === 'add' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} {busy === 'add' ? (adding.rewrite && adding.text.trim() ? 'AI đang viết lại...' : 'Đang thêm...') : 'Thêm vào kho'}
                        </button>
                        <button onClick={() => setAdding(null)} disabled={busy === 'add'} className="px-4 py-2 rounded-lg border border-white/15 text-sm text-slate-300 hover:bg-white/5 cursor-pointer">Huỷ</button>
                      </div>
                    </div>
                  )}
                  {!posts.length && <div className={`${card} p-8 text-center text-sm text-slate-400`}>Chưa có bài nào. Khi nhóm nguồn có bài mới, bài sẽ hiện ở đây.</div>}
                  {posts.map(p => {
                    const st = STATUS[p.status] || [p.status, 'text-slate-300 border-white/15'];
                    return (
                      <div key={p.id} className={`${card} p-4 space-y-3 ${p.active ? '' : 'opacity-60'}`}>
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className={`px-2 py-0.5 rounded-md border ${st[1]}`}>{st[0]}</span>
                          {!p.active && <span className="px-2 py-0.5 rounded-md border border-white/15 text-slate-400">Không đăng</span>}
                          <span className="text-slate-300">{fmt(p.at)} · {p.source.id === 'manual' ? <b className="text-[#F5E08F]">Bài thêm tay</b> : <>từ <b className="text-white">{p.source.name}</b></>}{p.sender?.name ? ` · ${p.sender.name}` : ''}</span>
                          <span className="text-slate-400 flex items-center gap-2">
                            <span className="flex items-center gap-1"><Images className="w-3.5 h-3.5" />{p.images}</span>
                            {p.videos > 0 && <span className="flex items-center gap-1"><Video className="w-3.5 h-3.5" />{p.videos}</span>}
                            {p.files > 0 && <span className="flex items-center gap-1"><FileText className="w-3.5 h-3.5" />{p.files}</span>}
                          </span>
                          <div className="ml-auto flex gap-1.5">
                            {(p.status === 'error' || p.sends.some(s => s.dead)) && <button onClick={() => postAction(p.id, 'retry')} className="px-2 py-1 rounded-lg border border-white/15 text-slate-200 hover:bg-white/5 cursor-pointer flex items-center gap-1"><RotateCcw className="w-3.5 h-3.5" /> Thử lại</button>}
                            {p.status === 'skipped' && <button onClick={() => postAction(p.id, 'force')} className="px-2 py-1 rounded-lg border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10 cursor-pointer flex items-center gap-1"><Send className="w-3.5 h-3.5" /> Vẫn gửi bài này</button>}
                            <button onClick={() => postAction(p.id, 'delete')} className="px-2 py-1 rounded-lg border border-white/15 text-slate-400 hover:text-rose-300 cursor-pointer flex items-center gap-1"><Trash2 className="w-3.5 h-3.5" /> Xoá</button>
                          </div>
                        </div>
                        {p.reason && <div className="text-xs text-slate-400">Ghi chú: {p.reason}</div>}
                        <div className="flex gap-2 overflow-x-auto">
                          {/* Ảnh đại diện có ô tick: tick = chọn đăng bài này */}
                          <label className={`relative h-20 min-w-[5rem] flex-shrink-0 rounded-lg border-2 cursor-pointer overflow-hidden flex items-center justify-center ${p.active ? 'border-emerald-400' : 'border-white/15'}`} title={p.active ? 'Đang chọn đăng — bấm để bỏ' : 'Bấm để chọn đăng bài này'}>
                            {p.thumbs[0] ? <img src={`data:image/jpeg;base64,${p.thumbs[0]}`} className="h-full" />
                              : <span className="px-3 text-slate-400 flex flex-col items-center gap-1 text-[11px]">{p.videos ? <><Video className="w-6 h-6" />Video</> : p.files ? <><FileText className="w-6 h-6" />File</> : <><FileText className="w-6 h-6" />Chữ</>}</span>}
                            <input type="checkbox" checked={p.active} onChange={e => setActive([p.id], e.target.checked)} className="absolute top-1.5 left-1.5 w-5 h-5 cursor-pointer accent-emerald-500" />
                          </label>
                          {p.thumbs.slice(1).map((t, i) => <img key={i} src={`data:image/jpeg;base64,${t}`} className="h-20 rounded-lg border border-white/10" />)}
                          {p.images > p.thumbs.length && <div className="h-20 px-3 flex items-center text-xs text-slate-400 border border-white/10 rounded-lg">+{p.images - p.thumbs.length} ảnh</div>}
                        </div>
                        <div className="grid md:grid-cols-2 gap-3 text-xs">
                          <div><div className="text-slate-400 mb-1">Bài gốc</div><div className="whitespace-pre-wrap text-slate-300 max-h-48 overflow-y-auto rounded-lg bg-slate-950/60 p-2">{p.text || '(chỉ có ảnh/video)'}</div></div>
                          <div><div className="text-slate-400 mb-1">{p.source.id === 'manual' && p.aiText === p.text ? 'Nội dung gửi' : 'AI viết lại (lần đầu)'}</div><div className="whitespace-pre-wrap text-slate-100 max-h-48 overflow-y-auto rounded-lg bg-slate-950/60 p-2">{p.aiText || '—'}</div></div>
                        </div>
                        {p.status !== 'skipped' && (
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            <span className="text-slate-400 mr-1">Nhóm đăng{p.customTargets && p.source.id !== 'manual' ? ' (đã chỉnh riêng)' : p.source.id !== 'manual' ? ' (theo quy tắc)' : ''}:</span>
                            {p.sends.map(s => (
                              <span key={s.gid} className={`px-2 py-1 rounded-lg border ${s.dead ? 'border-rose-500/40 text-rose-300' : s.count ? 'border-emerald-500/40 text-emerald-300' : 'border-white/15 text-slate-400'}`}>
                                {s.count ? <CheckCircle2 className="w-3 h-3 inline mr-1" /> : <Clock className="w-3 h-3 inline mr-1" />}{s.name}: {s.dead ? 'ngừng (lỗi)' : s.count ? `${s.count} lần, gần nhất ${fmt(s.lastAt)}` : 'chờ gửi'}
                              </span>
                            ))}
                            {!p.sends.length && <span className="text-rose-300">chưa có nhóm nào</span>}
                            {editTg?.postId !== p.id && (
                              <button onClick={() => setEditTg({ postId: p.id, targets: p.sends.map(s => ({ id: s.gid, name: s.name })) })}
                                className="px-2 py-1 rounded-lg border border-[#D4AF37]/50 text-[#F5E08F] hover:bg-[#D4AF37]/10 cursor-pointer flex items-center gap-1">
                                <Pencil className="w-3 h-3" /> Sửa nhóm đăng
                              </button>
                            )}
                          </div>
                        )}
                        {editTg?.postId === p.id && (
                          <div className="rounded-xl border border-[#D4AF37]/40 bg-slate-950/60 p-3 space-y-2">
                            <GroupPicker label="Đăng bài này vào nhóm" hint="tick nhóm muốn đăng, bỏ tick nhóm thôi đăng; nhóm mới thêm sẽ được gửi như bài mới" groups={groups} load={load} value={editTg.targets} onChange={v => setEditTg({ ...editTg, targets: v })} />
                            <div className="flex flex-wrap gap-2">
                              <button onClick={() => saveTargets(p.id, editTg.targets)} disabled={!editTg.targets.length || busy === 'tg'}
                                className="px-3 py-1.5 rounded-lg bg-[#D4AF37] text-slate-950 text-xs font-bold cursor-pointer disabled:opacity-40">Lưu nhóm đăng ({editTg.targets.length})</button>
                              {p.source.id !== 'manual' && p.customTargets && (
                                <button onClick={() => saveTargets(p.id, null)} disabled={busy === 'tg'} className="px-3 py-1.5 rounded-lg border border-white/15 text-slate-300 text-xs cursor-pointer">Theo lại nhóm đích của quy tắc</button>
                              )}
                              <button onClick={() => setEditTg(null)} className="px-3 py-1.5 rounded-lg border border-white/15 text-slate-300 text-xs cursor-pointer">Huỷ</button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {tab === 'log' && (
                <div className={`${card} divide-y divide-white/5`}>
                  {!logs.length && <div className="p-8 text-center text-sm text-slate-400">Chưa có hoạt động.</div>}
                  {logs.map(l => {
                    const a = ACTIONS[l.action] || [l.action, 'text-slate-300 border-white/15'];
                    return (
                      <div key={l.id} className="p-3 text-xs space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`px-2 py-0.5 rounded-md border ${a[1]}`}>{a[0]}</span>
                          <span className="text-slate-400">{fmt(l.at)}</span>
                          {l.sourceName && <span className="text-slate-300">từ <b>{l.sourceName}</b></span>}
                          {l.targetName && <span className="text-slate-300">→ <b>{l.targetName}</b></span>}
                          {l.sender && <span className="text-slate-400">· {l.sender}</span>}
                        </div>
                        {l.note && <div className="text-slate-300">{l.note}</div>}
                        {l.text && <details><summary className="cursor-pointer text-slate-500">Nội dung</summary><div className="whitespace-pre-wrap text-slate-300 mt-1 rounded-lg bg-slate-950/60 p-2">{l.text}</div></details>}
                      </div>
                    );
                  })}
                </div>
              )}

              {tab === 'test' && (
                <div className={`${card} p-4 space-y-3`}>
                  <div className="text-xs text-slate-300">Dán thử một bài đăng để xem AI nhận biết và viết lại thế nào (kèm phần liên hệ đã lưu). Không gửi đi đâu.</div>
                  <textarea rows={6} value={testText} onChange={e => setTestText(e.target.value)} className={`${input} w-full`} placeholder="Dán nội dung bài đăng ở nhóm nguồn..." />
                  <button onClick={runTest} disabled={busy === 'test' || !testText.trim()} className="flex items-center gap-2 px-4 py-2 rounded-lg bg-[#D4AF37] hover:bg-[#e5c34a] disabled:opacity-40 text-black font-bold text-sm cursor-pointer">
                    {busy === 'test' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />} Viết lại thử
                  </button>
                  {testOut && (
                    testOut.is_post
                      ? <div className="whitespace-pre-wrap text-sm text-slate-100 rounded-lg bg-slate-950/60 p-3 border border-emerald-500/30">{testOut.text}</div>
                      : <div className="text-xs text-amber-200 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3">AI cho rằng đây không phải bài thông tin nên sẽ bỏ qua: {testOut.reason}</div>
                  )}
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

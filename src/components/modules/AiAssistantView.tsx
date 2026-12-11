// Trợ lý AI: kho tài liệu + kho ảnh riêng cho từng tài khoản Zalo, chat thử,
// tự trả lời khách thật (bật theo từng tài khoản), danh sách "Cần anh xử lý" và nhật ký AI.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePersisted } from '../../utils/usePersisted';
import {
  Bot, BookOpen, Images, MessageCircle, Save, Plus, Trash2, Sparkles, Send, RotateCcw,
  AlertTriangle, CheckCircle2, Loader2, UserRound, Store, FileUp, BellRing, ScrollText, Power, PauseCircle, Ban, BookmarkPlus, Contact2, RefreshCw, CalendarDays, FolderOpen,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { BookingPanel } from './BookingPanel';
import { MediaPanel } from './MediaPanel';
import { ZaloLabelsBox } from './ZaloLabelsBox';
import { AutoExtrasBox } from './AutoExtrasBox';

const api = () => (window as any).electronAPI;

type KbFields = { shop_name: string; tone: string; about: string; products: string; faq: string; policies: string; notes: string };
interface KbImage { id: string; title: string; description: string; tags: string[]; send_when: string; note?: string; thumb: string; described?: boolean; source_name?: string }
interface KbView { uid: string; kb: KbFields; images: KbImage[]; settings: { enabled: boolean; mode: string }; updated_at: number }
interface Usage { month: string; replies: number; images: number; reply_limit: number | null; image_limit: number | null }
interface ChatMsg {
  from: 'customer' | 'shop';
  text: string;
  image_ids?: string[];
  images?: { id: string; title: string; thumb: string }[];
  meta?: { intent: string; confidence: string; handoff: boolean; handoff_reason: string; ms?: number; model?: string };
}

const FIELDS: { key: keyof KbFields; label: string; rows: number; placeholder: string }[] = [
  { key: 'shop_name', label: 'Tên shop', rows: 1, placeholder: 'VD: Milkyway Mỹ phẩm' },
  { key: 'tone', label: 'Cách xưng hô, giọng văn', rows: 2, placeholder: 'VD: Gọi khách là "chị", xưng "em". Thân thiện, ngắn gọn, hay dùng "dạ", "ạ". Không dùng icon quá nhiều.' },
  { key: 'about', label: 'Giới thiệu shop', rows: 3, placeholder: 'Shop bán gì, ở đâu, giờ làm việc, số điện thoại/địa chỉ muốn cho khách biết...' },
  { key: 'products', label: 'Sản phẩm / dịch vụ và bảng giá', rows: 8, placeholder: 'Mỗi dòng một sản phẩm, VD:\n- Kem chống nắng A 50ml: 350.000đ (mua 2 tặng 1 sữa rửa mặt mini)\n- Serum B 30ml: 520.000đ' },
  { key: 'faq', label: 'Câu hỏi thường gặp', rows: 6, placeholder: 'VD:\nHỏi: Có ship COD không?\nĐáp: Dạ có, ship COD toàn quốc, phí 30k, đơn từ 500k miễn phí ship.' },
  { key: 'policies', label: 'Chính sách (giao hàng, thanh toán, đổi trả, bảo hành)', rows: 5, placeholder: 'Thời gian giao, phí ship, cách thanh toán (chuyển khoản/COD), đổi trả trong bao nhiêu ngày...' },
  { key: 'notes', label: 'Lưu ý riêng cho trợ lý', rows: 3, placeholder: 'VD: Không tự giảm giá. Khách hỏi sỉ thì xin số điện thoại để chủ shop gọi lại.' },
];

const INTENT_NAMES: Record<string, string> = {
  chao_hoi: 'Chào hỏi', hoi_gia: 'Hỏi giá', hoi_san_pham: 'Hỏi sản phẩm', hoi_giao_hang: 'Giao hàng/thanh toán',
  dat_hang: 'Muốn mua', khieu_nai: 'Khiếu nại', hoi_khac: 'Câu hỏi khác', ngoai_pham_vi: 'Ngoài phạm vi',
  tan_gau: 'Tán gẫu', gap_nguoi_that: 'Muốn gặp người thật',
};
interface AutoState { auto: { enabled: boolean; hold_message: string; excluded: string[]; catchup_hours?: number; label_customer?: string; label_booked?: string; report_on?: boolean; report_hour?: number; remind_on?: boolean; remind_template?: string; followup_hours?: number }; webOpen: boolean; connected: boolean; paused: { threadId: string; name: string; until: number; reason: string }[] }
interface AutoLog { id: string; at: number; uid: string; threadId: string; name?: string; action: string; customer?: string; reply?: string; images?: string[]; intent?: string; confidence?: string; model?: string; ms?: number; note?: string }
interface Handoff { id: string; at: number; uid: string; threadId: string; name?: string; kind: string; reason: string; lastText?: string; reply?: string; count?: number; status: string }
const ACTIONS: Record<string, [string, string]> = {
  replied: ['Đã trả lời', 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10'],
  reacted: ['Thả cảm xúc', 'text-pink-300 border-pink-500/40 bg-pink-500/10'],
  handoff: ['Chuyển cho anh/chị', 'text-amber-300 border-amber-500/40 bg-amber-500/10'],
  skip_chitchat: ['Bỏ qua (tán gẫu)', 'text-slate-300 border-white/15'],
  skip_sticker: ['Bỏ qua (sticker)', 'text-slate-300 border-white/15'],
  skip_excluded: ['Bỏ qua (danh sách loại trừ)', 'text-slate-300 border-white/15'],
  skip_paused: ['AI đang nghỉ với khách này', 'text-slate-300 border-white/15'],
  skip_old: ['Tin cũ, không trả lời', 'text-sky-300 border-sky-500/40 bg-sky-500/10'],
  owner_reply: ['Anh/chị tự nhắn', 'text-sky-300 border-sky-500/40 bg-sky-500/10'],
  catchup: ['Trả lời bù tin lúc tắt app', 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10'],
  alert_sent: ['Đã nhắn Zalo báo người xác nhận', 'text-amber-300 border-amber-500/40 bg-amber-500/10'],
  labeled: ['Đã gắn thẻ Zalo', 'text-violet-300 border-violet-500/40 bg-violet-500/10'],
  label_skip: ['Giữ thẻ anh/chị tự gắn', 'text-slate-300 border-white/15'],
  label_error: ['Chưa gắn được thẻ', 'text-rose-300 border-rose-500/40 bg-rose-500/10'],
  double_block: ['Chặn chốt trùng phòng', 'text-orange-300 border-orange-500/40 bg-orange-500/10'],
  deposit_cancelled: ['Đã hủy đơn', 'text-rose-300 border-rose-500/40 bg-rose-500/10'],
  report_sent: ['Đã gửi báo cáo sáng', 'text-sky-300 border-sky-500/40 bg-sky-500/10'],
  remind_sent: ['Đã nhắc khách nhận phòng', 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10'],
  remind_skip: ['Không nhắc (anh/chị đang nhắn)', 'text-slate-300 border-white/15'],
  followup: ['Nhắn lại khách im lặng', 'text-amber-300 border-amber-500/40 bg-amber-500/10'],
  followup_skip: ['Không cần nhắn lại', 'text-slate-300 border-white/15'],
  aborted: ['Dừng gửi', 'text-slate-300 border-white/15'],
  error: ['Lỗi', 'text-rose-300 border-rose-500/40 bg-rose-500/10'],
};
const fmtTime = (t: number) => new Date(t).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });
const CONF: Record<string, [string, string]> = {
  cao: ['Chắc chắn', 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10'],
  trung_binh: ['Khá chắc', 'text-amber-300 border-amber-500/40 bg-amber-500/10'],
  thap: ['Không chắc', 'text-rose-300 border-rose-500/40 bg-rose-500/10'],
};

const uidOf = (a: any) => String(a?.zaloId || String(a?.id || '').replace(/^zacc-/, ''));

export const AiAssistantView: React.FC = () => {
  const { accounts } = useApp();
  const zaloAccounts = useMemo(() => accounts.filter(a => /^\d{3,25}$/.test(uidOf(a))), [accounts]);
  const [uid, setUid] = usePersisted<string>('ai_uid', '');
  const [tab, setTab] = usePersisted<'docs' | 'images' | 'media' | 'booking' | 'chat' | 'handoff' | 'log' | 'profiles'>('ai_tab', 'docs');
  const [auto, setAuto] = useState<AutoState | null>(null);
  const [holdDraft, setHoldDraft] = useState('');
  const [logs, setLogs] = useState<AutoLog[]>([]);
  const [handoffs, setHandoffs] = useState<Handoff[]>([]);
  const [openCount, setOpenCount] = useState(0);
  const [faqEdit, setFaqEdit] = useState<{ id: string; q: string; a: string } | null>(null);
  const [data, setData] = useState<KbView | null>(null);
  const [draft, setDraft] = useState<KbFields | null>(null);
  const [summary, setSummary] = useState<Record<string, { fields: number; images: number }>>({});
  const [usage, setUsage] = useState<Usage | null>(null);
  const [usageErr, setUsageErr] = useState('');
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState('');
  const [progress, setProgress] = useState<{ done: number; total: number; name?: string; kind?: string } | null>(null);
  const [autoDescribe, setAutoDescribe] = usePersisted<boolean>('ai_auto_describe', true);
  const [editing, setEditing] = useState<string>('');
  const [added, setAdded] = useState<string[]>([]);
  const [chat, setChat] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState('');
  const chatEnd = useRef<HTMLDivElement>(null);

  const dirty = !!(data && draft && JSON.stringify(data.kb) !== JSON.stringify(draft));
  const flash = (text: string, bad = false) => { setMsg({ text, bad }); setTimeout(() => setMsg(m => (m?.text === text ? null : m)), 6000); };

  const refreshUsage = useCallback(async () => {
    const r = await api()?.aiUsage?.();
    if (r?.ok) { setUsage(r.usage); setUsageErr(r.configured === false ? 'Máy chủ chưa cài khoá AI.' : r.enabled === false ? 'Trợ lý AI đang tạm tắt trên máy chủ.' : ''); }
    else setUsageErr(r?.error || '');
  }, []);
  const refreshSummary = useCallback(async () => {
    const r = await api()?.aiSummary?.();
    if (r?.ok) setSummary(r.accounts || {});
  }, []);

  useEffect(() => { refreshUsage(); refreshSummary(); }, []);
  useEffect(() => { if (zaloAccounts.length && !zaloAccounts.some(a => uidOf(a) === uid)) setUid(uidOf(zaloAccounts[0])); }, [zaloAccounts, uid]);
  useEffect(() => api()?.onAiProgress?.((p: any) => { if (p.uid === uid) setProgress(p.done >= p.total ? null : p); }), [uid]);

  useEffect(() => {
    if (!uid) return;
    let alive = true;
    setData(null); setDraft(null); setChat([]); setEditing(''); setAdded([]);
    api()?.aiGetKb?.(uid).then((r: any) => {
      if (!alive) return;
      if (r?.ok) { setData(r); setDraft({ ...r.kb }); } else flash(r?.error || 'Không mở được kho', true);
    });
    return () => { alive = false; };
  }, [uid]);

  useEffect(() => { chatEnd.current?.scrollIntoView({ behavior: 'smooth' }); }, [chat]);

  // ---- Tự trả lời ----
  const refreshAuto = useCallback(async () => {
    if (!uid) return;
    const r = await api()?.aiGetAuto?.(uid);
    if (r?.ok) { setAuto(r); setHoldDraft(h => h || r.auto.hold_message); }
  }, [uid]);
  const refreshLists = useCallback(async () => {
    const [l, h] = await Promise.all([api()?.aiAutoLogs?.({ uid, limit: 300 }), api()?.aiHandoffs?.({})]);
    if (l?.ok) setLogs(l.logs);
    if (h?.ok) { setHandoffs(h.handoffs); setOpenCount(h.open); }
  }, [uid]);
  useEffect(() => { setAuto(null); setHoldDraft(''); refreshAuto(); refreshLists(); }, [uid]);
  useEffect(() => { const t = setInterval(refreshAuto, 8000); return () => clearInterval(t); }, [refreshAuto]);
  useEffect(() => api()?.onAiAuto?.((ch: string) => {
    if (ch === 'ai:open-handoffs') setTab('handoff');
    refreshLists();
  }), [refreshLists]);

  const toggleAuto = async () => {
    if (!auto) return;
    const next = !auto.auto.enabled;
    if (next && !window.confirm('Bật tự trả lời: AI sẽ tự nhắn trả lời MỌI khách nhắn tin 1-1 tới tài khoản này (chỉ trả lời công việc, bỏ qua tán gẫu và nhóm). Bật ngay?')) return;
    const r = await api().aiSetAuto(uid, { enabled: next });
    if (r?.ok) { flash(next ? 'Đã bật tự trả lời cho tài khoản này' : 'Đã tắt tự trả lời'); refreshAuto(); refreshSummary(); } else flash(r?.error || 'Có lỗi', true);
  };
  const saveHold = async () => {
    const r = await api().aiSetAuto(uid, { hold_message: holdDraft });
    if (r?.ok) { flash('Đã lưu tin giữ chân'); refreshAuto(); } else flash(r?.error || 'Có lỗi', true);
  };
  const excludeCustomer = async (threadId: string, name?: string) => {
    if (!auto || !window.confirm(`AI sẽ không trả lời "${name || threadId}" nữa. Đồng ý?`)) return;
    const r = await api().aiSetAuto(uid, { excluded: [...auto.auto.excluded, threadId] });
    if (r?.ok) { flash('Đã thêm vào danh sách AI không trả lời'); refreshAuto(); }
  };
  const unexclude = async (threadId: string) => {
    if (!auto) return;
    const r = await api().aiSetAuto(uid, { excluded: auto.auto.excluded.filter(x => x !== threadId) });
    if (r?.ok) refreshAuto();
  };
  const resumeThread = async (threadId: string) => { await api().aiResumeThread(uid, threadId); refreshAuto(); };
  const resolve = async (id: string) => { const r = await api().aiResolveHandoff(id); if (r?.ok) refreshLists(); };
  const saveFaq = async () => {
    if (!faqEdit || !faqEdit.q.trim() || !faqEdit.a.trim()) return;
    if (dirty) { flash('Kho tài liệu đang có thay đổi chưa lưu, hãy lưu trước.', true); return; }
    const r = await api().aiSaveFaq(uid, faqEdit.q, faqEdit.a);
    if (apply(r)) {
      setDraft({ ...r.kb }); setFaqEdit(null); flash('Đã lưu vào "Câu hỏi thường gặp" — lần sau khách hỏi câu này AI tự trả lời');
      if (faqEdit.id.startsWith('h:')) resolve(faqEdit.id.slice(2));
    }
  };
  const nameOfAccount = (u: string) => zaloAccounts.find(a => uidOf(a) === u)?.name || u;

  const apply = (r: any) => { if (r?.ok) { setData(r); return true; } flash(r?.error || 'Có lỗi', true); return false; };

  const switchAccount = (next: string) => {
    if (dirty && !window.confirm('Tài liệu của tài khoản này chưa lưu. Bỏ thay đổi và chuyển tài khoản?')) return;
    setUid(next);
  };

  const saveDocs = async () => {
    if (!draft) return;
    setBusy('save');
    const r = await api().aiSaveKb(uid, { kb: draft });
    setBusy('');
    if (apply(r)) { setDraft({ ...r.kb }); setAdded([]); flash('Đã lưu tài liệu'); refreshSummary(); }
  };

  const importDocs = async () => {
    if (!draft) return;
    setBusy('import'); setMsg(null);
    const r = await api().aiImportDocs(uid, draft);
    setBusy(''); setProgress(null);
    if (r?.cancelled) return;
    if (!r?.ok) { setMsg({ text: [r?.error, ...(r?.errors || [])].filter(Boolean).join(' ') || 'Không đọc được tài liệu', bad: true }); return; }
    const next = { ...draft };
    const keys: (keyof KbFields)[] = [];
    for (const k of ['about', 'products', 'faq', 'policies', 'notes'] as (keyof KbFields)[]) {
      const add = String(r.result?.[k] || '').trim();
      if (!add) continue;
      next[k] = next[k].trim() ? `${next[k].trim()}\n\n${add}` : add;
      keys.push(k);
    }
    setDraft(next);
    setAdded(keys);
    if (r.usage) setUsage(r.usage);
    const warn = r.errors?.length ? `
Chưa đọc được: ${r.errors.join(' · ')}` : '';
    // Không tự ẩn: để anh/chị đọc kỹ file nào đã nạp, file nào lỗi
    setMsg({
      text: keys.length
        ? `AI đã đọc ${r.files?.length || 0}/${r.total || r.files?.length || 0} file và điền thêm vào ${keys.length} mục. Kiểm tra lại rồi bấm "Lưu tài liệu".${warn}`
        : `AI không tìm thấy thông tin mới trong file.${warn}`,
      bad: !keys.length || !!r.errors?.length,
    });
  };

  const addImages = async () => {
    setBusy('add');
    const r = await api().aiAddImages(uid, { autoDescribe });
    setBusy(''); setProgress(null);
    if (r?.cancelled) return;
    if (apply(r)) {
      flash(r.errors?.length ? `Đã thêm ${r.added.length} ảnh. ${r.errors.join(' ')}` : `Đã thêm ${r.added.length} ảnh${autoDescribe ? ', AI đã mô tả' : ''}.`, !!r.errors?.length);
      refreshSummary(); refreshUsage();
    }
  };

  const redescribe = async (id: string) => {
    setBusy('desc:' + id);
    const r = await api().aiRedescribe(uid, id);
    setBusy('');
    if (apply(r)) { r.error ? flash(r.error, true) : flash('AI đã mô tả lại ảnh'); refreshUsage(); }
  };

  const updateImage = async (id: string, patch: Partial<KbImage>) => {
    const r = await api().aiUpdateImage(uid, id, patch);
    if (apply(r)) flash('Đã lưu ảnh');
  };

  const deleteImage = async (img: KbImage) => {
    if (!window.confirm(`Xoá ảnh "${img.title}" khỏi kho?`)) return;
    if (apply(await api().aiDeleteImage(uid, img.id))) refreshSummary();
  };

  const copyFrom = async (fromUid: string) => {
    if (!fromUid) return;
    const from = zaloAccounts.find(a => uidOf(a) === fromUid);
    if (!window.confirm(`Chép toàn bộ tài liệu và ảnh từ "${from?.name || fromUid}" sang tài khoản này? Kho hiện tại của tài khoản này sẽ bị thay thế.`)) return;
    const r = await api().aiCopyKb(fromUid, uid);
    if (apply(r)) { setDraft({ ...r.kb }); flash('Đã chép kho'); refreshSummary(); }
  };

  const sendTest = async () => {
    const text = input.trim();
    if (!text || busy === 'chat') return;
    if (dirty) { flash('Hãy bấm "Lưu tài liệu" trước để AI dùng bản mới nhất.', true); return; }
    const history: ChatMsg[] = [...chat, { from: 'customer', text }];
    setChat(history); setInput(''); setBusy('chat');
    const r = await api().aiTestReply(uid, history.map(m => ({ from: m.from, text: m.text, image_ids: m.image_ids })));
    setBusy('');
    if (!r?.ok) { flash(r?.error || 'AI chưa trả lời được', true); return; }
    setChat(h => [...h, {
      from: 'shop', text: r.result.reply, image_ids: r.result.image_ids, images: r.images,
      meta: { intent: r.result.intent, confidence: r.result.confidence, handoff: r.result.handoff, handoff_reason: r.result.handoff_reason, ms: r.ms, model: r.model },
    }]);
    if (r.usage) setUsage(r.usage);
  };

  const account = zaloAccounts.find(a => uidOf(a) === uid);
  const card = 'rounded-2xl border border-white/10 bg-slate-900/50 backdrop-blur';
  const tabBtn = (id: typeof tab, label: string, Icon: React.ElementType, extra?: string) => (
    <button onClick={() => setTab(id)} className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer border transition-colors ${tab === id ? 'bg-[#D4AF37]/20 border-[#D4AF37]/50 text-[#F5E08F]' : 'border-white/10 text-slate-300 hover:bg-white/5'}`}>
      <Icon className="w-4 h-4" /> {label}{extra ? <span className="text-[10px] text-slate-400">{extra}</span> : null}
    </button>
  );

  return (
    <div className="space-y-5">
      {/* Tiêu đề */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2"><Bot className="w-5 h-5 text-[#D4AF37]" /> Trợ lý AI</h2>
          <p className="text-xs text-slate-400 mt-1">Mỗi tài khoản Zalo có kho tài liệu và kho ảnh riêng. AI đọc kho để hiểu ý khách, soạn câu trả lời và chọn đúng ảnh gửi kèm.</p>
        </div>
        <div className={`${card} px-4 py-2.5 text-xs`}>
          {usage ? (
            <div className="flex gap-4">
              <span className="text-slate-300">Tháng {usage.month.slice(5)}/{usage.month.slice(0, 4)}:</span>
              <span><b className="text-white">{usage.replies}</b><span className="text-slate-400"> / {usage.reply_limit ?? '∞'} lượt trả lời</span></span>
              <span><b className="text-white">{usage.images}</b><span className="text-slate-400"> / {usage.image_limit ?? '∞'} ảnh</span></span>
            </div>
          ) : <span className="text-slate-400">{usageErr || 'Đang lấy số lượt...'}</span>}
          {usage && usageErr && <div className="text-amber-300 mt-1">{usageErr}</div>}
        </div>
      </div>


      {!zaloAccounts.length ? (
        <div className={`${card} p-8 text-center text-sm text-slate-400`}>Chưa có tài khoản Zalo nào. Hãy đăng nhập tài khoản ở mục "Quản lý tài khoản" trước.</div>
      ) : (
        <>
          {/* Chọn tài khoản */}
          <div className={`${card} p-4 flex flex-col md:flex-row md:items-center gap-3`}>
            <label className="text-xs text-slate-300 font-semibold flex-shrink-0">Tài khoản Zalo</label>
            <select value={uid} onChange={e => switchAccount(e.target.value)} className="flex-1 bg-slate-950 border border-white/15 rounded-lg px-3 py-2 text-sm text-white">
              {zaloAccounts.map(a => {
                const s = summary[uidOf(a)];
                return <option key={a.id} value={uidOf(a)}>{a.name}{a.phone ? ` (${a.phone})` : ''} — {s ? `${s.fields} mục tài liệu, ${s.images} ảnh` : 'chưa có kho'}</option>;
              })}
            </select>
            {zaloAccounts.length > 1 && (
              <select value="" onChange={e => copyFrom(e.target.value)} className="bg-slate-950 border border-white/15 rounded-lg px-3 py-2 text-xs text-slate-300" title="Chép kho từ tài khoản khác">
                <option value="">⧉ Chép kho từ tài khoản khác...</option>
                {zaloAccounts.filter(a => uidOf(a) !== uid && summary[uidOf(a)]).map(a => <option key={a.id} value={uidOf(a)}>{a.name}</option>)}
              </select>
            )}
          </div>

          {/* Tự trả lời khách */}
          {auto && (
            <div className={`${card} p-4 space-y-3`}>
              <div className="flex flex-col md:flex-row md:items-center gap-3">
                <button onClick={toggleAuto} className={`flex items-center justify-center gap-2 px-4 py-2 rounded-lg font-bold text-sm cursor-pointer flex-shrink-0 ${auto.auto.enabled ? 'bg-emerald-500 hover:bg-emerald-400 text-black' : 'bg-slate-700 hover:bg-slate-600 text-white'}`}>
                  <Power className="w-4 h-4" /> {auto.auto.enabled ? 'Tự trả lời: ĐANG BẬT' : 'Tự trả lời: ĐANG TẮT'}
                </button>
                <span className="text-xs text-slate-300">
                  {auto.auto.enabled
                    ? <>AI đang tự trả lời khách nhắn 1-1 tới <b>{account?.name}</b>: gom tin 10 giây, trả lời sau 5–20 giây như người thật, chỉ trả lời công việc. Anh/chị tự nhắn khách (kể cả từ điện thoại) thì AI nghỉ với khách đó 2 giờ.</>
                    : <>Bật để AI tự trả lời khách nhắn tới tài khoản này. Nên <b>chat thử</b> trước để chắc AI trả lời đúng.</>}
                </span>
              </div>
              {auto.auto.enabled && auto.webOpen && (
                <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                  <PauseCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                  <span>AI <b>đang tạm dừng</b> vì khung chat Zalo Web của tài khoản này đang mở trong tool (Zalo chỉ cho 1 nơi nghe tin). Đóng khung chat để AI tiếp tục trả lời.</span>
                </div>
              )}
              {auto.auto.enabled && !auto.connected && !auto.webOpen && (
                <div className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                  <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                  <span>Bộ nghe tin nhắn của tài khoản này đang mất kết nối nên AI chưa nhận được tin. App tự kết nối lại sau vài phút; nếu quá 10 phút vẫn báo thế này, hãy đăng nhập lại tài khoản ở mục "Quản lý tài khoản".</span>
                </div>
              )}
              {auto.auto.enabled && (
                <div className="grid md:grid-cols-2 gap-3">
                  <label className="block">
                    <span className="text-[11px] font-semibold text-slate-300">Tin giữ chân (gửi khi chuyển khách cho anh/chị, nếu AI không tự soạn)</span>
                    <div className="flex gap-2 mt-1">
                      <input value={holdDraft} onChange={e => setHoldDraft(e.target.value)} className="flex-1 bg-slate-950 border border-white/15 rounded-lg px-3 py-1.5 text-xs text-white" />
                      <button onClick={saveHold} disabled={holdDraft === auto.auto.hold_message} className="px-3 rounded-lg bg-[#D4AF37] disabled:opacity-40 text-black text-xs font-bold cursor-pointer">Lưu</button>
                    </div>
                  </label>
                  <div className="md:col-span-2 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-300">
                    <span className="font-semibold">Khách nhắn lúc máy/app tắt — mở app lên AI trả lời bù tin trong vòng:</span>
                    {([[0.5, '30 phút'], [3, '3 tiếng'], [6, '6 tiếng'], [12, '12 tiếng'], [24, '24 tiếng'], [48, '48 tiếng']] as const).map(([h, l]) => (
                      <button key={h} onClick={async () => { const r = await api().aiSetAuto(uid, { catchup_hours: h }); if (r?.ok) refreshAuto(); else flash(r?.error || 'Có lỗi', true); }}
                        className={`px-2 py-0.5 rounded border cursor-pointer ${(auto.auto.catchup_hours ?? 12) === h ? 'border-[#D4AF37]/60 bg-[#D4AF37]/15 text-[#F5E08F] font-semibold' : 'border-white/15 text-slate-400 hover:bg-white/5'}`}>{l}</button>
                    ))}
                    <span className="text-slate-500 w-full">Trả lời lần lượt từng khách (ai nhắn trước trả lời trước, mỗi khách cách nhau ~40 giây), câu đầu xin lỗi trả lời muộn; khách anh/chị đã tự trả lời thì bỏ qua. Tin cũ hơn mốc này: báo vào "Cần anh/chị xử lý" và nhắn Zalo người xác nhận.</span>
                  </div>
                  <ZaloLabelsBox uid={uid} auto={auto.auto} onSaved={refreshAuto} flash={flash} />
                  <AutoExtrasBox uid={uid} auto={auto.auto} onSaved={refreshAuto} flash={flash} />
                  <div className="text-[11px] text-slate-400 space-y-1">
                    <div>Không trả lời: khách trong <b>Opt-out (Blacklist)</b> của CRM{auto.auto.excluded.length ? <> và {auto.auto.excluded.length} khách anh/chị đã loại trừ</> : null}.</div>
                    {!!auto.auto.excluded.length && (
                      <div className="flex flex-wrap gap-1">{auto.auto.excluded.slice(0, 20).map(x => {
                        const nm = logs.find(l => l.threadId === x)?.name;
                        return <button key={x} onClick={() => unexclude(x)} title="Bấm để cho AI trả lời lại khách này" className="px-1.5 py-0.5 rounded bg-white/5 hover:bg-white/10 text-slate-300 cursor-pointer">{nm || x} ✕</button>;
                      })}</div>
                    )}
                    {!!auto.paused.length && (
                      <div className="flex flex-wrap items-center gap-1">AI đang nghỉ với: {auto.paused.slice(0, 15).map(p => (
                        <button key={p.threadId} onClick={() => resumeThread(p.threadId)} title={`${p.reason === 'owner' ? 'Anh/chị đang tự chat' : 'Đang chờ anh/chị xử lý'}, đến ${fmtTime(p.until)}. Bấm để AI trả lời lại ngay.`} className="px-1.5 py-0.5 rounded bg-sky-500/10 border border-sky-500/30 text-sky-200 cursor-pointer">{p.name || p.threadId} ▶</button>
                      ))}</div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {tabBtn('docs', 'Kho tài liệu', BookOpen, dirty ? '• chưa lưu' : '')}
            {tabBtn('images', 'Kho ảnh', Images, data ? `${data.images.length}` : '')}
            {tabBtn('media', 'Ảnh/Video thư mục', FolderOpen)}
            {tabBtn('booking', 'Lịch phòng', CalendarDays)}
            {tabBtn('chat', 'Chat thử', MessageCircle)}
            {tabBtn('handoff', 'Cần anh/chị xử lý', BellRing, openCount ? `${openCount}` : '')}
            {tabBtn('profiles', 'Hồ sơ khách', Contact2)}
            {tabBtn('log', 'Nhật ký AI', ScrollText)}
          </div>

          {msg && <div className={`whitespace-pre-line rounded-xl border px-4 py-2 text-xs ${msg.bad ? 'border-rose-500/40 bg-rose-500/10 text-rose-200' : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'}`}>{msg.text}</div>}

          {tab === 'media' ? (
            <MediaPanel uid={uid} />
          ) : tab === 'booking' ? (
            <BookingPanel uid={uid} />
          ) : tab === 'handoff' ? (
            <div className={`${card} p-4 space-y-2`}>
              <div className="text-xs text-slate-400">Khách AI đã chuyển cho anh/chị (khách gửi ảnh/file, khiếu nại, muốn gặp người thật, AI không chắc...) và tin cũ AI không trả lời. AI vẫn tiếp tục trả lời khách đó; anh/chị tự nhắn khách thì AI nghỉ với khách đó 2 giờ và mục này tự đóng, hoặc bấm "Đã xử lý".</div>
              <div className="text-xs text-violet-200/90 rounded-lg border border-violet-500/25 bg-violet-500/5 px-3 py-2">💡 <b>Bổ sung kiến thức cho AI:</b> câu nào AI phải chuyển vì chưa có trong tài liệu, bấm <b>"Dạy AI câu này"</b>, gõ câu trả lời một lần → AI lưu vào "Câu hỏi thường gặp" và lần sau tự trả lời. Báo cáo sáng thứ 2 qua Zalo sẽ nhắc số câu cần bổ sung trong tuần.</div>
              {!handoffs.length ? <div className="p-6 text-center text-sm text-slate-400">Không có khách nào đang chờ.</div> : handoffs.map(h => (
                <div key={h.id} className="rounded-xl border border-white/10 bg-slate-950/50 p-3 flex flex-col md:flex-row md:flex-wrap md:items-start gap-3">
                  <div className="flex-1 min-w-0 text-xs space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <b className="text-white text-sm">{h.name || h.threadId}</b>
                      <span className={`px-1.5 py-0.5 rounded border text-[10px] ${h.kind === 'old' ? 'text-sky-300 border-sky-500/40' : h.kind === 'error' ? 'text-rose-300 border-rose-500/40' : 'text-amber-300 border-amber-500/40'}`}>{h.kind === 'old' ? 'Cần anh/chị xem' : h.kind === 'error' ? 'AI lỗi' : 'Cần xử lý'}</span>
                      <span className="text-slate-500">{fmtTime(h.at)} · tài khoản {nameOfAccount(h.uid)}{(h.count || 1) > 1 ? ` · ${h.count} lần` : ''}</span>
                    </div>
                    <div className="text-amber-200">Lý do: {h.reason}</div>
                    {h.lastText && <div className="text-slate-300">Khách nhắn: {h.lastText}</div>}
                    {h.reply && <div className="text-slate-400">AI đã nhắn giữ chân: {h.reply}</div>}
                  </div>
                  <div className="flex flex-col gap-1.5 flex-shrink-0">
                    <button onClick={() => resolve(h.id)} className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs cursor-pointer"><CheckCircle2 className="w-3.5 h-3.5" /> Đã xử lý</button>
                    {h.kind === 'handoff' && h.uid === uid && !!h.lastText && (
                      <button onClick={() => setFaqEdit(faqEdit?.id === 'h:' + h.id ? null : { id: 'h:' + h.id, q: h.lastText || '', a: '' })} className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-violet-500/15 border border-violet-500/40 text-violet-200 text-xs cursor-pointer"><BookmarkPlus className="w-3.5 h-3.5" /> Dạy AI câu này</button>
                    )}
                  </div>
                  {faqEdit?.id === 'h:' + h.id && (
                    <div className="w-full md:basis-full space-y-1.5">
                      <input value={faqEdit.q} onChange={e => setFaqEdit({ ...faqEdit, q: e.target.value })} className="w-full bg-slate-950 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white" placeholder="Khách hỏi" />
                      <textarea value={faqEdit.a} onChange={e => setFaqEdit({ ...faqEdit, a: e.target.value })} rows={3} className="w-full bg-slate-950 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white" placeholder="Anh/chị trả lời thế nào thì gõ vào đây (AI sẽ trả lời khách theo ý này)" />
                      <button onClick={saveFaq} disabled={!faqEdit.a.trim()} className="px-3 py-1.5 rounded-lg bg-[#D4AF37] disabled:opacity-40 text-black text-xs font-bold cursor-pointer">Lưu vào kho + đánh dấu đã xử lý</button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : tab === 'profiles' ? (
            <ProfilesPanel uid={uid} card={card} />
          ) : tab === 'log' ? (
            <div className={`${card} p-4 space-y-2`}>
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Mọi việc AI đã làm với khách của <b className="text-slate-200">{account?.name}</b> (mới nhất ở trên). Câu trả lời tốt có thể lưu vào "Câu hỏi thường gặp" để lần sau AI trả lời giống vậy.</span>
                <button onClick={refreshLists} className="flex items-center gap-1 hover:text-white cursor-pointer flex-shrink-0 ml-3"><RotateCcw className="w-3.5 h-3.5" /> Tải lại</button>
              </div>
              {!logs.length ? <div className="p-6 text-center text-sm text-slate-400">Chưa có hoạt động nào.</div> : logs.map(l => (
                <div key={l.id} className="rounded-xl border border-white/10 bg-slate-950/50 p-3 text-xs space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-slate-500">{fmtTime(l.at)}</span>
                    <b className="text-white">{l.name || l.threadId}</b>
                    <span className={`px-1.5 py-0.5 rounded border text-[10px] ${ACTIONS[l.action]?.[1] || 'border-white/15 text-slate-300'}`}>{ACTIONS[l.action]?.[0] || l.action}</span>
                    {l.intent && <span className="text-[10px] text-slate-400">Ý khách: {INTENT_NAMES[l.intent] || l.intent}</span>}
                    {l.confidence && <span className={`px-1.5 py-0.5 rounded border text-[10px] ${CONF[l.confidence]?.[1] || ''}`}>{CONF[l.confidence]?.[0] || l.confidence}</span>}
                    {l.ms ? <span className="text-[10px] text-slate-500">{(l.ms / 1000).toFixed(1)} giây</span> : null}
                    <span className="ml-auto flex gap-3">
                      {l.action === 'replied' && l.customer && l.reply && (
                        <button onClick={() => setFaqEdit(faqEdit?.id === l.id ? null : { id: l.id, q: l.customer || '', a: l.reply || '' })} className="flex items-center gap-1 text-[#F5E08F] hover:underline cursor-pointer"><BookmarkPlus className="w-3.5 h-3.5" /> Lưu thành câu hỏi thường gặp</button>
                      )}
                      {l.threadId && !auto?.auto.excluded.includes(l.threadId) && l.action !== 'skip_excluded' && (
                        <button onClick={() => excludeCustomer(l.threadId, l.name)} className="flex items-center gap-1 text-slate-400 hover:text-rose-300 cursor-pointer"><Ban className="w-3.5 h-3.5" /> Không trả lời khách này</button>
                      )}
                    </span>
                  </div>
                  {l.customer && <div className="text-slate-300"><span className="text-blue-300">Khách:</span> {l.customer}</div>}
                  {l.reply && <div className="text-slate-200 whitespace-pre-wrap"><span className="text-[#D4AF37]">AI:</span> {l.reply}</div>}
                  {!!l.images?.length && <div className="text-slate-400">Ảnh đã gửi: {l.images.join(', ')}</div>}
                  {l.note && <div className="text-slate-500">{l.note}</div>}
                  {faqEdit?.id === l.id && (
                    <div className="mt-2 space-y-2 rounded-lg border border-[#D4AF37]/30 bg-[#D4AF37]/5 p-2">
                      <input value={faqEdit.q} onChange={e => setFaqEdit({ ...faqEdit, q: e.target.value })} className="w-full bg-slate-950 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white" placeholder="Câu hỏi" />
                      <textarea value={faqEdit.a} onChange={e => setFaqEdit({ ...faqEdit, a: e.target.value })} rows={3} className="w-full bg-slate-950 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white" placeholder="Câu trả lời" />
                      <button onClick={saveFaq} className="px-3 py-1.5 rounded-lg bg-[#D4AF37] text-black text-xs font-bold cursor-pointer">Lưu vào kho</button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : !data || !draft ? (
            <div className={`${card} p-8 text-center text-sm text-slate-400`}><Loader2 className="w-5 h-5 animate-spin inline mr-2" />Đang mở kho...</div>
          ) : tab === 'docs' ? (
            <div className={`${card} p-5 space-y-4`}>
              <div className="rounded-xl border border-[#D4AF37]/30 bg-[#D4AF37]/5 p-4 flex flex-col md:flex-row md:items-center gap-3">
                <button onClick={importDocs} disabled={busy === 'import'} className="flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#D4AF37] hover:bg-[#e6c14a] disabled:opacity-60 text-black font-bold text-sm cursor-pointer flex-shrink-0">
                  {busy === 'import' ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileUp className="w-4 h-4" />} {busy === 'import' ? 'AI đang đọc tài liệu...' : 'Nạp từ file'}
                </button>
                {busy === 'import' && progress?.kind === 'import' && progress.total > 0 && (
                  <span className="text-xs text-[#F5E08F] flex-shrink-0">Đang đọc {Math.min(progress.done + 1, progress.total)}/{progress.total}: {progress.name}</span>
                )}
                <span className="text-xs text-slate-300">Chọn file <b>PDF, Word (.docx), Excel (.xlsx), TXT/CSV</b> hoặc <b>ảnh chụp bảng giá</b> (chọn được nhiều file, tối đa 50 file mỗi lần, AI đọc lần lượt từng file). AI đọc và tự điền vào đúng mục bên dưới — anh/chị xem lại rồi bấm <b>Lưu tài liệu</b>.</span>
              </div>
              <p className="text-xs text-slate-400">AI chỉ trả lời theo những gì có ở đây. Ghi càng rõ giá, chính sách, câu hỏi hay gặp thì AI trả lời càng đúng.</p>
              {FIELDS.map(f => (
                <label key={f.key} className="block">
                  <span className="text-xs font-semibold text-slate-200">{f.label}</span>
                  {added.includes(f.key) && <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">vừa nạp thêm từ file</span>}
                  {f.rows === 1 ? (
                    <input value={draft[f.key]} onChange={e => setDraft({ ...draft, [f.key]: e.target.value })} placeholder={f.placeholder}
                      className="mt-1 w-full bg-slate-950 border border-white/15 rounded-lg px-3 py-2 text-sm text-white placeholder:text-slate-500" />
                  ) : (
                    <textarea value={draft[f.key]} onChange={e => setDraft({ ...draft, [f.key]: e.target.value })} placeholder={f.placeholder} rows={f.rows}
                      className="mt-1 w-full bg-slate-950 border border-white/15 rounded-lg px-3 py-2 text-sm text-white placeholder:text-slate-500 leading-relaxed" />
                  )}
                </label>
              ))}
              <div className="flex items-center gap-3">
                <button onClick={saveDocs} disabled={!dirty || busy === 'save'} className="flex items-center gap-2 px-4 py-2 rounded-lg bg-[#D4AF37] hover:bg-[#e6c14a] disabled:opacity-50 text-black font-bold text-sm cursor-pointer">
                  {busy === 'save' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Lưu tài liệu
                </button>
                <span className="text-[11px] text-slate-400">Dữ liệu được mã hoá và chỉ lưu trên máy này.</span>
              </div>
            </div>
          ) : tab === 'images' ? (
            <div className="space-y-4">
              <div className={`${card} p-4 flex flex-col md:flex-row md:items-center gap-3`}>
                <button onClick={addImages} disabled={busy === 'add'} className="flex items-center gap-2 px-4 py-2 rounded-lg bg-[#D4AF37] hover:bg-[#e6c14a] disabled:opacity-60 text-black font-bold text-sm cursor-pointer">
                  {busy === 'add' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Thêm ảnh
                </button>
                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input type="checkbox" checked={autoDescribe} onChange={e => setAutoDescribe(e.target.checked)} /> Cho AI tự xem ảnh và viết mô tả
                </label>
                {progress && progress.kind !== 'import' && <span className="text-xs text-[#F5E08F]">Đang xử lý ảnh {progress.done + 1}/{progress.total}...</span>}
                <span className="text-[11px] text-slate-400 md:ml-auto">Bảng giá, ảnh sản phẩm, ảnh feedback, hướng dẫn chuyển khoản... (JPG, PNG)</span>
              </div>
              {!data.images.length ? (
                <div className={`${card} p-8 text-center text-sm text-slate-400`}>Kho ảnh trống. Bấm "Thêm ảnh" để bắt đầu.</div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                  {data.images.map(img => (
                    <ImageCard key={img.id + (img as any).updated_at} img={img} editing={editing === img.id} busy={busy === 'desc:' + img.id}
                      onEdit={() => setEditing(editing === img.id ? '' : img.id)}
                      onSave={p => { updateImage(img.id, p); setEditing(''); }}
                      onRedescribe={() => redescribe(img.id)} onDelete={() => deleteImage(img)} />
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className={`${card} flex flex-col h-[560px]`}>
              <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
                <div className="text-xs text-slate-300">Anh/chị đóng vai <b>khách</b> nhắn cho <b>{account?.name || 'shop'}</b>. Không có tin nào được gửi thật.</div>
                <button onClick={() => setChat([])} className="flex items-center gap-1 text-xs text-slate-400 hover:text-white cursor-pointer"><RotateCcw className="w-3.5 h-3.5" /> Làm lại</button>
              </div>
              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {!chat.length && (
                  <div className="text-center text-xs text-slate-500 mt-10 space-y-2">
                    <p>Thử nhắn như khách thật, ví dụ:</p>
                    <div className="flex flex-wrap justify-center gap-2">
                      {['Shop ơi cho mình hỏi giá', 'Có ship COD không ạ?', 'Mình muốn đặt 2 hộp', 'Hàng bị lỗi rồi shop ơi'].map(s => (
                        <button key={s} onClick={() => setInput(s)} className="px-3 py-1.5 rounded-full border border-white/10 hover:bg-white/5 text-slate-300 cursor-pointer">{s}</button>
                      ))}
                    </div>
                  </div>
                )}
                {chat.map((m, i) => (
                  <div key={i} className={`flex gap-2 ${m.from === 'customer' ? 'justify-end' : 'justify-start'}`}>
                    {m.from === 'shop' && <div className="w-7 h-7 rounded-full bg-[#D4AF37]/20 flex items-center justify-center flex-shrink-0"><Store className="w-4 h-4 text-[#D4AF37]" /></div>}
                    <div className={`max-w-[75%] space-y-1.5 ${m.from === 'customer' ? 'items-end' : ''}`}>
                      {m.text && <div className={`rounded-2xl px-3.5 py-2 text-sm whitespace-pre-wrap ${m.from === 'customer' ? 'bg-blue-600 text-white rounded-br-md' : 'bg-slate-800 text-slate-100 rounded-bl-md'}`}>{m.text}</div>}
                      {!!m.images?.length && (
                        <div className="flex flex-wrap gap-2">
                          {m.images.map(im => <img key={im.id} src={im.thumb} title={im.title} alt={im.title} className="w-28 h-28 object-cover rounded-xl border border-white/10" />)}
                        </div>
                      )}
                      {m.meta && (
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                          <span className="px-1.5 py-0.5 rounded border border-white/15 text-slate-300">Ý khách: {INTENT_NAMES[m.meta.intent] || m.meta.intent}</span>
                          <span className={`px-1.5 py-0.5 rounded border ${CONF[m.meta.confidence]?.[1] || ''}`}>{CONF[m.meta.confidence]?.[0] || m.meta.confidence}</span>
                          {m.meta.ms ? <span className="text-slate-500">{(m.meta.ms / 1000).toFixed(1)} giây</span> : null}
                          <span className="text-slate-500 italic">· nhãn này chỉ anh/chị thấy, khách không thấy</span>
                        </div>
                      )}
                      {m.meta?.handoff && (
                        <div className="flex items-start gap-1.5 text-[11px] text-amber-200 bg-amber-500/10 border border-amber-500/30 rounded-lg px-2 py-1">
                          <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
                          <span>Báo riêng cho chủ shop (khách không thấy): cần anh/chị xử lý{m.meta.handoff_reason ? ` — ${m.meta.handoff_reason}` : ''}</span>
                        </div>
                      )}
                      {m.from === 'shop' && !m.text && !m.images?.length && <div className="text-xs text-slate-500 italic">(AI không gửi gì cho tin này)</div>}
                    </div>
                    {m.from === 'customer' && <div className="w-7 h-7 rounded-full bg-blue-500/20 flex items-center justify-center flex-shrink-0"><UserRound className="w-4 h-4 text-blue-300" /></div>}
                  </div>
                ))}
                {busy === 'chat' && <div className="flex items-center gap-2 text-xs text-slate-400"><Loader2 className="w-4 h-4 animate-spin" /> AI đang soạn tin...</div>}
                <div ref={chatEnd} />
              </div>
              <div className="p-3 border-t border-white/10 flex gap-2">
                <textarea value={input} onChange={e => setInput(e.target.value)} rows={1} placeholder="Nhập tin nhắn của khách... (Enter để gửi)"
                  onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendTest(); } }}
                  className="flex-1 resize-none bg-slate-950 border border-white/15 rounded-xl px-3 py-2 text-sm text-white placeholder:text-slate-500" />
                <button onClick={sendTest} disabled={!input.trim() || busy === 'chat'} className="px-4 rounded-xl bg-[#D4AF37] hover:bg-[#e6c14a] disabled:opacity-50 text-black cursor-pointer" aria-label="Gửi thử">
                  <Send className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};

// Hồ sơ từng khách: AI tự tóm tắt sau mỗi lần trò chuyện để nhớ qua nhiều ngày; chủ shop xem/sửa được
interface ProfileRow { threadId: string; name: string; profile: string; profileUpdatedAt: number; messages: number; lastAt: number; lastText: string; lastFrom: string; pending: boolean }
const ProfilesPanel: React.FC<{ uid: string; card: string }> = ({ uid, card }) => {
  const [rows, setRows] = useState<ProfileRow[] | null>(null);
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    const r = await api()?.aiProfiles?.(uid);
    if (r?.ok) setRows(r.profiles); else setErr(r?.error || 'Không tải được');
  }, [uid]);
  useEffect(() => { setRows(null); setEdit({}); load(); }, [load]);
  useEffect(() => api()?.onAiAuto?.(() => load()), [load]);
  const save = async (r: ProfileRow) => {
    setBusy('save:' + r.threadId);
    const res = await api().aiSaveProfile(uid, r.threadId, edit[r.threadId]);
    setBusy('');
    if (res?.ok) { setEdit(e => { const n = { ...e }; delete n[r.threadId]; return n; }); load(); } else setErr(res?.error || 'Lỗi lưu');
  };
  const refresh = async (r: ProfileRow) => {
    setBusy('ai:' + r.threadId); setErr('');
    const res = await api().aiRefreshProfile(uid, r.threadId);
    setBusy('');
    if (res?.ok) load(); else setErr(res?.error || 'AI chưa cập nhật được');
  };
  const list = (rows || []).filter(r => !q.trim() || `${r.name} ${r.profile}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className={`${card} p-4 space-y-3`}>
      <div className="flex flex-col md:flex-row md:items-center gap-3">
        <div className="text-xs text-slate-400 flex-1">Mỗi khách có một <b className="text-slate-200">hồ sơ</b> AI tự ghi lại sau mỗi lần trò chuyện (ngừng nhắn 10 phút): nhu cầu, ngân sách, đã báo giá/gửi gì, đã hẹn gì... Lần sau khách quay lại, dù cách nhiều ngày, AI đọc hồ sơ để nói tiếp, không hỏi lại. AI nhớ 200 tin gần nhất của mỗi khách. Anh/chị sửa tay được nếu AI hiểu sai.</div>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Tìm khách..." className="bg-slate-950 border border-white/15 rounded-lg px-3 py-1.5 text-xs text-white md:w-56" />
      </div>
      {err && <div className="text-xs text-rose-300">{err}</div>}
      {!rows ? <div className="p-6 text-center text-sm text-slate-400"><Loader2 className="w-4 h-4 animate-spin inline mr-2" />Đang tải...</div>
        : !list.length ? <div className="p-6 text-center text-sm text-slate-400">Chưa có khách nào. Hồ sơ được tạo khi AI đang bật và khách nhắn tin tới.</div>
        : list.map(r => {
          const editing = edit[r.threadId] !== undefined;
          return (
            <div key={r.threadId} className="rounded-xl border border-white/10 bg-slate-950/50 p-3 text-xs space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <b className="text-white text-sm">{r.name || r.threadId}</b>
                <span className="text-slate-500">{r.messages} tin · nhắn gần nhất {r.lastAt ? fmtTime(r.lastAt) : '-'}</span>
                {r.pending && <span className="px-1.5 py-0.5 rounded border border-amber-500/40 text-amber-300 text-[10px]">có tin mới chưa vào hồ sơ</span>}
                <span className="ml-auto flex gap-3">
                  <button onClick={() => refresh(r)} disabled={!!busy} className="flex items-center gap-1 text-[#F5E08F] hover:underline cursor-pointer disabled:opacity-50">
                    {busy === 'ai:' + r.threadId ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />} AI cập nhật lại
                  </button>
                  {!editing && <button onClick={() => setEdit(e => ({ ...e, [r.threadId]: r.profile }))} className="text-slate-300 hover:text-white cursor-pointer">Sửa</button>}
                </span>
              </div>
              {editing ? (
                <div className="space-y-2">
                  <textarea value={edit[r.threadId]} onChange={e => setEdit(x => ({ ...x, [r.threadId]: e.target.value }))} rows={8} className="w-full bg-slate-950 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white leading-relaxed" />
                  <div className="flex gap-2">
                    <button onClick={() => save(r)} disabled={busy === 'save:' + r.threadId} className="px-3 py-1.5 rounded-lg bg-[#D4AF37] text-black text-xs font-bold cursor-pointer">Lưu hồ sơ</button>
                    <button onClick={() => setEdit(e => { const n = { ...e }; delete n[r.threadId]; return n; })} className="px-3 py-1.5 rounded-lg border border-white/15 text-slate-300 text-xs cursor-pointer">Huỷ</button>
                  </div>
                </div>
              ) : r.profile ? (
                <div className="whitespace-pre-wrap text-slate-200 leading-relaxed">{r.profile}</div>
              ) : (
                <div className="text-slate-500 italic">Chưa có hồ sơ (AI tự tạo sau khi trò chuyện xong 10 phút, hoặc bấm "AI cập nhật lại").</div>
              )}
              {r.profileUpdatedAt ? <div className="text-[10px] text-slate-500">Cập nhật hồ sơ: {fmtTime(r.profileUpdatedAt)}</div> : null}
            </div>
          );
        })}
    </div>
  );
};

const ImageCard: React.FC<{
  img: KbImage; editing: boolean; busy: boolean;
  onEdit: () => void; onSave: (p: Partial<KbImage>) => void; onRedescribe: () => void; onDelete: () => void;
}> = ({ img, editing, busy, onEdit, onSave, onRedescribe, onDelete }) => {
  const [f, setF] = useState({ title: img.title, description: img.description, tags: img.tags.join(', '), send_when: img.send_when, note: img.note || '' });
  const input = 'w-full bg-slate-950 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white';
  return (
    <div className="rounded-2xl border border-white/10 bg-slate-900/60 overflow-hidden flex flex-col">
      <div className="flex gap-3 p-3">
        {img.thumb ? <img src={img.thumb} alt={img.title} className="w-24 h-24 object-cover rounded-xl border border-white/10 flex-shrink-0" />
          : <div className="w-24 h-24 rounded-xl bg-slate-800 flex-shrink-0" />}
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold text-white truncate" title={img.title}>{img.title}</div>
          {img.description ? <p className="text-[11px] text-slate-300 mt-1 line-clamp-3">{img.description}</p>
            : <p className="text-[11px] text-amber-300 mt-1">Chưa có mô tả — AI sẽ khó chọn ảnh này.</p>}
          {!!img.tags.length && <div className="flex flex-wrap gap-1 mt-1.5">{img.tags.slice(0, 6).map(t => <span key={t} className="text-[10px] px-1.5 py-0.5 rounded bg-white/5 text-slate-300">{t}</span>)}</div>}
        </div>
      </div>
      {img.send_when && !editing && <div className="px-3 pb-2 text-[11px] text-slate-400"><CheckCircle2 className="w-3 h-3 inline mr-1 text-emerald-400" />Gửi khi: {img.send_when}</div>}
      {editing && (
        <div className="px-3 pb-3 space-y-2">
          <input className={input} value={f.title} onChange={e => setF({ ...f, title: e.target.value })} placeholder="Tên ảnh" />
          <textarea className={input} rows={3} value={f.description} onChange={e => setF({ ...f, description: e.target.value })} placeholder="Mô tả nội dung ảnh (giá, tên sản phẩm...)" />
          <input className={input} value={f.tags} onChange={e => setF({ ...f, tags: e.target.value })} placeholder="Từ khoá, cách nhau bằng dấu phẩy" />
          <input className={input} value={f.send_when} onChange={e => setF({ ...f, send_when: e.target.value })} placeholder="Gửi khi khách hỏi gì? VD: hỏi giá, hỏi bảng giá" />
          <input className={input} value={f.note} onChange={e => setF({ ...f, note: e.target.value })} placeholder="Ghi chú cho AI khi mô tả lại (không bắt buộc)" />
          <button onClick={() => onSave({ title: f.title, description: f.description, tags: f.tags.split(',').map(s => s.trim()).filter(Boolean), send_when: f.send_when, note: f.note })}
            className="w-full py-1.5 rounded-lg bg-[#D4AF37] text-black text-xs font-bold cursor-pointer">Lưu ảnh</button>
        </div>
      )}
      <div className="mt-auto flex border-t border-white/10 text-[11px]">
        <button onClick={onEdit} className="flex-1 py-2 text-slate-300 hover:bg-white/5 cursor-pointer">{editing ? 'Đóng' : 'Sửa'}</button>
        <button onClick={onRedescribe} disabled={busy} className="flex-1 py-2 text-[#F5E08F] hover:bg-white/5 cursor-pointer border-x border-white/10 flex items-center justify-center gap-1 disabled:opacity-60">
          {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />} AI mô tả lại
        </button>
        <button onClick={onDelete} className="flex-1 py-2 text-rose-300 hover:bg-white/5 cursor-pointer flex items-center justify-center gap-1"><Trash2 className="w-3 h-3" /> Xoá</button>
      </div>
    </div>
  );
};

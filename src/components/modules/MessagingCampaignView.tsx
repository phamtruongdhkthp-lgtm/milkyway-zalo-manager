import React, { useState, useRef, useEffect } from 'react';
import VariableChips from '../VariableChips';
import AttachmentPicker, { PickedFile, useKeepAttachments, missingFilesAlert } from '../AttachmentPicker';
import { 
  MessageSquareText, 
  Upload, 
  FileText, 
  Send, 
  Play, 
  Pause, 
  Square, 
  Download, 
  Eye, 
  Sparkles, 
  CheckCircle2, 
  XCircle, 
  Clock, 
  Layers,
  FileCode,
  ShieldAlert,
  RefreshCw,
  Plus
} from 'lucide-react';
import { useApp, contactUid } from '../../context/AppContext';
import { confirmBigSend, formatDuration } from '../../utils/sendGuard';
import SendProgressPanel from '../SendProgressPanel';
import { downloadTxtFile, buildReportTxt, STATUS_LABELS } from '../../utils/txtFormat';
import { parsePhoneListFromText, parseUidTarget } from '../../utils/phoneValidator';
import SkipSentControl, { useSkipSentDays, formatSentBefore } from '../SkipSentControl';
import SavedListBar from '../SavedListBar';
import { loadCurrentName, saveCurrentName, saveList, markListRun, nameFromFile, fmtListTime } from '../../utils/savedLists';
import { usePersisted } from '../../utils/usePersisted';
import { useProgressJob } from '../../utils/progressBus';
import { renderPersonalizedMessage } from '../../utils/templateParser';
import { MessageTask, ProcessingStatus } from '../../types';

// Preset marketing templates
const DEFAULT_TEMPLATES = [
  {
    name: 'Tri Ân & Tặng Voucher',
    content: '{Xin chào|Kính chào} {danh_xung} {ten_khach_hang}! Cảm ơn bạn đã luôn đồng hành cùng chúng tôi. Chúng tôi xin gửi tặng bạn mã ưu đãi {ma_voucher} giảm 25% cho đơn hàng trong tuần này. Chúc bạn một {thoi_gian} thật nhiều năng lượng!',
  },
  {
    name: 'CSKH & Khảo Sát Dịch Vụ',
    content: '{Chào|Xin chào} {danh_xung} {ten_khach_hang}, nhân dịp đầu tháng, bộ phận CSKH xin gửi lời chúc tốt đẹp nhất. Xin hỏi bạn có đang gặp khó khăn gì trong quá trình sử dụng dịch vụ không ạ? Cần hỗ trợ bạn cứ nhắn trực tiếp tại Zalo này nhé!',
  },
  {
    name: 'Giới Thiệu Sản Phẩm Mới',
    content: '{Kính gửi|Chào} {danh_xung} {ten_khach_hang}, bên em vừa cập nhật giải pháp mới giúp tối ưu vận hành tự động. Em xin phép gửi thông tin chi tiết qua Zalo để {danh_xung} tham khảo nhé. Chúc {danh_xung} công việc thuận lợi!',
  },
];

export const MessagingCampaignView: React.FC = () => {
  const { 
    accounts, 
    contacts, 
    campaigns, 
    createCampaign, 
    updateCampaign, 
    startCampaign, 
    pauseCampaign, 
    stopCampaign, 
    addLog,
    bumpAccountCounter,
    recordContactTouch,
    pendingRecipients,
    setPendingRecipients
  } = useApp();

  const activeAccounts = accounts.filter(a => a.status === 'online' && a.isActive);

  // Form State (Mặc định để trống danh sách số điện thoại)
  const [campaignName, setCampaignName] = usePersisted<string>('mc_campaign_name', 'Chiến dịch CSKH Tháng 11');
  const [inputText, setInputText] = usePersisted<string>('mc_input_text', '');
  // Tên danh sách nhận tin: bắt buộc, lưu kèm danh sách để lần sau mở lại không bị nhầm
  const [listName, setListNameState] = useState<string>(() => loadCurrentName('mc'));
  const setListName = (n: string) => { setListNameState(n); saveCurrentName('mc', n); };
  const listNameInputRef = useRef<HTMLInputElement>(null);

  // ===== Mẫu tin nhắn: Thêm/Sửa/Xóa, lưu lại trên máy (giữ sau khi tắt app) =====
  type MsgTemplate = { id: string; name: string; content: string };
  const TEMPLATE_STORE_KEY = 'milkyway_zalo_v2_msg_templates';
  const hadLocalTemplatesRef = useRef<boolean>((() => { try { return localStorage.getItem(TEMPLATE_STORE_KEY) !== null; } catch { return true; } })());
  const templatesLoadedRef = useRef(false);
  const [templates, setTemplates] = useState<MsgTemplate[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(TEMPLATE_STORE_KEY) || 'null');
      if (Array.isArray(saved)) return saved.filter((t: any) => t && typeof t.name === 'string' && typeof t.content === 'string');
    } catch {}
    return DEFAULT_TEMPLATES.map((t, i) => ({ id: `tpl-default-${i}`, ...t }));
  });
  useEffect(() => {
    try { localStorage.setItem(TEMPLATE_STORE_KEY, JSON.stringify(templates)); } catch {}
    // Ghi thêm ra file trong máy để không mất khi bộ nhớ cửa sổ bị xoá
    if (templatesLoadedRef.current) (window as any).electronAPI?.saveStore?.('msg_templates', templates);
  }, [templates]);
  useEffect(() => {
    const api = (window as any).electronAPI;
    if (!api?.loadStoreAll) { templatesLoadedRef.current = true; return; }
    api.loadStoreAll().then((files: any) => {
      const saved = files?.msg_templates?.value;
      if (!hadLocalTemplatesRef.current && Array.isArray(saved) && saved.length) setTemplates(saved);
      else api.saveStore?.('msg_templates', templates);
    }).catch(() => {}).finally(() => { templatesLoadedRef.current = true; });
  }, []);
  const [activeTemplateId, setActiveTemplateId] = usePersisted<string | null>('mc_active_tpl', templates[0]?.id || null);
  const [templateEditMode, setTemplateEditMode] = useState<'none' | 'new' | 'rename'>('none');
  const [templateNameDraft, setTemplateNameDraft] = useState('');

  const [messageTemplate, setMessageTemplate] = usePersisted<string>('mc_msg_template', templates[0]?.content || '');
  const messageTemplateRef = useRef<HTMLTextAreaElement>(null);
  // Tài khoản gửi: nhớ lựa chọn lần trước (chỉ tính các tài khoản đang online)
  const [savedAccountIds, setSelectedAccountIds] = usePersisted<string[]>('mc_account_ids',
    activeAccounts.length > 0 ? [activeAccounts[0].id] : []
  );
  const selectedAccountIds = savedAccountIds.filter(id => activeAccounts.some(a => a.id === id));
  const [delaySeconds, setDelaySeconds] = usePersisted<number>('mc_delay', 25);
  const [maxPerDay, setMaxPerDay] = usePersisted<number>('mc_max_per_day', 100);
  const [voucherCode, setVoucherCode] = usePersisted<string>('mc_voucher', '');
  // File đính kèm: lưu lại (đường dẫn) để tắt/mở app vẫn còn; mở lại thì kiểm tra file còn trên máy không
  const ATTACH_KEY = 'milkyway_zalo_v2_mc_attachments';
  const [attachments, setAttachments] = useState<PickedFile[]>(() => {
    try { const v = JSON.parse(localStorage.getItem(ATTACH_KEY) || '[]'); return Array.isArray(v) ? v.filter((f: any) => f && f.path) : []; } catch { return []; }
  });
  useEffect(() => { try { localStorage.setItem(ATTACH_KEY, JSON.stringify(attachments)); } catch {} }, [attachments]);
  // Mở lại: chuyển sang bản sao trong app (file gốc bị xoá/đổi chỗ vẫn gửi được); file đã mất thì bỏ ra và báo
  useKeepAttachments(attachments, setAttachments, names => addLog('warning', 'File đính kèm không còn trên máy', `Đã bỏ ${names.length} file vì đã bị xoá/đổi chỗ: ${names.join(', ')}. Chọn lại nếu cần.`));
  const attachmentsAtLaunchRef = useRef<string[]>([]);
  const [skipFriends, setSkipFriends] = useState<boolean>(() => { try { return localStorage.getItem('milkyway_zalo_v2_mc_skip_friends') === '1'; } catch { return false; } });
  const skipFriendsAtLaunchRef = useRef(false);
  // Sổ đã gửi: bỏ qua người đã được nhắn trong N ngày (qua mọi tài khoản, qua nhiều ngày)
  const [skipSentDays, setSkipSentDays] = useSkipSentDays('mc_skip_sent_days');
  const skipSentAtLaunchRef = useRef(0);
  const blockedUidsRef = useRef<string[]>([]);
  const templateUsesVoucher = /\{ma_voucher\}|\{voucher\}/i.test(messageTemplate);
  const today = new Date().toLocaleDateString('sv-SE');
  const sentToday = (acc: { todaySentMessages?: number; countersDate?: string }) =>
    acc.countersDate && acc.countersDate !== today ? 0 : (acc.todaySentMessages || 0);

  // Parsing report
  const [parseReport, setParseReport] = useState(() => parsePhoneListFromText(inputText));

  // Active run state
  const [tasks, setTasks] = useState<MessageTask[]>([]);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [activeCampaignId, setActiveCampaignId] = useState<string | null>(null);

  const phoneFileRef = useRef<HTMLInputElement>(null);
  const templateFileRef = useRef<HTMLInputElement>(null);
  const runTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Anti-duplicate protection: tracks recipients sent during this active campaign run
  const tasksRef = useRef<MessageTask[]>([]);
  tasksRef.current = tasks;
  const sentPhonesInRunRef = useRef<Set<string>>(new Set());
  const sentUidsInRunRef = useRef<Set<string>>(new Set());
  // Zalo tạm khoá tìm số: theo từng tài khoản, tới mốc thời gian nào
  const limitedUntilByAccRef = useRef<Map<string, number>>(new Map());
  const blockedAccRef = useRef<Set<string>>(new Set()); // tài khoản bị Zalo cấm / hạn chế trong lần chạy này
  const [limitedUntil, setLimitedUntil] = useState(0);
  const [limitedMessage, setLimitedMessage] = useState('');
  const [nextDueAt, setNextDueAt] = useState(0);
  const [retryTick, setRetryTick] = useState(0);
  const limitTimerRef = useRef<any>(null);

  useEffect(() => {
    setParseReport(parsePhoneListFromText(inputText));
  }, [inputText]);

  // Dọn danh sách: xoá các số đã nhắn (theo Sổ đã gửi) và các số lần trước bị lỗi (chưa có Zalo / chặn tin người lạ)
  const [cleaning, setCleaning] = useState(false);
  const handleCleanList = async () => {
    const eapi = (window as any).electronAPI;
    if (!eapi?.lookupSentLedger) { alert('Bản app này chưa hỗ trợ dọn danh sách.'); return; }
    const lines = inputText.split(/\r?\n/);
    // mỗi dòng -> người nhận (nếu dòng hợp lệ)
    const targets = lines.map(l => {
      const c = parsePhoneListFromText(l).validContacts[0];
      if (!c) return null;
      const ut = parseUidTarget(c.phone);
      return ut ? (ut.owner ? { accountId: ut.owner, uid: ut.uid, phone: '' } : null) : { accountId: '', uid: '', phone: c.phone };
    });
    const idx = targets.map((t, i) => (t ? i : -1)).filter(i => i >= 0);
    if (!idx.length) { alert('Danh sách chưa có số hợp lệ.'); return; }
    setCleaning(true);
    try {
      const res: any[] = await eapi.lookupSentLedger(idx.map(i => targets[i]));
      const minAt = skipSentDays > 0 ? Date.now() - skipSentDays * 86400000 : 0;
      const drop = new Set<number>();
      let nSent = 0, nFail = 0;
      idx.forEach((li, k) => {
        const r = res?.[k] || {};
        if (r.m && r.m.at >= minAt) { drop.add(li); nSent++; }
        else if (r.x || r.xm) { drop.add(li); nFail++; }
      });
      if (!drop.size) { alert('Không có số nào cần dọn: chưa ai trong danh sách đã nhận tin hoặc bị lỗi trước đó.'); return; }
      const keep = lines.filter((_, i) => !drop.has(i));
      const ok = window.confirm(
        `Xoá ${drop.size} số khỏi danh sách "${listName || 'chưa đặt tên'}":\n` +
        `• ${nSent} số đã nhận tin${skipSentDays > 0 ? ` trong ${skipSentDays} ngày qua` : ''}\n` +
        `• ${nFail} số lần trước bị lỗi (chưa có Zalo / chặn tìm kiếm / chặn tin người lạ, nhớ 30 ngày)\n\n` +
        `Còn lại ${idx.length - drop.size} số. Danh sách đã lưu cũng được cập nhật. Tiếp tục?`
      );
      if (!ok) return;
      const text = keep.join('\n');
      setInputText(text);
      if (listName.trim()) saveList('mc', listName, text, parsePhoneListFromText(text).validContacts.length);
      addLog('info', 'Dọn danh sách gửi tin', `Đã xoá ${nSent} số đã nhận tin và ${nFail} số lỗi khỏi danh sách "${listName}". Còn ${idx.length - drop.size} số.`);
    } catch (e: any) {
      alert('Lỗi khi dọn danh sách: ' + (e?.message || e));
    } finally { setCleaning(false); }
  };

  const handlePhoneFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => {
      const text = ev.target?.result as string;
      if (text) {
        setInputText(text);
        const name = nameFromFile(file.name);
        setListName(name);
        saveList('mc', name, text, parsePhoneListFromText(text).validContacts.length);
        addLog('info', 'Tải danh sách gửi tin', `Đã tải ${file.name} (lưu với tên "${name}")`);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleTemplateFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => {
      const text = ev.target?.result as string;
      if (text) {
        setMessageTemplate(text.replace(/^﻿/, ''));
        setActiveTemplateId(null);
        addLog('info', 'Tải mẫu tin nhắn', `Đã nhập nội dung từ file mẫu: ${file.name} (bấm "+ Thêm mẫu" để lưu thành mẫu)`);
      }
    };
    reader.readAsText(file);
  };

  const handleToggleAccount = (id: string) => {
    setSelectedAccountIds(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    );
  };

  // Preview message with first contact
  const previewSample = renderPersonalizedMessage(
    messageTemplate,
    {
      name: parseReport.validContacts[0]?.name || 'Nguyễn Văn A',
      phone: parseReport.validContacts[0]?.normalized || '09xxxxxxxx',
      salutation: 'Anh/Chị',
      voucher: voucherCode.trim() || '[CHƯA NHẬP MÃ]',
    },
    0
  );

  // Start campaign execution
  const handleLaunchCampaign = () => {
    if (parseReport.validContacts.length === 0) {
      alert('Không có số điện thoại hợp lệ nào!');
      return;
    }
    if (!listName.trim()) {
      alert('Hãy đặt "Tên danh sách" trước khi chạy, để lần sau biết danh sách này đã gửi chưa.');
      listNameInputRef.current?.focus();
      return;
    }
    if (selectedAccountIds.length === 0) {
      alert('Vui lòng chọn ít nhất 1 tài khoản Zalo gửi tin.');
      return;
    }
    if (templateUsesVoucher && !voucherCode.trim()) {
      alert('Nội dung có biến {ma_voucher} nhưng chưa nhập mã voucher. Hãy nhập mã thật hoặc xoá biến này khỏi tin nhắn.');
      return;
    }
    if (!messageTemplate.trim() && attachments.length === 0) {
      alert('Chưa nhập nội dung tin nhắn hoặc chọn file đính kèm.');
      return;
    }
    if (!confirmBigSend(parseReport.validContacts.length, delaySeconds, 'gửi tin nhắn', selectedAccountIds.length)) return;

    // Prepare tasks with blacklist opt-out filter check
    const initialTasks: MessageTask[] = parseReport.validContacts.map((c, idx) => {
      const assignedAccountId = selectedAccountIds[idx % selectedAccountIds.length];

      // Check if phone is in CRM blacklist
      const crmContact = contacts.find(con => (c.uid ? contactUid(con) === c.uid : con.normalizedPhone === c.normalized));
      const isBlacklisted = crmContact?.isOptOut;

      const rendered = renderPersonalizedMessage(
        messageTemplate,
        {
          name: c.name || `Khách hàng ${c.normalized.slice(-4)}`,
          phone: c.normalized,
          salutation: 'Anh/Chị',
          voucher: voucherCode.trim(),
        },
        idx
      );

      return {
        id: 'msg-task-' + idx + '-' + Date.now(),
        phone: c.normalized,
        normalizedPhone: c.normalized,
        contactName: c.name || `Khách hàng ${c.normalized.slice(-4)}`,
        renderedMessage: rendered,
        status: isBlacklisted ? 'opt_out' : 'pending',
        accountId: assignedAccountId,
        error: isBlacklisted ? 'Khách hàng nằm trong blacklist' : undefined,
      };
    });

    const newCampId = createCampaign(
      {
        name: `${campaignName.trim() || `Chiến dịch gửi tin ${new Date().toLocaleDateString('vi-VN')}`} · DS: ${listName.trim()}`,
        type: 'txt_message',
        accountIds: selectedAccountIds,
        totalCount: initialTasks.length,
        messageTemplate,
        delaySeconds,
        maxPerDay,
      },
      initialTasks
    );

    // Lưu danh sách theo tên + ghi nhận đã chạy (lần sau mở lại thấy "đã chạy N lần, gần nhất lúc...")
    saveList('mc', listName, inputText, parseReport.validContacts.length);
    markListRun('mc', listName);

    // Reset deduplication tracker for this new campaign execution
    sentPhonesInRunRef.current = new Set();
    sentUidsInRunRef.current = new Set();
    runIdRef.current += 1;
    inFlightRef.current = null;
    lastProcessedRef.current = null;
    nextDueAtRef.current = 0;
    sentInRunByAccRef.current = new Map();
    templateAtLaunchRef.current = messageTemplate;
    voucherAtLaunchRef.current = voucherCode.trim();
    for (const [id, t] of Array.from(limitedUntilByAccRef.current.entries())) if (t <= Date.now()) limitedUntilByAccRef.current.delete(id);
    blockedAccRef.current.clear();
    setLimitedUntil(0);
    setLimitedMessage('');
    attachmentsAtLaunchRef.current = attachments.map(f => f.path);
    skipFriendsAtLaunchRef.current = skipFriends;
    skipSentAtLaunchRef.current = skipSentDays;
    blockedUidsRef.current = contacts.filter(c => c.isOptOut).map(c => contactUid(c)).filter(Boolean);

    setActiveCampaignId(newCampId);
    setTasks(initialTasks);
    tasksRef.current = initialTasks;
    setCurrentIndex(0);
    processingRef.current = true;
    pausedRef.current = false;
    setIsProcessing(true);
    setIsPaused(false);
    startCampaign(newCampId);
  };


  // Nhận danh sách khách do màn Quản lý khách hàng chuyển sang
  useEffect(() => {
    if (!pendingRecipients || pendingRecipients.target !== 'messaging') return;
    if (isProcessing) {
      alert('Đang có chiến dịch nhắn tin chạy. Hãy đợi xong hoặc bấm Dừng hẳn rồi chuyển danh sách khách sang lại.');
    } else {
      setInputText(pendingRecipients.text);
      setListName(`Khách chọn từ CRM ${fmtListTime(Date.now())} (${pendingRecipients.count})`);
      addLog('info', 'Nhận danh sách từ Khách hàng', `Đã điền ${pendingRecipients.count} khách đã chọn vào danh sách gửi.`);
    }
    setPendingRecipients(null);
  }, [pendingRecipients]);

  // ===== Vòng gửi tin =====
  // Nguyên tắc chống gửi trùng: mỗi task chỉ được gửi đúng 1 lần (khoá inFlightRef theo runId + index),
  // kết quả luôn được ghi lại kể cả khi bấm Tạm dừng giữa chừng; Tạm dừng/Dừng chỉ chặn việc chuyển sang số kế tiếp.
  const runIdRef = useRef(0);
  const inFlightRef = useRef<string | null>(null);
  const lastProcessedRef = useRef<string | null>(null);
  const processingRef = useRef(false);
  const pausedRef = useRef(false);
  const delayRef = useRef(delaySeconds);
  delayRef.current = delaySeconds;
  const maxPerDayRef = useRef(maxPerDay);
  maxPerDayRef.current = maxPerDay;
  const accountsRef = useRef(accounts);
  accountsRef.current = accounts;
  const selectedAccountIdsRef = useRef(selectedAccountIds);
  selectedAccountIdsRef.current = selectedAccountIds;
  const templateAtLaunchRef = useRef(messageTemplate);
  const voucherAtLaunchRef = useRef('');
  // Số tin đã gửi trong lần chạy này theo từng tài khoản (cộng với todaySentMessages để so giới hạn)
  const sentInRunByAccRef = useRef<Map<string, number>>(new Map());

  const nextDueAtRef = useRef(0); // thời điểm sớm nhất được gửi số kế tiếp (giữ giãn cách kể cả khi Tạm dừng/Tiếp tục)
  const scheduleNext = (runId: number, fromIndex: number, waitMs: number) => {
    if (runTimerRef.current) clearTimeout(runTimerRef.current);
    nextDueAtRef.current = Date.now() + waitMs;
    setNextDueAt(Date.now() + waitMs);
    runTimerRef.current = setTimeout(() => {
      if (runIdRef.current !== runId || !processingRef.current || pausedRef.current) return;
      setCurrentIndex(prev => (prev === fromIndex ? prev + 1 : prev));
    }, waitMs);
  };

  const updateTask = (index: number, patch: Partial<MessageTask>) => {
    setTasks(prev => {
      const next = prev.map((t, idx) => (idx === index ? { ...t, ...patch } : t));
      tasksRef.current = next;
      return next;
    });
  };

  // Chọn tài khoản còn hạn mức: ưu tiên tài khoản đã phân, hết hạn mức thì xoay sang tài khoản khác
  const pickAccountWithQuota = (preferredId: string): string | null => {
    const limit = Number(maxPerDayRef.current) || 0;
    const usage = (id: string) => {
      const acc = accountsRef.current.find(a => a.id === id);
      const persisted = acc ? sentToday(acc) : 0;
      return Math.max(persisted, sentInRunByAccRef.current.get(id) || 0);
    };
    const ids = selectedAccountIdsRef.current.length ? selectedAccountIdsRef.current : [preferredId];
    const ordered = [preferredId, ...ids.filter(id => id !== preferredId)];
    return ordered.find(id => ids.includes(id) && (limit <= 0 || usage(id) < limit)) || null;
  };

  useEffect(() => {
    if (!isProcessing || isPaused) return;
    const runId = runIdRef.current;

    const currentTasks = tasksRef.current;
    if (currentIndex >= currentTasks.length) {
      processingRef.current = false;
      setIsProcessing(false);
      if (activeCampaignId) {
        updateCampaign(activeCampaignId, {
          status: 'completed',
          completedAt: new Date().toLocaleString('sv-SE').replace('T', ' '),
        });
      }
      addLog('success', 'Hoàn tất chiến dịch', 'Toàn bộ tin nhắn trong chiến dịch đã được xử lý.');
      return;
    }

    const currentTask = currentTasks[currentIndex];
    const lockKey = `${runId}:${currentIndex}`;
    // Task này đang được gửi dở (vd bấm Tạm dừng rồi Tiếp tục ngay) -> chờ kết quả, KHÔNG gửi lại
    if (inFlightRef.current === lockKey) return;

    // Task vừa gửi xong ở lượt này: việc chuyển số do hẹn giờ giãn cách đảm nhận, không nhảy ngay
    if (lastProcessedRef.current === lockKey) return;

    if (!currentTask || currentTask.status !== 'pending') {
      setCurrentIndex(prev => (prev === currentIndex ? prev + 1 : prev));
      return;
    }

    const targetPhone = currentTask.normalizedPhone || currentTask.phone;

    // Chống trùng theo số điện thoại trong lần chạy
    if (sentPhonesInRunRef.current.has(targetPhone)) {
      updateTask(currentIndex, {
        status: 'already_sent',
        processedAt: new Date().toLocaleTimeString('vi-VN'),
        error: 'Số điện thoại này đã nhận tin trong lần chạy này (bỏ qua tránh gửi trùng)',
      });
      addLog('info', 'Bỏ qua tin nhắn trùng', `Số ${targetPhone} đã nhận tin nhắn trong đợt chạy này.`);
      setCurrentIndex(prev => (prev === currentIndex ? prev + 1 : prev));
      return;
    }

    // Giới hạn tin/ngày/tài khoản
    // UID Zalo chỉ dùng được với tài khoản đã thấy người đó (mỗi tài khoản Zalo thấy 1 mã UID khác nhau)
    // -> dòng "uid:...@tàiKhoản" luôn gửi bằng đúng tài khoản sở hữu UID
    const uidTarget = parseUidTarget(targetPhone);
    // Ưu tiên tài khoản sở hữu UID nếu anh có chọn nó; nếu không, tài khoản khác gửi và app tự quy đổi UID (qua danh thiếp)
    const uidOwner = uidTarget?.owner && selectedAccountIdsRef.current.includes(uidTarget.owner) && accountsRef.current.some(a => a.id === uidTarget.owner) ? uidTarget.owner : '';
    const sendAccountIdQuota = uidOwner || pickAccountWithQuota(currentTask.accountId);
    if (sendAccountIdQuota && !uidOwner) {
      const nowTs = Date.now();
      const ids = selectedAccountIdsRef.current.length ? selectedAccountIdsRef.current : [sendAccountIdQuota];
      const free = [sendAccountIdQuota, ...ids.filter(id => id !== sendAccountIdQuota)].find(id => !blockedAccRef.current.has(id) && (limitedUntilByAccRef.current.get(id) || 0) <= nowTs && pickAccountWithQuota(id) === id);
      if (!free && ids.every(id => blockedAccRef.current.has(id))) { pausedRef.current = true; setIsPaused(true); return; }
      if (!free) {
        const until = Math.min(...ids.map(id => limitedUntilByAccRef.current.get(id) || nowTs));
        setLimitedUntil(until);
        if (limitTimerRef.current) clearTimeout(limitTimerRef.current);
        limitTimerRef.current = setTimeout(() => {
          if (runIdRef.current !== runId || !processingRef.current || pausedRef.current) return;
          setLimitedUntil(0);
          addLog('info', 'Tiếp tục chiến dịch', 'Đã tới giờ Zalo cho tìm số điện thoại lại, tự chạy tiếp.');
          setRetryTick(x => x + 1);
        }, Math.max(1000, until - nowTs));
        return;
      }
      if (limitedUntil) { setLimitedUntil(0); }
      if (free !== currentTask.accountId) updateTask(currentIndex, { accountId: free });
      currentTask.accountId = free;
    }
    if (uidOwner && currentTask.accountId !== uidOwner) { updateTask(currentIndex, { accountId: uidOwner }); currentTask.accountId = uidOwner; }
    const sendAccountId = uidOwner || (sendAccountIdQuota ? currentTask.accountId : null);
    if (!sendAccountId) {
      processingRef.current = false;
      setIsProcessing(false);
      if (activeCampaignId) updateCampaign(activeCampaignId, { status: 'paused' });
      addLog('warning', 'Dừng chiến dịch: hết hạn mức', `Tất cả tài khoản đã chọn đã đạt giới hạn ${maxPerDayRef.current} tin/ngày. Còn ${currentTasks.length - currentIndex} số chưa gửi.`);
      alert(`Tất cả tài khoản đã chọn đã đạt giới hạn ${maxPerDayRef.current} tin/ngày. Chiến dịch dừng tại số thứ ${currentIndex + 1}.`);
      return;
    }

    inFlightRef.current = lockKey;
    if (sendAccountId !== currentTask.accountId) updateTask(currentIndex, { accountId: sendAccountId });

    const executeMessageTask = async () => {
      const messageToSend = renderPersonalizedMessage(
        templateAtLaunchRef.current,
        {
          name: currentTask.contactName,
          phone: targetPhone,
          salutation: 'Anh/Chị',
          voucher: voucherAtLaunchRef.current,
        },
        currentIndex
      );

      const api = (window as any).electronAPI;
      let res: any = null;
      try {
        if (api?.sendCampaignMessage) {
          res = await api.sendCampaignMessage({ accountId: sendAccountId, ...(targetPhone.startsWith('uid:') ? { uid: uidTarget?.uid || targetPhone.slice(4), uidOwner: uidTarget?.owner, name: currentTask.contactName } : { phone: targetPhone }), message: messageToSend, attachments: attachmentsAtLaunchRef.current, blockedUids: blockedUidsRef.current, runId: `mc-${runId}`, skipFriends: skipFriendsAtLaunchRef.current, skipSentDays: skipSentAtLaunchRef.current });
        } else {
          res = await fetch('/api/messages/send-single', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ accountId: sendAccountId, phone: targetPhone, message: messageToSend }),
          }).then(r => r.json()).catch(e => ({ success: false, status: 'failed', error: e.message }));
        }
      } catch (err: any) {
        res = { success: false, status: 'failed', error: err?.message || 'Lỗi gửi tin' };
      }

      // Kết quả thuộc lần chạy cũ (đã Dừng hẳn và chạy lại) -> bỏ qua
      if (runIdRef.current !== runId) return;
      inFlightRef.current = null;
      lastProcessedRef.current = lockKey;

      if (res?.status === 'account_blocked') {
        // Zalo cấm / hạn chế TÀI KHOẢN GỬI: không dùng tài khoản này nữa trong lần chạy; người này gửi lại bằng tài khoản khác
        blockedAccRef.current.add(sendAccountId);
        lastProcessedRef.current = null;
        const accName = accountsRef.current.find(a => a.id === sendAccountId)?.name || sendAccountId;
        const others = (selectedAccountIdsRef.current.length ? selectedAccountIdsRef.current : [sendAccountId]).filter(id => !blockedAccRef.current.has(id));
        updateTask(currentIndex, { error: `Tài khoản ${accName} bị Zalo hạn chế${others.length ? ', chuyển tài khoản khác' : ''}` });
        addLog('error', 'Tài khoản bị Zalo hạn chế', `${accName}: ${res.error || ''}. ${others.length ? `Đã ngừng dùng tài khoản này, gửi tiếp bằng ${others.length} tài khoản còn lại.` : 'Không còn tài khoản nào gửi được -> ĐÃ TẠM DỪNG chiến dịch.'}`, sendAccountId);
        if (others.length) { setRetryTick(x => x + 1); return; }
        pausedRef.current = true;
        setIsPaused(true);
        setTimeout(() => alert(`Zalo đang hạn chế tài khoản ${accName}:\n${res.error || ''}\n\nChiến dịch đã TẠM DỪNG. Nên nghỉ tài khoản này 1–2 ngày (hoặc chọn tài khoản khác) rồi bấm Tiếp tục.`), 0);
        return;
      }

      if (res?.status === 'rate_limited') {
        const until = Math.max(Number(res.retryAt) || 0, Date.now() + 60000) + 60000;
        limitedUntilByAccRef.current.set(sendAccountId, until);
        setLimitedMessage(String(res.error || ''));
        lastProcessedRef.current = null;
        updateTask(currentIndex, { error: `Zalo tạm khoá tìm số, chờ tới ${new Date(until).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}` });
        const accName = accountsRef.current.find(a => a.id === sendAccountId)?.name || sendAccountId;
        addLog('warning', 'Zalo tạm khoá tìm số điện thoại', `Tài khoản ${accName} bị khoá tìm số tới ${new Date(until).toLocaleTimeString('vi-VN')}. App tự dừng, đổi tài khoản khác nếu có, hoặc chờ tới giờ rồi chạy tiếp. Zalo báo: ${res.error || ''}`, sendAccountId);
        setRetryTick(x => x + 1);
        return;
      }

      if (res?.status === 'missing_files') {
        // Thiếu file đính kèm: chưa gửi gì cho người này -> tạm dừng, bấm Tiếp tục sẽ gửi lại đúng người này
        lastProcessedRef.current = null;
        pausedRef.current = true;
        setIsPaused(true);
        updateTask(currentIndex, { error: 'Tạm dừng: thiếu file đính kèm' });
        addLog('error', 'Thiếu file đính kèm — đã tạm dừng chiến dịch nhắn tin', `${res.error || ''} Chọn lại file rồi bấm Tiếp tục.`);
        setTimeout(() => alert(missingFilesAlert(String(res.error || ''))), 0);
        return;
      }

      let newStatus: ProcessingStatus = res?.status || (res?.success ? 'success' : 'failed');
      let errorMsg: string | undefined = res?.skippedSent ? formatSentBefore(res, accountsRef.current) : res?.error;
      const realUserName: string = res?.userName || currentTask.contactName || '';

      // Chống trùng theo UID Zalo thật (2 số khác nhau cùng 1 tài khoản Zalo)
      if (newStatus === 'success' && res?.userId && sentUidsInRunRef.current.has(String(res.userId))) {
        errorMsg = `Lưu ý: tài khoản Zalo [${realUserName}] đã nhận tin từ số khác trong chiến dịch này`;
      }

      if (newStatus === 'success') {
        sentPhonesInRunRef.current.add(targetPhone);
        if (res?.userId) sentUidsInRunRef.current.add(String(res.userId));
        sentInRunByAccRef.current.set(
          sendAccountId,
          Math.max(
            sentInRunByAccRef.current.get(sendAccountId) || 0,
            (() => { const a = accountsRef.current.find(x => x.id === sendAccountId); return a ? sentToday(a) : 0; })()
          ) + 1
        );
        bumpAccountCounter(sendAccountId, 'todaySentMessages');
        recordContactTouch({ phone: targetPhone, uid: res?.userId, accountId: sendAccountId });
        const fileNote = attachmentsAtLaunchRef.current.length ? `, kèm ${res?.attachmentsSent || 0}/${attachmentsAtLaunchRef.current.length} file` : '';
        if (res?.attachmentError) errorMsg = `Đã gửi chữ nhưng file đính kèm lỗi: ${res.attachmentError}`;
        addLog(res?.attachmentError ? 'warning' : 'success', 'Gửi tin chiến dịch', `Đã gửi tin nhắn thật tới ${realUserName} (${targetPhone})${fileNote}`, sendAccountId);
      } else if (newStatus === 'already_sent') {
        addLog('info', 'Bỏ qua tin trùng', `${targetPhone}: ${errorMsg || 'Đã nhận tin gần đây'}`, sendAccountId);
      } else if (res?.skippedFailed) {
        addLog('info', 'Bỏ qua số lỗi hôm trước', `${targetPhone}: ${errorMsg || ''}`, sendAccountId);
      } else {
        addLog('warning', 'Tin chiến dịch không gửi được', `${targetPhone}: ${errorMsg || 'Thất bại'}`, sendAccountId);
      }

      updateTask(currentIndex, {
        contactName: realUserName,
        accountId: sendAccountId,
        renderedMessage: res?.finalMessage || messageToSend,
        status: newStatus,
        processedAt: new Date().toLocaleTimeString('vi-VN'),
        error: errorMsg,
      });

      // Giãn cách: chỉ chờ đủ thời gian khi thực sự đã gửi; số lỗi/bỏ qua chuyển nhanh
      // Số cuối cùng: kết thúc chiến dịch ngay, không cần chờ giãn cách
      const isLast = currentIndex >= tasksRef.current.length - 1;
      // Mỗi số đều đã tìm trên Zalo -> luôn chờ đủ giãn cách (số lỗi chờ ngắn là nguyên nhân bị khoá tìm số)
      // Bỏ qua theo Sổ đã gửi mà chưa cần tra Zalo -> chuyển người kế tiếp ngay
      const waitMs = isLast ? 0 : res?.fast ? 300 : Math.max(2000, Number(delayRef.current) * 1000 * (0.85 + Math.random() * 0.3));
      scheduleNext(runId, currentIndex, waitMs);
    };

    executeMessageTask();
    // Không huỷ tác vụ đang gửi khi effect chạy lại: Tạm dừng/Dừng được xử lý qua processingRef/pausedRef
  }, [isProcessing, isPaused, currentIndex, activeCampaignId, retryTick]);

  // Đồng bộ số liệu chiến dịch từ danh sách task (luôn khớp với bảng nhật ký)
  useEffect(() => {
    if (!activeCampaignId || tasks.length === 0) return;
    updateCampaign(activeCampaignId, {
      processedCount: tasks.filter(t => t.status !== 'pending').length,
      successCount: tasks.filter(t => t.status === 'success').length,
      failedCount: tasks.filter(t => t.status === 'failed').length,
    });
  }, [tasks, activeCampaignId]);

  const handlePauseCampaign = () => {
    pausedRef.current = true;
    if (runTimerRef.current) clearTimeout(runTimerRef.current);
    if (limitTimerRef.current) clearTimeout(limitTimerRef.current);
    setIsPaused(true);
    if (activeCampaignId) pauseCampaign(activeCampaignId);
  };

  const handleResumeCampaign = () => {
    pausedRef.current = false;
    blockedAccRef.current.clear(); // anh/chị bấm Tiếp tục: thử lại cả tài khoản từng bị hạn chế
    attachmentsAtLaunchRef.current = attachments.map(f => f.path); // tiếp tục với file đính kèm hiện tại (vd vừa chọn lại)
    // Task hiện tại đã có kết quả (xong trong lúc tạm dừng) -> chờ nốt thời gian giãn cách còn lại rồi mới gửi số kế tiếp
    const idx = currentIndex;
    const t = tasksRef.current[idx];
    if (t && t.status !== 'pending' && inFlightRef.current === null) {
      scheduleNext(runIdRef.current, idx, Math.max(300, nextDueAtRef.current - Date.now()));
    }
    setIsPaused(false);
    setRetryTick(x => x + 1);
    if (activeCampaignId) startCampaign(activeCampaignId);
  };

  const handleStopCampaign = () => {
    processingRef.current = false;
    pausedRef.current = false;
    runIdRef.current += 1; // vô hiệu mọi kết quả/hẹn giờ của lần chạy này
    inFlightRef.current = null;
    setIsProcessing(false);
    setIsPaused(false);
    if (runTimerRef.current) clearTimeout(runTimerRef.current);
    if (limitTimerRef.current) clearTimeout(limitTimerRef.current);
    setLimitedUntil(0);
    setNextDueAt(0);
    if (activeCampaignId) stopCampaign(activeCampaignId);
    addLog('warning', 'Dừng chiến dịch', 'Đã dừng ngay chiến dịch nhắn tin.');
  };

  const exportReport = () => {
    if (tasks.length === 0) return;
    downloadTxtFile(
      `Bao_cao_Chien_dich_Nhan_tin_${new Date().toISOString().split('T')[0]}.txt`,
      buildReportTxt(
        `BÁO CÁO CHIẾN DỊCH: ${campaignName}`,
        ['SĐT', 'Người nhận', 'Tài khoản gửi', 'Trạng thái', 'Thời gian', 'Nội dung đã gửi', 'Ghi chú'],
        tasks.map(t => [
          t.normalizedPhone,
          t.contactName || '',
          accounts.find(a => a.id === t.accountId)?.name || '',
          STATUS_LABELS[t.status] || t.status,
          t.processedAt || '',
          t.renderedMessage,
          t.error || '',
        ])
      )
    );
  };

  const processedCount = tasks.filter(t => t.status !== 'pending').length;
  // Thanh tiến trình nổi (hiện ở mọi màn hình)
  const curTask = tasks[currentIndex];
  useProgressJob('messaging', isProcessing ? {
    label: `Chiến dịch nhắn tin${listName ? ` · ${listName}` : ''}`,
    done: processedCount,
    total: tasks.length,
    paused: isPaused,
    nextAt: nextDueAt > Date.now() ? nextDueAt : undefined,
    detail: limitedUntil > Date.now()
      ? `Zalo tạm khoá tìm số, chờ tới ${new Date(limitedUntil).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`
      : curTask ? `${curTask.contactName || curTask.phone}${curTask.accountId ? ' · từ ' + (accounts.find(a => a.id === curTask.accountId)?.name || '') : ''}` : undefined,
  } : null);
  const successCount = tasks.filter(t => t.status === 'success').length;
  const failedCount = tasks.filter(t => t.status === 'failed').length;
  const optOutCount = tasks.filter(t => t.status === 'opt_out').length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center space-x-2">
            <MessageSquareText className="w-5 h-5 text-[#D4AF37]" />
            <span>Chiến Dịch Nhắn Tin</span>
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Gửi tin nhắn cho danh sách số điện thoại (hoặc khách chọn từ màn Khách hàng), mỗi tin tự thay tên và xoay vòng tài khoản gửi.
          </p>
        </div>

        <div className="flex items-center space-x-2">
          <input
            type="file"
            accept=".txt"
            ref={phoneFileRef}
            onChange={handlePhoneFileUpload}
            className="hidden"
          />
          <button
            onClick={() => phoneFileRef.current?.click()}
            className="px-3.5 py-2 rounded-xl bg-slate-900/80 border border-white/15 text-slate-200 hover:text-white hover:border-[#D4AF37]/50 text-xs font-semibold transition-all flex items-center space-x-1.5 cursor-pointer"
          >
            <Upload className="w-4 h-4 text-[#D4AF37]" />
            <span>Tải DS Số (TXT)</span>
          </button>

          <input
            type="file"
            accept=".txt"
            ref={templateFileRef}
            onChange={handleTemplateFileUpload}
            className="hidden"
          />
          <button
            onClick={() => templateFileRef.current?.click()}
            className="px-3.5 py-2 rounded-xl bg-slate-900/80 border border-white/15 text-slate-200 hover:text-white hover:border-[#D4AF37]/50 text-xs font-semibold transition-all flex items-center space-x-1.5 cursor-pointer"
          >
            <FileCode className="w-4 h-4 text-[#D4AF37]" />
            <span>Tải Mẫu Tin (TXT)</span>
          </button>
        </div>
      </div>

      {/* Grid: Setup Campaign & Send Settings */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left 2 Cols: Campaign Setup & Phone List */}
        <div className="lg:col-span-2 glass-card rounded-2xl p-5 border border-white/10 space-y-4">
          <div>
            <label className="block text-xs font-bold text-white mb-1.5">
              Tên chiến dịch tiếp thị
            </label>
            <input
              type="text"
              value={campaignName}
              onChange={e => setCampaignName(e.target.value)}
              placeholder="Ví dụ: Tri ân khách hàng tháng 11"
              className="w-full px-3 py-2 rounded-xl glass-input text-xs font-medium"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-bold text-white flex items-center space-x-2">
                <FileText className="w-4 h-4 text-[#D4AF37]" />
                <span>Danh sách số điện thoại nhận tin (TXT / Nhập trực tiếp)</span>
              </label>
              <span className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCleanList}
                  disabled={isProcessing || cleaning || !parseReport.validContacts.length}
                  title="Xoá khỏi danh sách các số đã nhận tin và các số lần trước bị lỗi, để lần chạy sau bắt đầu ngay từ người chưa gửi"
                  className="px-2 py-0.5 rounded-md border border-[#D4AF37]/40 text-[11px] font-semibold text-[#F5E08F] hover:bg-[#D4AF37]/10 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {cleaning ? 'Đang dọn…' : '🧹 Dọn số đã gửi / số lỗi'}
                </button>
                <span className="text-[11px] text-emerald-400 font-mono font-medium">
                  {parseReport.validContacts.length} số hợp lệ
                </span>
              </span>
            </div>
            <div className="mb-2">
              <SavedListBar
                scope="mc"
                name={listName}
                onNameChange={setListName}
                text={inputText}
                count={parseReport.validContacts.length}
                onLoad={(t, n) => { setInputText(t); setListName(n); }}
                disabled={isProcessing}
                nameInputRef={listNameInputRef}
              />
            </div>
            <textarea
              rows={5}
              value={inputText}
              onChange={e => setInputText(e.target.value)}
              placeholder="Nhập hoặc dán danh sách số điện thoại nhận tin tại đây (mỗi số 1 dòng hoặc tải file TXT)&#10;Định dạng hỗ trợ:&#10;0988776655&#10;0912345678, Nguyễn Văn A&#10;0908123456, Chị Hương"
              className="w-full p-3 rounded-xl glass-input text-xs font-mono resize-none leading-relaxed"
            />
          </div>

          {/* Quick template selector */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-bold text-white flex items-center space-x-1.5 whitespace-nowrap">
                <Layers className="w-3.5 h-3.5 text-[#D4AF37]" />
                <span>Chọn mẫu tin nhắn có sẵn:</span>
              </label>
              {templateEditMode === 'none' && (() => {
                const active = templates.find(t => t.id === activeTemplateId);
                const changed = !!active && active.content !== messageTemplate;
                const btn = 'px-2 py-1 rounded-md border text-[11px] font-semibold transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed';
                return (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isProcessing || !messageTemplate.trim()}
                      onClick={() => { setTemplateNameDraft(''); setTemplateEditMode('new'); }}
                      title="Lưu nội dung đang soạn thành một mẫu mới"
                      className={`${btn} bg-emerald-500/10 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/20`}
                    >+ Thêm mẫu</button>
                    <button
                      type="button"
                      disabled={isProcessing || !active || !changed}
                      onClick={() => {
                        if (!active) return;
                        setTemplates(prev => prev.map(t => t.id === active.id ? { ...t, content: messageTemplate } : t));
                        addLog('success', 'Mẫu tin nhắn', `Đã cập nhật nội dung mẫu "${active.name}"`);
                      }}
                      title={active ? (changed ? `Ghi nội dung đang soạn đè vào mẫu "${active.name}"` : 'Nội dung chưa thay đổi so với mẫu') : 'Chọn một mẫu trước'}
                      className={`${btn} bg-amber-500/10 border-amber-500/40 text-amber-300 hover:bg-amber-500/20`}
                    >Lưu sửa nội dung</button>
                    <button
                      type="button"
                      disabled={isProcessing || !active}
                      onClick={() => { if (active) { setTemplateNameDraft(active.name); setTemplateEditMode('rename'); } }}
                      className={`${btn} bg-slate-800/80 border-white/10 text-slate-200 hover:bg-slate-700`}
                    >Đổi tên</button>
                    <button
                      type="button"
                      disabled={isProcessing || !active}
                      onClick={() => {
                        if (!active || !confirm(`Xóa mẫu "${active.name}"? Nội dung đang soạn trong ô bên dưới vẫn giữ nguyên.`)) return;
                        setTemplates(prev => prev.filter(t => t.id !== active.id));
                        setActiveTemplateId(null);
                        addLog('info', 'Mẫu tin nhắn', `Đã xóa mẫu "${active.name}"`);
                      }}
                      className={`${btn} bg-red-500/10 border-red-500/40 text-red-300 hover:bg-red-500/20`}
                    >Xóa</button>
                  </div>
                );
              })()}
            </div>
            {templateEditMode !== 'none' && (
              <div className="flex items-center gap-2">
                <input
                  autoFocus
                  type="text"
                  value={templateNameDraft}
                  maxLength={60}
                  onChange={e => setTemplateNameDraft(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Escape') setTemplateEditMode('none');
                    if (e.key === 'Enter') (e.currentTarget.parentElement?.querySelector('[data-save]') as HTMLButtonElement | null)?.click();
                  }}
                  placeholder={templateEditMode === 'new' ? 'Tên mẫu mới, VD: Chúc mừng sinh nhật' : 'Tên mới cho mẫu'}
                  className="flex-1 px-3 py-1.5 rounded-lg glass-input text-xs"
                />
                <button
                  type="button"
                  data-save
                  onClick={() => {
                    const name = templateNameDraft.trim();
                    if (!name) { alert('Hãy nhập tên mẫu.'); return; }
                    if (templates.some(t => t.name.toLowerCase() === name.toLowerCase() && !(templateEditMode === 'rename' && t.id === activeTemplateId))) {
                      alert(`Đã có mẫu tên "${name}". Hãy chọn tên khác.`);
                      return;
                    }
                    if (templateEditMode === 'new') {
                      const id = `tpl-${Date.now()}`;
                      setTemplates(prev => [...prev, { id, name, content: messageTemplate }]);
                      setActiveTemplateId(id);
                      addLog('success', 'Mẫu tin nhắn', `Đã thêm mẫu "${name}"`);
                    } else {
                      setTemplates(prev => prev.map(t => t.id === activeTemplateId ? { ...t, name } : t));
                    }
                    setTemplateEditMode('none');
                  }}
                  className="px-3 py-1.5 rounded-lg bg-[#D4AF37] text-slate-900 text-xs font-bold cursor-pointer"
                >{templateEditMode === 'new' ? 'Lưu mẫu mới' : 'Lưu tên'}</button>
                <button
                  type="button"
                  onClick={() => setTemplateEditMode('none')}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 border border-white/10 text-slate-300 text-xs cursor-pointer"
                >Hủy</button>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {templates.length === 0 && (
                <span className="text-[11px] text-slate-500">Chưa có mẫu nào. Soạn nội dung bên dưới rồi bấm "+ Thêm mẫu".</span>
              )}
              {templates.map(tmpl => (
                <button
                  key={tmpl.id}
                  type="button"
                  disabled={isProcessing}
                  onClick={() => {
                    const cur = templates.find(t => t.id === activeTemplateId);
                    const unsaved = cur ? cur.content !== messageTemplate : (messageTemplate.trim() && !templates.some(t => t.content === messageTemplate));
                    if (unsaved && tmpl.id !== activeTemplateId && !confirm('Nội dung đang soạn chưa lưu vào mẫu nào sẽ bị thay bằng mẫu này. Tiếp tục?')) return;
                    setActiveTemplateId(tmpl.id);
                    setMessageTemplate(tmpl.content);
                    setTemplateEditMode('none');
                  }}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-all cursor-pointer disabled:cursor-not-allowed ${
                    activeTemplateId === tmpl.id
                      ? 'bg-[#D4AF37]/20 border-[#D4AF37] text-[#F5E08F]'
                      : 'bg-slate-900/60 border-white/10 text-slate-300 hover:text-white hover:bg-slate-800'
                  }`}
                >
                  {tmpl.name}{activeTemplateId === tmpl.id && tmpl.content !== messageTemplate ? ' •' : ''}
                </button>
              ))}
            </div>
          </div>

          {/* Template Textarea */}
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-white">
              Nội dung tin nhắn
            </label>
            <textarea
              ref={messageTemplateRef}
              rows={4}
              value={messageTemplate}
              onChange={e => setMessageTemplate(e.target.value)}
              disabled={isProcessing}
              className="w-full p-3 rounded-xl glass-input text-xs leading-relaxed resize-none disabled:opacity-60"
            />
            <VariableChips
              label="Biến (bấm để chèn):"
              tokens={['{ten_khach_hang}', '{so_dien_thoai}', '{danh_xung}', '{ma_voucher}', '{thoi_gian}', '{Chào|Kính chào}']}
              textareaRef={messageTemplateRef}
              value={messageTemplate}
              onChange={setMessageTemplate}
            />
            {templateUsesVoucher && (
              <div className="flex items-center gap-2 pt-1">
                <label className="text-[11px] text-slate-300 whitespace-nowrap">Mã voucher thật cho {`{ma_voucher}`}:</label>
                <input
                  type="text"
                  value={voucherCode}
                  onChange={e => setVoucherCode(e.target.value)}
                  disabled={isProcessing}
                  placeholder="VD: SALE25"
                  className={`flex-1 px-3 py-1.5 rounded-lg glass-input text-xs font-mono ${voucherCode.trim() ? '' : 'border border-amber-500/60'}`}
                />
              </div>
            )}
            <div className="pt-1">
              <AttachmentPicker
                files={attachments}
                onChange={setAttachments}
                disabled={isProcessing && !isPaused}
                hint="Ảnh, video hoặc file bất kỳ. Gửi ngay sau tin chữ tới từng người; có thể chỉ gửi file mà không cần chữ."
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={skipFriends}
                onChange={e => { setSkipFriends(e.target.checked); try { localStorage.setItem('milkyway_zalo_v2_mc_skip_friends', e.target.checked ? '1' : '0'); } catch {} }}
                disabled={isProcessing}
                className="w-4 h-4 accent-[#D4AF37]"
              />
              <span>Bỏ qua khách <b>đã kết bạn</b> (không gửi tin nhắn cho người đã là bạn bè của tài khoản gửi)</span>
            </label>
            <SkipSentControl value={skipSentDays} onChange={setSkipSentDays} disabled={isProcessing} />
          </div>
        </div>

        {/* Right Col: Account Dispatch & Dispatch Guard */}
        <div className="glass-card rounded-2xl p-5 border border-white/10 space-y-4">
          <h3 className="text-xs font-bold text-white flex items-center space-x-2">
            <Sparkles className="w-4 h-4 text-[#D4AF37]" />
            <span>Tài khoản gửi & tốc độ</span>
          </h3>

          {/* Account checklist */}
          <div className="space-y-2">
            <label className="text-[11px] text-slate-400 block">
              Chọn tài khoản gửi (xoay vòng lần lượt):
            </label>
            <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1">
              {activeAccounts.map(acc => {
                const isChecked = selectedAccountIds.includes(acc.id);
                return (
                  <label
                    key={acc.id}
                    className={`flex items-center space-x-2.5 p-2 rounded-xl border text-xs cursor-pointer transition-all ${
                      isChecked
                        ? 'bg-[#D4AF37]/15 border-[#D4AF37]/40 text-white'
                        : 'bg-slate-900/60 border-white/5 text-slate-400 hover:text-white'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => handleToggleAccount(acc.id)}
                      className="rounded border-white/20 text-[#D4AF37] focus:ring-[#D4AF37]"
                    />
                    <img
                      src={acc.avatar}
                      alt=""
                      className="w-5 h-5 rounded-md object-cover"
                    />
                    <span className="truncate flex-1 font-medium">{acc.name}</span>
                    <span className="text-[10px] font-mono text-emerald-300">
                      {sentToday(acc)}/{maxPerDay}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Sliders */}
          <div className="space-y-3 pt-2 border-t border-white/5">
            <div>
              <div className="flex justify-between text-[11px] mb-1">
                <span className="text-slate-300">Giãn cách giữa mỗi số (tìm số + gửi):</span>
                <span className="font-bold text-[#D4AF37] font-mono">{delaySeconds} giây / số{delaySeconds >= 60 ? ` (≈ ${Math.floor(delaySeconds / 60)} phút${delaySeconds % 60 ? ` ${delaySeconds % 60}s` : ""})` : ""}</span>
              </div>
              <input
                type="range"
                min="15"
                max="300"
                step="5"
                value={delaySeconds}
                onChange={e => setDelaySeconds(Number(e.target.value))}
                className="w-full accent-[#D4AF37]"
              />
              <span className="text-[10px] text-slate-500">
                Áp dụng cho <b>mọi số</b>, kể cả số không tìm thấy. Khuyên dùng 30–60 giây.
                {parseReport.validContacts.length > 0 && <> Dự kiến {parseReport.validContacts.length} số mất khoảng <b className="text-slate-300">{formatDuration(parseReport.validContacts.length * delaySeconds)}</b>.</>}
                {' '}Zalo tạm khoá tìm số thì app tự dừng và chạy tiếp đúng giờ.
              </span>
            </div>

            <div>
              <div className="flex justify-between text-[11px] mb-1">
                <span className="text-slate-300">Giới hạn tin/ngày/tài khoản:</span>
                <span className="font-bold text-white font-mono">{maxPerDay} tin</span>
              </div>
              <input
                type="number"
                min="20"
                max="250"
                value={maxPerDay}
                onChange={e => setMaxPerDay(Number(e.target.value))}
                className="w-full px-3 py-1.5 rounded-lg glass-input text-xs font-mono"
              />
            </div>
          </div>

          {/* Opt-out Protection Badge */}
          <div className="p-3 rounded-xl bg-slate-900/80 border border-white/5 space-y-1 text-xs">
            <div className="flex items-center space-x-1.5 text-amber-300 font-semibold text-[11px]">
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>Tự bỏ qua khách trong blacklist</span>
            </div>
            <p className="text-slate-400 text-[10px] leading-relaxed">
              Khách nằm trong blacklist ở màn Quản lý khách hàng sẽ tự được bỏ qua, không gửi.
            </p>
          </div>
        </div>
      </div>

      {/* Live Preview & Action Bar */}
      <div className="glass-card rounded-2xl p-5 border border-white/10 space-y-4">
        {/* Preview box */}
        <div className="p-4 rounded-xl bg-slate-900/90 border border-[#D4AF37]/20 flex items-start space-x-3 text-xs">
          <Eye className="w-4 h-4 text-[#D4AF37] flex-shrink-0 mt-0.5" />
          <div className="space-y-1">
            <span className="text-[10px] uppercase font-bold text-[#D4AF37] tracking-wider block">
              Xem trước tin nhắn thực tế gửi tới {parseReport.validContacts[0]?.name || 'Khách hàng'}:
            </span>
            <p className="text-slate-200 leading-relaxed font-sans">{previewSample}</p>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <div className="flex items-center space-x-2">
            {!isProcessing ? (
              <button
                onClick={handleLaunchCampaign}
                className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-[#D4AF37] to-amber-600 text-slate-950 font-bold text-xs hover:brightness-110 transition-all shadow-[0_0_20px_rgba(212,175,55,0.3)] cursor-pointer flex items-center space-x-2"
              >
                <Send className="w-4 h-4" />
                <span>Khởi Chạy Chiến Dịch ({parseReport.validContacts.length} số)</span>
              </button>
            ) : (
              <>
                {isPaused ? (
                  <button
                    onClick={handleResumeCampaign}
                    className="px-4 py-2 rounded-xl bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-xs font-bold hover:bg-emerald-500/30 flex items-center space-x-1.5 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>Tiếp tục</span>
                  </button>
                ) : (
                  <button
                    onClick={handlePauseCampaign}
                    className="px-4 py-2 rounded-xl bg-amber-500/20 text-amber-300 border border-amber-500/40 text-xs font-bold hover:bg-amber-500/30 flex items-center space-x-1.5 cursor-pointer"
                  >
                    <Pause className="w-3.5 h-3.5" />
                    <span>Tạm dừng</span>
                  </button>
                )}
                <button
                  onClick={handleStopCampaign}
                  className="px-4 py-2 rounded-xl bg-rose-500/20 text-rose-300 border border-rose-500/40 text-xs font-bold hover:bg-rose-500/30 flex items-center space-x-1.5 cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>Dừng hẳn</span>
                </button>
              </>
            )}
          </div>

          {tasks.length > 0 && (
            <button
              onClick={exportReport}
              className="px-4 py-2 rounded-xl bg-slate-800 text-slate-200 hover:text-white border border-white/10 text-xs font-semibold flex items-center space-x-2 cursor-pointer"
            >
              <Download className="w-4 h-4 text-[#D4AF37]" />
              <span>Xuất Báo Cáo Chiến Dịch</span>
            </button>
          )}
        </div>
      </div>

      {/* Thanh tiến trình: % xong, đếm ngược giãn cách, trạng thái khoá tìm số, nút Dừng ngay */}
      {tasks.length > 0 && (
        <SendProgressPanel
          title="Tiến độ chiến dịch nhắn tin"
          total={tasks.length}
          processed={tasks.filter(t => t.status !== 'pending').length}
          success={tasks.filter(t => t.status === 'success').length}
          failed={tasks.filter(t => t.status === 'failed').length}
          skipped={tasks.filter(t => ['already_sent', 'opt_out', 'invalid'].includes(t.status)).length}
          isRunning={isProcessing}
          isPaused={isPaused}
          delaySeconds={delaySeconds}
          nextDueAt={nextDueAt}
          currentLabel={tasks[currentIndex] ? `${tasks[currentIndex].normalizedPhone.replace(/^uid:/, 'UID ')}${tasks[currentIndex].contactName ? ' · ' + tasks[currentIndex].contactName : ''}` : ''}
          limitedUntil={limitedUntil}
          limitedMessage={limitedMessage}
          onPause={handlePauseCampaign}
          onResume={handleResumeCampaign}
          onStop={handleStopCampaign}
        />
      )}

      {/* Real-time Task Monitor Table */}
      {tasks.length > 0 && (
        <div className="glass-card rounded-2xl p-5 border border-white/10 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-white flex items-center space-x-2">
                <span>Tiến độ gửi tin</span>
                {isProcessing && !isPaused && (
                  <RefreshCw className="w-4 h-4 text-[#D4AF37] animate-spin" />
                )}
              </h3>
              <p className="text-xs text-slate-400">
                Đã xử lý: {processedCount}/{tasks.length} • Thành công: {successCount} • Thất bại: {failedCount} • Bỏ qua (blacklist): {optOutCount}
              </p>
            </div>
          </div>

          {/* Table */}
          <div className="overflow-x-auto rounded-xl border border-white/5">
            <table className="w-full text-left text-xs text-slate-300">
              <thead className="bg-slate-900/80 text-[11px] uppercase tracking-wider text-slate-400 border-b border-white/10">
                <tr>
                  <th className="py-3 px-4">Số điện thoại</th>
                  <th className="py-3 px-4">Người nhận</th>
                  <th className="py-3 px-4">Tài khoản gửi</th>
                  <th className="py-3 px-4">Trạng thái</th>
                  <th className="py-3 px-4">Nội dung tin nhắn</th>
                  <th className="py-3 px-4">Thời gian</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 font-mono">
                {tasks.map(t => {
                  const acc = accounts.find(a => a.id === t.accountId);

                  let badge = (
                    <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 text-[10px] font-sans">
                      Chờ gửi
                    </span>
                  );

                  if (t.status === 'success') {
                    badge = (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px] font-sans font-semibold flex items-center space-x-1 w-max">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>Đã gửi</span>
                      </span>
                    );
                  } else if (t.status === 'failed') {
                    badge = (
                      <span className="px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-300 border border-rose-500/30 text-[10px] font-sans font-semibold flex items-center space-x-1 w-max">
                        <XCircle className="w-3 h-3" />
                        <span>Thất bại</span>
                      </span>
                    );
                  } else if (t.status === 'already_sent') {
                    badge = (
                      <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[10px] font-sans font-semibold w-max" title={t.error}>
                        Bỏ qua (trùng)
                      </span>
                    );
                  } else if (t.status === 'opt_out') {
                    badge = (
                      <span className="px-2 py-0.5 rounded-full bg-rose-900/40 text-rose-300 border border-rose-500/30 text-[10px] font-sans font-semibold flex items-center space-x-1 w-max">
                        <span>Blacklist</span>
                      </span>
                    );
                  }

                  return (
                    <tr key={t.id} className="hover:bg-white/5 transition-colors">
                      <td className="py-2.5 px-4 font-bold text-white">
                        {t.normalizedPhone}
                      </td>
                      <td className="py-2.5 px-4 font-sans text-slate-200">
                        {t.contactName || '-'}
                      </td>
                      <td className="py-2.5 px-4 font-sans text-slate-300">
                        {acc?.name || '-'}
                      </td>
                      <td className="py-2.5 px-4">
                        {badge}
                      </td>
                      <td className="py-2.5 px-4 font-sans text-slate-300 max-w-xs truncate" title={t.renderedMessage}>
                        {t.renderedMessage}
                      </td>
                      <td className="py-2.5 px-4 text-slate-400 text-[11px]" title={t.error}>
                        {t.processedAt || '-'}
                        {t.error && t.status !== 'success' && (
                          <div className="font-sans text-[10px] text-rose-300/80 max-w-[220px] truncate">{t.error}</div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

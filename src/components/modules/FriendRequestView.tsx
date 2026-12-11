import React, { useState, useRef, useEffect } from 'react';
import VariableChips from '../VariableChips';
import {
  MessageSquareText,
  UserPlus, 
  Upload, 
  FileText, 
  CheckCircle2, 
  AlertTriangle, 
  XCircle, 
  Play, 
  Pause, 
  Square, 
  Download, 
  Filter, 
  ShieldCheck, 
  Sparkles,
  Clock,
  RefreshCw,
  Eye,
  Paperclip,
  X
} from 'lucide-react';
import { useApp, contactUid } from '../../context/AppContext';
import { confirmBigSend, formatDuration } from '../../utils/sendGuard';
import SendProgressPanel from '../SendProgressPanel';
import { downloadTxtFile, buildReportTxt, STATUS_LABELS } from '../../utils/txtFormat';
import { parsePhoneListFromText, normalizeVietnamesePhone, parseUidTarget } from '../../utils/phoneValidator';
import SkipSentControl, { useSkipSentDays, formatSentBefore } from '../SkipSentControl';
import SavedListBar from '../SavedListBar';
import { useKeepAttachments, missingFilesAlert } from '../AttachmentPicker';
import { loadCurrentName, saveCurrentName, saveList, markListRun, nameFromFile, fmtListTime } from '../../utils/savedLists';
import { usePersisted } from '../../utils/usePersisted';
import { useProgressJob } from '../../utils/progressBus';
import { renderPersonalizedMessage } from '../../utils/templateParser';
import { FriendRequestTask, ProcessingStatus } from '../../types';

export const FriendRequestView: React.FC = () => {
  const { accounts, contacts, createCampaign, updateCampaign, startCampaign, pauseCampaign, stopCampaign, addLog, bumpAccountCounter, recordContactTouch, pendingRecipients, setPendingRecipients } = useApp();

  // Active online accounts
  const activeAccounts = accounts.filter(a => a.status === 'online' && a.isActive);

  // Input states (Mặc định để trống, không lưu số ảo)
  const [inputText, setInputText] = usePersisted<string>('fr_input_text', '');
  // Tên danh sách: bắt buộc, lưu kèm danh sách để lần sau mở lại không bị nhầm
  const [listName, setListNameState] = useState<string>(() => loadCurrentName('fr'));
  const setListName = (n: string) => { setListNameState(n); saveCurrentName('fr', n); };
  const listNameInputRef = useRef<HTMLInputElement>(null);

  // Tài khoản gửi: nhớ lựa chọn lần trước (chỉ tính các tài khoản đang online)
  const [savedAccountIds, setSelectedAccountIds] = usePersisted<string[]>('fr_account_ids',
    activeAccounts.length > 0 ? [activeAccounts[0].id] : []
  );
  const selectedAccountIds = savedAccountIds.filter(id => activeAccounts.some(a => a.id === id));

  const greetingRef = useRef<HTMLTextAreaElement>(null);
  const [greetingMessage, setGreetingMessage] = usePersisted<string>('fr_greeting',
    '{Chào|Xin chào} {danh_xung} {ten_khach_hang}! Mình kết nối trên Zalo để tiện trao đổi thông tin hợp tác nhé ạ.'
  );

  // Tin nhắn riêng gửi ngay sau lời mời (lời mời Zalo giới hạn ~150 ký tự, tin nhắn thì dài thoải mái)
  const privateRef = useRef<HTMLTextAreaElement>(null);
  const [privateMessage, setPrivateMessage] = useState<string>(() => {
    try { return localStorage.getItem('milkyway_zalo_v2_fr_private_msg') || ''; } catch { return ''; }
  });
  useEffect(() => {
    try { localStorage.setItem('milkyway_zalo_v2_fr_private_msg', privateMessage); } catch {}
  }, [privateMessage]);
  const privateAtLaunchRef = useRef('');

  // File đính kèm gửi kèm sau lời mời kết bạn
  const [attachments, setAttachments] = usePersisted<{ path: string; name: string; size: number }[]>('fr_attachments', []);
  // Sổ đã gửi: bỏ qua người đã được gửi lời mời trong N ngày (qua mọi tài khoản, qua nhiều ngày)
  const [skipSentDays, setSkipSentDays] = useSkipSentDays('fr_skip_sent_days');
  const skipSentAtLaunchRef = useRef(0);
  // "Bỏ qua khách đã kết bạn": mặc định bật, nhớ lựa chọn lần gần nhất
  const [skipFriends, setSkipFriends] = useState<boolean>(() => { try { return localStorage.getItem('milkyway_zalo_v2_fr_skip_friends') !== '0'; } catch { return true; } });
  const skipFriendsAtLaunchRef = useRef(true);
  useKeepAttachments(attachments, setAttachments, names => addLog('warning', 'File đính kèm không còn trên máy', `Đã bỏ ${names.length} file vì đã bị xoá/đổi chỗ: ${names.join(', ')}. Chọn lại nếu cần.`));
  const handlePickAttachments = async () => {
    const api = (window as any).electronAPI;
    if (!api?.pickAttachments) {
      alert('Tính năng đính kèm file chỉ dùng được trong ứng dụng máy tính.');
      return;
    }
    const picked: { path: string; name: string; size: number }[] = await api.pickAttachments();
    if (!picked?.length) return;
    setAttachments(prev => {
      const seen = new Set(prev.map(f => f.path));
      return [...prev, ...picked.filter(f => !seen.has(f.path))];
    });
  };
  const formatFileSize = (bytes: number) =>
    bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

  const [delaySeconds, setDelaySeconds] = usePersisted<number>('fr_delay', 20);
  const [maxPerDay, setMaxPerDay] = usePersisted<number>('fr_max_per_day', 35);

  // Analysis state
  const [parseReport, setParseReport] = useState(() => parsePhoneListFromText(inputText));

  // Execution states
  const [tasks, setTasks] = useState<FriendRequestTask[]>([]);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [previewSample, setPreviewSample] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const tasksRef = useRef<FriendRequestTask[]>([]);
  tasksRef.current = tasks;

  // Re-analyze when inputText changes
  useEffect(() => {
    const report = parsePhoneListFromText(inputText);
    setParseReport(report);
  }, [inputText]);

  // Update sample message preview
  useEffect(() => {
    const sample = renderPersonalizedMessage(
      greetingMessage,
      {
        name: parseReport.validContacts[0]?.name || 'Nguyễn Văn A',
        phone: parseReport.validContacts[0]?.normalized || '09xxxxxxxx',
        salutation: 'Anh/Chị',
      },
      0
    );
    setPreviewSample(sample);
  }, [greetingMessage, parseReport]);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = event => {
      const content = event.target?.result as string;
      if (content) {
        setInputText(content);
        const name = nameFromFile(file.name);
        setListName(name);
        saveList('fr', name, content, parsePhoneListFromText(content).validContacts.length);
        addLog('info', 'Tải file TXT', `Đã nhập danh sách từ tệp: ${file.name} (lưu với tên "${name}")`);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleToggleAccount = (id: string) => {
    setSelectedAccountIds(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    );
  };

  // Start processing tasks queue
  const handleStartQueue = () => {
    if (parseReport.validContacts.length === 0) {
      alert('Không có số điện thoại hợp lệ nào để gửi!');
      return;
    }
    if (!listName.trim()) {
      alert('Hãy đặt "Tên danh sách" trước khi chạy, để lần sau biết danh sách này đã gửi chưa.');
      listNameInputRef.current?.focus();
      return;
    }
    if (selectedAccountIds.length === 0) {
      alert('Vui lòng chọn ít nhất 1 tài khoản Zalo để thực hiện gửi.');
      return;
    }
    if (!confirmBigSend(parseReport.validContacts.length, delaySeconds, 'gửi lời mời kết bạn', selectedAccountIds.length)) return;

    // Prepare tasks
    const initialTasks: FriendRequestTask[] = parseReport.validContacts.map((c, idx) => {
      const assignedAccountId = selectedAccountIds[idx % selectedAccountIds.length];
      
      // Check if contact was previously already friends or pending in CRM
      const crmMatch = contacts.find(con => (c.uid ? contactUid(con) === c.uid : con.normalizedPhone === c.normalized));
      const isAlreadyFriend = crmMatch?.friendStatus === 'friend';
      const isPending = crmMatch?.friendStatus === 'pending';
      const isOptOut = crmMatch?.isOptOut;

      let initStatus: ProcessingStatus = 'pending';
      let initError: string | undefined = undefined;

      if (isOptOut) {
        initStatus = 'opt_out';
        initError = 'Nằm trong danh sách Blacklist từ chối nhận tin';
      } else if (isAlreadyFriend) {
        initStatus = 'already_sent';
        initError = 'Đã là bạn bè trên Zalo';
      } else if (isPending) {
        initStatus = 'already_sent';
        initError = 'Đã gửi lời mời trước đó';
      }

      return {
        id: 'task-' + idx + '-' + Date.now(),
        phone: c.normalized,
        normalizedPhone: c.normalized,
        contactName: c.name || `Khách hàng ${c.normalized.slice(-4)}`,
        status: initStatus,
        accountId: assignedAccountId,
        note: greetingMessage,
        error: initError,
      };
    });

    const campId = createCampaign(
      {
        name: `Kết bạn - DS: ${listName.trim()} - ${new Date().toLocaleDateString('vi-VN')} (${initialTasks.length} số)`,
        type: 'friend_request',
        accountIds: selectedAccountIds,
        totalCount: initialTasks.length,
        messageTemplate: greetingMessage,
        delaySeconds,
        maxPerDay,
      },
      initialTasks
    );
    saveList('fr', listName, inputText, parseReport.validContacts.length);
    markListRun('fr', listName);

    runIdRef.current += 1;
    inFlightRef.current = null;
    lastProcessedRef.current = null;
    nextDueAtRef.current = 0;
    sentInRunByAccRef.current = new Map();
    sentPhonesInRunRef.current = new Set();
    sentUidsInRunRef.current = new Set();
    for (const [id, t] of Array.from(limitedUntilByAccRef.current.entries())) if (t <= Date.now()) limitedUntilByAccRef.current.delete(id);
    blockedAccRef.current.clear();
    setLimitedUntil(0);
    setLimitedMessage('');
    greetingAtLaunchRef.current = greetingMessage;
    privateAtLaunchRef.current = privateMessage;
    attachmentsAtLaunchRef.current = attachments.map(f => f.path);
    skipSentAtLaunchRef.current = skipSentDays;
    skipFriendsAtLaunchRef.current = skipFriends;
    blockedUidsRef.current = contacts.filter(c => c.isOptOut).map(c => contactUid(c)).filter(Boolean);

    setActiveCampaignId(campId);
    setTasks(initialTasks);
    tasksRef.current = initialTasks;
    setCurrentIndex(0);
    processingRef.current = true;
    pausedRef.current = false;
    setIsProcessing(true);
    setIsPaused(false);
    startCampaign(campId);

    addLog('info', 'Khởi chạy kết bạn tự động', `Bắt đầu gửi ${initialTasks.length} lời mời với ${selectedAccountIds.length} tài khoản Zalo.`);
  };

  // ===== Vòng gửi lời mời =====
  // Mỗi số chỉ được gửi đúng 1 lần (khoá theo runId + index); kết quả luôn được ghi lại kể cả khi Tạm dừng giữa chừng;
  // Tạm dừng/Dừng chỉ chặn việc chuyển sang số kế tiếp, và giãn cách luôn được giữ đủ.
  const [activeCampaignId, setActiveCampaignId] = useState<string | null>(null);
  const runIdRef = useRef(0);
  const inFlightRef = useRef<string | null>(null);
  const lastProcessedRef = useRef<string | null>(null);
  const nextDueAtRef = useRef(0);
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
  const greetingAtLaunchRef = useRef(greetingMessage);
  const attachmentsAtLaunchRef = useRef<string[]>([]);
  const blockedUidsRef = useRef<string[]>([]);
  const sentInRunByAccRef = useRef<Map<string, number>>(new Map());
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

  const today = new Date().toLocaleDateString('sv-SE');
  const invitesToday = (acc: { todaySentInvites?: number; countersDate?: string }) =>
    acc.countersDate && acc.countersDate !== today ? 0 : (acc.todaySentInvites || 0);


  // Nhận danh sách khách do màn Quản lý khách hàng chuyển sang
  useEffect(() => {
    if (!pendingRecipients || pendingRecipients.target !== 'friend_requests') return;
    if (isProcessing) {
      alert('Đang có lượt kết bạn chạy. Hãy đợi xong hoặc bấm Dừng hẳn rồi chuyển danh sách khách sang lại.');
    } else {
      setInputText(pendingRecipients.text);
      setListName(`Khách chọn từ CRM ${fmtListTime(Date.now())} (${pendingRecipients.count})`);
      addLog('info', 'Nhận danh sách từ Khách hàng', `Đã điền ${pendingRecipients.count} khách đã chọn vào danh sách gửi.`);
    }
    setPendingRecipients(null);
  }, [pendingRecipients]);

  const scheduleNext = (runId: number, fromIndex: number, waitMs: number) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    nextDueAtRef.current = Date.now() + waitMs;
    setNextDueAt(Date.now() + waitMs);
    timerRef.current = setTimeout(() => {
      if (runIdRef.current !== runId || !processingRef.current || pausedRef.current) return;
      setCurrentIndex(prev => (prev === fromIndex ? prev + 1 : prev));
    }, waitMs);
  };

  const updateTask = (index: number, patch: Partial<FriendRequestTask>) => {
    setTasks(prev => {
      const next = prev.map((t, idx) => (idx === index ? { ...t, ...patch } : t));
      tasksRef.current = next;
      return next;
    });
  };

  // Ưu tiên tài khoản đã phân; hết hạn mức lời mời/ngày thì xoay sang tài khoản khác còn lượt
  const pickAccountWithQuota = (preferredId: string): string | null => {
    const limit = Number(maxPerDayRef.current) || 0;
    const usage = (id: string) => {
      const acc = accountsRef.current.find(a => a.id === id);
      return Math.max(acc ? invitesToday(acc) : 0, sentInRunByAccRef.current.get(id) || 0);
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
        updateCampaign(activeCampaignId, { status: 'completed', completedAt: new Date().toLocaleString('sv-SE').replace('T', ' ') });
      }
      addLog('success', 'Hoàn tất kết bạn', 'Đã xử lý xong toàn bộ danh sách kết bạn.');
      return;
    }

    const currentTask = currentTasks[currentIndex];
    const lockKey = `${runId}:${currentIndex}`;
    if (inFlightRef.current === lockKey) return;      // đang gửi dở -> chờ kết quả, không gửi lại
    if (lastProcessedRef.current === lockKey) return; // vừa gửi xong -> hẹn giờ giãn cách sẽ chuyển số

    if (!currentTask || currentTask.status !== 'pending') {
      setCurrentIndex(prev => (prev === currentIndex ? prev + 1 : prev));
      return;
    }

    const targetPhone = currentTask.normalizedPhone || currentTask.phone;
    if (sentPhonesInRunRef.current.has(targetPhone)) {
      updateTask(currentIndex, { status: 'already_sent', processedAt: new Date().toLocaleTimeString('vi-VN'), error: 'Số này đã được gửi lời mời trong lần chạy này' });
      setCurrentIndex(prev => (prev === currentIndex ? prev + 1 : prev));
      return;
    }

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
          addLog('info', 'Tiếp tục kết bạn', 'Đã tới giờ Zalo cho tìm số điện thoại lại, tự chạy tiếp.');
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
      addLog('warning', 'Dừng kết bạn: hết hạn mức', `Tất cả tài khoản đã chọn đã đạt giới hạn ${maxPerDayRef.current} lời mời/ngày. Còn ${currentTasks.length - currentIndex} số chưa gửi.`);
      alert(`Tất cả tài khoản đã chọn đã đạt giới hạn ${maxPerDayRef.current} lời mời/ngày. Dừng tại số thứ ${currentIndex + 1}.`);
      return;
    }

    inFlightRef.current = lockKey;
    if (sendAccountId !== currentTask.accountId) updateTask(currentIndex, { accountId: sendAccountId });

    const executeTask = async () => {
      const messageToSend = renderPersonalizedMessage(
        greetingAtLaunchRef.current,
        { name: currentTask.contactName, phone: targetPhone, salutation: 'Anh/Chị' },
        currentIndex
      );

      // Tin nhắn riêng: biến thể câu chữ chọn sẵn ở đây, tên thật & danh xưng do lõi thay theo hồ sơ Zalo
      const privateToSend = privateAtLaunchRef.current.trim()
        ? renderPersonalizedMessage(privateAtLaunchRef.current, { name: currentTask.contactName, phone: targetPhone, salutation: 'Anh/Chị' }, currentIndex)
        : '';

      const api = (window as any).electronAPI;
      let res: any = null;
      try {
        if (api?.sendFriendRequest) {
          res = await api.sendFriendRequest({
            accountId: sendAccountId,
            ...(targetPhone.startsWith('uid:') ? { uid: uidTarget?.uid || targetPhone.slice(4), uidOwner: uidTarget?.owner, name: currentTask.contactName } : { phone: targetPhone }),
            message: messageToSend,
            privateMessage: privateToSend,
            attachments: attachmentsAtLaunchRef.current,
            excludeUids: Array.from(sentUidsInRunRef.current),
            blockedUids: blockedUidsRef.current,
            skipSentDays: skipSentAtLaunchRef.current,
            skipFriends: skipFriendsAtLaunchRef.current,
          });
        } else {
          res = await fetch('/api/friends/send-request', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ accountId: sendAccountId, phone: targetPhone, message: messageToSend }),
          }).then(r => r.json()).catch(e => ({ success: false, status: 'failed', error: e.message }));
        }
      } catch (err: any) {
        res = { success: false, status: 'failed', error: err?.message || 'Lỗi gửi yêu cầu' };
      }

      if (runIdRef.current !== runId) return; // kết quả của lần chạy đã bị Dừng hẳn
      inFlightRef.current = null;
      lastProcessedRef.current = lockKey;

      if (res?.status === 'account_blocked') {
        // Zalo cấm / hạn chế TÀI KHOẢN GỬI: không dùng tài khoản này nữa trong lần chạy; người này gửi lại bằng tài khoản khác
        blockedAccRef.current.add(sendAccountId);
        lastProcessedRef.current = null;
        const accName = accountsRef.current.find(a => a.id === sendAccountId)?.name || sendAccountId;
        const others = (selectedAccountIdsRef.current.length ? selectedAccountIdsRef.current : [sendAccountId]).filter(id => !blockedAccRef.current.has(id));
        updateTask(currentIndex, { error: `Tài khoản ${accName} bị Zalo hạn chế${others.length ? ', chuyển tài khoản khác' : ''}` });
        addLog('error', 'Tài khoản bị Zalo hạn chế', `${accName}: ${res.error || ''}. ${others.length ? `Đã ngừng dùng tài khoản này, kết bạn tiếp bằng ${others.length} tài khoản còn lại.` : 'Không còn tài khoản nào gửi được -> ĐÃ TẠM DỪNG chiến dịch.'}`, sendAccountId);
        if (others.length) { setRetryTick(x => x + 1); return; }
        pausedRef.current = true;
        setIsPaused(true);
        setTimeout(() => alert(`Zalo đang hạn chế tài khoản ${accName}:\n${res.error || ''}\n\nChiến dịch đã TẠM DỪNG. Nên nghỉ tài khoản này 1–2 ngày (hoặc chọn tài khoản khác) rồi bấm Tiếp tục.`), 0);
        return;
      }

      if (res?.status === 'rate_limited') {
        const until = Math.max(Number(res.retryAt) || 0, Date.now() + 60000) + 60000; // chờ thêm 1 phút cho chắc
        limitedUntilByAccRef.current.set(sendAccountId, until);
        setLimitedMessage(String(res.error || ''));
        lastProcessedRef.current = null; // số này chưa xử lý -> sẽ thử lại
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
        addLog('error', 'Thiếu file đính kèm — đã tạm dừng kết bạn', `${res.error || ''} Chọn lại file rồi bấm Tiếp tục.`);
        setTimeout(() => alert(missingFilesAlert(String(res.error || ''))), 0);
        return;
      }

      let outcomeStatus: ProcessingStatus = res?.status || (res?.success ? 'success' : 'failed');
      let errorMsg: string | undefined = res?.skippedSent ? formatSentBefore(res, accountsRef.current) : res?.error;
      const realUserName: string = res?.userName || currentTask.contactName || '';

      // 2 số khác nhau nhưng cùng 1 tài khoản Zalo: lần 2 coi như đã gửi
      if (outcomeStatus === 'success' && res?.userId && sentUidsInRunRef.current.has(String(res.userId))) {
        errorMsg = `Lưu ý: [${realUserName}] đã nhận lời mời từ số khác trong lần chạy này`;
      }

      if (outcomeStatus === 'success') {
        sentPhonesInRunRef.current.add(targetPhone);
        if (res?.userId) sentUidsInRunRef.current.add(String(res.userId));
        const acc = accountsRef.current.find(a => a.id === sendAccountId);
        sentInRunByAccRef.current.set(sendAccountId, Math.max(sentInRunByAccRef.current.get(sendAccountId) || 0, acc ? invitesToday(acc) : 0) + 1);
        bumpAccountCounter(sendAccountId, 'todaySentInvites');
        recordContactTouch({ phone: targetPhone, uid: res?.userId, friendStatus: 'pending', accountId: sendAccountId });
        // Lời mời đã gửi; tin nhắn riêng / file có thể bị chặn nếu người nhận không nhận tin từ người lạ
        const extras: string[] = [];
        if (privateToSend) extras.push(res?.privateSent ? 'kèm tin nhắn riêng' : `tin nhắn riêng KHÔNG gửi được (${res?.privateError || 'chặn tin người lạ'})`);
        if (attachmentsAtLaunchRef.current.length) extras.push(`kèm ${res?.attachmentsSent || 0}/${attachmentsAtLaunchRef.current.length} file`);
        if (privateToSend && !res?.privateSent) errorMsg = errorMsg || 'Đã gửi lời mời, nhưng tin nhắn riêng bị chặn (người nhận chặn tin từ người lạ)';
        addLog(privateToSend && !res?.privateSent ? 'warning' : 'success', 'Gửi lời mời kết bạn', `Đã gửi lời mời thật tới ${realUserName} (${targetPhone})${extras.length ? ', ' + extras.join(', ') : ''}: "${res?.finalMessage || messageToSend}"`, sendAccountId);
      } else if (outcomeStatus === 'already_sent') {
        if (/bạn bè/i.test(String(errorMsg || ''))) recordContactTouch({ phone: targetPhone, uid: res?.userId, friendStatus: 'friend', accountId: sendAccountId });
        addLog('info', 'Đã là bạn bè / Đã gửi', `${realUserName} (${targetPhone}): ${errorMsg || 'Đã kết nối trước đó'}`, sendAccountId);
      } else {
        addLog('warning', 'Không thể kết bạn', `Không thể gửi tới ${targetPhone}: ${errorMsg || 'Thất bại'}`, sendAccountId);
      }

      updateTask(currentIndex, {
        contactName: realUserName,
        accountId: sendAccountId,
        status: outcomeStatus,
        processedAt: new Date().toLocaleTimeString('vi-VN'),
        error: errorMsg,
        note: (res?.finalMessage || res?.message || messageToSend) + (res?.privateSent && res?.privateMessage ? `\n— Tin nhắn riêng: ${res.privateMessage}` : ''),
      });

      // Số cuối cùng: kết thúc ngay, không cần chờ giãn cách
      const isLast = currentIndex >= tasksRef.current.length - 1;
      // Bỏ qua theo Sổ đã gửi mà chưa cần tra Zalo -> chuyển người kế tiếp ngay
      const waitMs = isLast ? 0 : res?.fast ? 300 : Math.max(2000, Number(delayRef.current) * 1000 * (0.85 + Math.random() * 0.3));
      scheduleNext(runId, currentIndex, waitMs);
    };

    executeTask();
  }, [isProcessing, isPaused, currentIndex, activeCampaignId, retryTick]);

  // Số liệu chiến dịch luôn khớp bảng kết quả
  useEffect(() => {
    if (!activeCampaignId || tasks.length === 0) return;
    updateCampaign(activeCampaignId, {
      processedCount: tasks.filter(t => t.status !== 'pending').length,
      successCount: tasks.filter(t => t.status === 'success').length,
      failedCount: tasks.filter(t => t.status === 'failed').length,
    });
  }, [tasks, activeCampaignId]);

  const handlePause = () => {
    pausedRef.current = true;
    if (timerRef.current) clearTimeout(timerRef.current);
    if (limitTimerRef.current) clearTimeout(limitTimerRef.current);
    setIsPaused(true);
    if (activeCampaignId) pauseCampaign(activeCampaignId);
    addLog('warning', 'Tạm dừng gửi kết bạn', 'Tiến trình kết bạn đã tạm dừng.');
  };

  const handleResume = () => {
    pausedRef.current = false;
    blockedAccRef.current.clear(); // anh/chị bấm Tiếp tục: thử lại cả tài khoản từng bị hạn chế
    attachmentsAtLaunchRef.current = attachments.map(f => f.path); // tiếp tục với file đính kèm hiện tại (vd vừa chọn lại)
    const idx = currentIndex;
    const t = tasksRef.current[idx];
    if (t && t.status !== 'pending' && inFlightRef.current === null) {
      scheduleNext(runIdRef.current, idx, Math.max(300, nextDueAtRef.current - Date.now()));
    }
    setIsPaused(false);
    setRetryTick(x => x + 1); // nếu đang chờ Zalo mở khoá tìm số thì tính lại hẹn giờ
    if (activeCampaignId) startCampaign(activeCampaignId);
  };

  const handleStop = () => {
    processingRef.current = false;
    pausedRef.current = false;
    runIdRef.current += 1;
    inFlightRef.current = null;
    setIsProcessing(false);
    setIsPaused(false);
    if (timerRef.current) clearTimeout(timerRef.current);
    if (limitTimerRef.current) clearTimeout(limitTimerRef.current);
    setLimitedUntil(0);
    setNextDueAt(0);
    if (activeCampaignId) stopCampaign(activeCampaignId);
    addLog('warning', 'Hủy tiến trình kết bạn', 'Đã dừng tiến trình gửi kết bạn.');
  };

  const exportResultTxt = () => {
    if (tasks.length === 0) return;
    downloadTxtFile(
      `Ket_ban_Zalo_Ket_qua_${new Date().toISOString().split('T')[0]}.txt`,
      buildReportTxt(
        'KẾT QUẢ GỬI LỜI MỜI KẾT BẠN',
        ['SĐT', 'Tên', 'Tài khoản gửi', 'Trạng thái', 'Thời gian', 'Ghi chú'],
        tasks.map(t => [
          t.normalizedPhone,
          t.contactName || '',
          accounts.find(a => a.id === t.accountId)?.name || '',
          STATUS_LABELS[t.status] || t.status,
          t.processedAt || '',
          t.error || '',
        ])
      )
    );
  };

  // Metrics for current run
  const successCount = tasks.filter(t => t.status === 'success').length;
  const failedCount = tasks.filter(t => t.status === 'failed').length;
  const alreadySentCount = tasks.filter(t => t.status === 'already_sent').length;
  const needsConfirmCount = tasks.filter(t => t.status === 'needs_confirm').length;
  const optOutCount = tasks.filter(t => t.status === 'opt_out').length;
  const processedCount = tasks.filter(t => t.status !== 'pending').length;
  // Thanh tiến trình nổi (hiện ở mọi màn hình)
  const curTask = tasks[currentIndex];
  useProgressJob('friend_requests', isProcessing ? {
    label: `Kết bạn tự động${listName ? ` · ${listName}` : ''}`,
    done: processedCount,
    total: tasks.length,
    paused: isPaused,
    nextAt: nextDueAt > Date.now() ? nextDueAt : undefined,
    detail: limitedUntil > Date.now()
      ? `Zalo tạm khoá tìm số, chờ tới ${new Date(limitedUntil).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`
      : curTask ? `${curTask.contactName || curTask.phone}${curTask.accountId ? ' · từ ' + (accounts.find(a => a.id === curTask.accountId)?.name || '') : ''}` : undefined,
  } : null);

  const filteredTasks = tasks.filter(t => {
    if (statusFilter === 'all') return true;
    return t.status === statusFilter;
  });

  return (
    <div className="space-y-6">
      {/* Title & Guidelines */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center space-x-2">
            <UserPlus className="w-5 h-5 text-[#D4AF37]" />
            <span>Tự Động Gửi Lời Mời Kết Bạn Từ File TXT</span>
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Phân tích số điện thoại Việt Nam, lọc trùng, tuân thủ giới hạn kết bạn an toàn của Zalo và theo dõi trạng thái từng số.
          </p>
        </div>

        <div className="flex items-center space-x-2">
          <input
            type="file"
            accept=".txt"
            ref={fileInputRef}
            onChange={handleFileUpload}
            className="hidden"
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            className="px-3.5 py-2 rounded-xl bg-slate-900/80 border border-white/15 text-slate-200 hover:text-white hover:border-[#D4AF37]/50 text-xs font-semibold transition-all flex items-center space-x-2 cursor-pointer"
          >
            <Upload className="w-4 h-4 text-[#D4AF37]" />
            <span>Tải file TXT lên</span>
          </button>
        </div>
      </div>

      {/* Step 1 & 2: Input Box & Phone Analysis Card */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left: Phone Input Area */}
        <div className="lg:col-span-2 glass-card rounded-2xl p-5 border border-white/10 space-y-4">
          <div className="flex items-center justify-between">
            <label className="text-xs font-bold text-white flex items-center space-x-2">
              <FileText className="w-4 h-4 text-[#D4AF37]" />
              <span>Danh sách số điện thoại (Nhập trực tiếp hoặc tải TXT)</span>
            </label>
            <span className="text-[11px] text-slate-400 font-mono">
              {parseReport.totalLines} dòng dữ liệu
            </span>
          </div>

          <SavedListBar
            scope="fr"
            name={listName}
            onNameChange={setListName}
            text={inputText}
            count={parseReport.validContacts.length}
            onLoad={(t, n) => { setInputText(t); setListName(n); }}
            disabled={isProcessing}
            nameInputRef={listNameInputRef}
          />

          <textarea
            rows={7}
            value={inputText}
            onChange={e => setInputText(e.target.value)}
            placeholder="Nhập hoặc dán danh sách số điện thoại tại đây (mỗi số 1 dòng hoặc bấm nút 'Tải file TXT lên' ở góc trên)&#10;Định dạng hỗ trợ:&#10;0988776655&#10;0912345678, Nguyễn Văn A&#10;0908123456, Chị Hương"
            className="w-full p-3 rounded-xl glass-input text-xs font-mono leading-relaxed resize-none"
          />

          {/* Analysis Badges */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-300">
              <div className="text-[10px] text-emerald-400/80 font-medium uppercase">Hợp lệ & Sẵn sàng</div>
              <div className="text-xl font-black">{parseReport.validContacts.length}</div>
            </div>

            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-300">
              <div className="text-[10px] text-amber-400/80 font-medium uppercase">Số trùng lặp</div>
              <div className="text-xl font-black">{parseReport.duplicateCount}</div>
            </div>

            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-300">
              <div className="text-[10px] text-rose-400/80 font-medium uppercase">Số không hợp lệ</div>
              <div className="text-xl font-black">{parseReport.invalidCount}</div>
            </div>

            <div className="p-3 rounded-xl bg-blue-500/10 border border-blue-500/20 text-blue-300">
              <div className="text-[10px] text-blue-400/80 font-medium uppercase">Đã chuẩn hóa 10 số</div>
              <div className="text-xl font-black">100%</div>
            </div>
          </div>
        </div>

        {/* Right: Sender Account & Rate Limit Configuration */}
        <div className="glass-card rounded-2xl p-5 border border-white/10 space-y-4">
          <h3 className="text-xs font-bold text-white flex items-center space-x-2">
            <ShieldCheck className="w-4 h-4 text-[#D4AF37]" />
            <span>Chọn Tài Khoản & Cấu Hình Gửi</span>
          </h3>

          {/* Account checkboxes */}
          <div className="space-y-2">
            <label className="text-[11px] text-slate-400 block">
              Tài khoản Zalo thực thi (xoay vòng ngẫu nhiên):
            </label>
            <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
              {activeAccounts.length === 0 ? (
                <div className="text-xs text-rose-400 p-2 bg-rose-500/10 rounded-lg">
                  Không có tài khoản nào Online. Vui lòng kích hoạt trong mục Quản lý tài khoản.
                </div>
              ) : (
                activeAccounts.map(acc => {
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
                      <span className="text-[10px] font-mono text-amber-200">
                        {invitesToday(acc)}/{maxPerDay}
                      </span>
                    </label>
                  );
                })
              )}
            </div>
          </div>

          {/* Rate Limit / Delay Configuration */}
          <div className="space-y-3 pt-2 border-t border-white/5">
            <div>
              <div className="flex justify-between text-[11px] mb-1">
                <span className="text-slate-300">Giãn cách giữa mỗi số (tìm số + gửi):</span>
                <span className="font-bold text-[#D4AF37] font-mono">{delaySeconds} giây / số{delaySeconds >= 60 ? ` (≈ ${Math.floor(delaySeconds / 60)} phút${delaySeconds % 60 ? ` ${delaySeconds % 60}s` : ""})` : ""}</span>
              </div>
              <input
                type="range"
                min="10"
                max="300"
                step="5"
                value={delaySeconds}
                onChange={e => setDelaySeconds(Number(e.target.value))}
                className="w-full accent-[#D4AF37]"
              />
              <span className="text-[10px] text-slate-500 block leading-relaxed">
                Áp dụng cho <b>mọi số</b>, kể cả số không tìm thấy (mỗi lần tìm số đều bị Zalo đếm). Khuyên dùng 30–60 giây.
                {parseReport.validContacts.length > 0 && <> Dự kiến {parseReport.validContacts.length} số mất khoảng <b className="text-slate-300">{formatDuration(parseReport.validContacts.length * delaySeconds)}</b>.</>}
                {' '}Nếu Zalo tạm khoá tìm số, app tự dừng và chạy tiếp đúng giờ Zalo cho phép.
              </span>
            </div>

            <div>
              <div className="flex justify-between text-[11px] mb-1">
                <span className="text-slate-300">Giới hạn tối đa/ngày/acc:</span>
                <span className="font-bold text-white font-mono">{maxPerDay} lời mời</span>
              </div>
              <input
                type="number"
                min="10"
                max="50"
                value={maxPerDay}
                onChange={e => setMaxPerDay(Number(e.target.value))}
                className="w-full px-3 py-1.5 rounded-lg glass-input text-xs font-mono"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Step 3: Message Content & Personalized Preview */}
      <div className="glass-card rounded-2xl p-5 border border-white/10 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <label className="text-xs font-bold text-white flex items-center space-x-2">
            <Sparkles className="w-4 h-4 text-[#D4AF37]" />
            <span>Nội dung lời mời kết bạn</span>
          </label>
          <VariableChips
            tokens={['{ten_khach_hang}', '{danh_xung}', '{Xin chào|Chào bạn}']}
            textareaRef={greetingRef}
            value={greetingMessage}
            onChange={setGreetingMessage}
          />
        </div>

        <textarea
          ref={greetingRef}
          rows={3}
          value={greetingMessage}
          onChange={e => setGreetingMessage(e.target.value)}
          placeholder="{Chào|Xin chào} {danh_xung} {ten_khach_hang}! Mình kết nối Zalo nhé..."
          disabled={isProcessing}
          className="w-full p-3 rounded-xl glass-input text-xs leading-relaxed resize-none disabled:opacity-60"
        />
        <p className="text-[10px] text-slate-400 leading-relaxed -mt-2">
          Khi gửi, <code className="text-[#D4AF37]">{`{ten_khach_hang}`}</code> tự đổi thành <b>tên Zalo thật</b> của từng số và <code className="text-[#D4AF37]">{`{danh_xung}`}</code> thành <b>Anh/Chị</b> theo giới tính Zalo. Muốn dùng tên riêng thì ghi trong file TXT dạng <code className="text-slate-300">0962832596,Minh</code>.
        </p>

        {/* Tin nhắn riêng: gửi ngay sau lời mời, trước file đính kèm */}
        <div className="space-y-2 pt-1 border-t border-white/5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-3">
            <label className="text-xs font-bold text-white flex items-center space-x-2">
              <MessageSquareText className="w-4 h-4 text-[#D4AF37]" />
              <span>Tin nhắn riêng gửi kèm (không bắt buộc)</span>
            </label>
            <VariableChips
              tokens={['{ten_khach_hang}', '{danh_xung}', '{Xin chào|Chào}']}
              textareaRef={privateRef}
              value={privateMessage}
              onChange={setPrivateMessage}
            />
          </div>
          <textarea
            ref={privateRef}
            rows={4}
            value={privateMessage}
            onChange={e => setPrivateMessage(e.target.value)}
            placeholder="Ví dụ: {Chào|Xin chào} {danh_xung} {ten_khach_hang}, bên em đang có ưu đãi miễn phí 1 năm Cloud Server... (để trống nếu chỉ muốn gửi lời mời)"
            disabled={isProcessing}
            className="w-full p-3 rounded-xl glass-input text-xs leading-relaxed resize-y disabled:opacity-60"
          />
          <p className="text-[10px] text-slate-400 leading-relaxed -mt-1">
            Gửi thành <b>tin nhắn thường</b> ngay sau lời mời kết bạn, trước file đính kèm. Khác lời mời (Zalo giới hạn ngắn), tin nhắn riêng viết dài thoải mái, xuống dòng được.
            Người chặn tin nhắn từ người lạ sẽ chỉ nhận được lời mời.
          </p>
        </div>

        {/* File đính kèm: gửi ngay sau lời mời dưới dạng tin nhắn */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handlePickAttachments}
              disabled={isProcessing && !isPaused}
              className="px-3 py-1.5 rounded-xl bg-slate-800/80 hover:bg-slate-700 border border-white/10 hover:border-[#D4AF37]/50 text-xs font-semibold text-slate-200 flex items-center space-x-1.5 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Paperclip className="w-3.5 h-3.5 text-[#D4AF37]" />
              <span>Thêm file đính kèm</span>
            </button>
            <span className="text-[10px] text-slate-500">
              Ảnh, video hoặc file bất kỳ. Zalo không cho kèm file trong lời mời, nên file được gửi thành tin nhắn ngay sau lời mời và tin nhắn riêng (người chặn tin từ người lạ sẽ không nhận được).
            </span>
          </div>
          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {attachments.map(f => (
                <div key={f.path} className="flex items-center space-x-1.5 pl-2 pr-1 py-1 rounded-lg bg-slate-900/80 border border-white/10 text-[11px] text-slate-200 max-w-[260px]" title={f.path}>
                  <Paperclip className="w-3 h-3 text-slate-400 flex-shrink-0" />
                  <span className="truncate">{f.name}</span>
                  <span className="text-slate-500 flex-shrink-0">{formatFileSize(f.size)}</span>
                  <button
                    type="button"
                    onClick={() => setAttachments(prev => prev.filter(x => x.path !== f.path))}
                    disabled={isProcessing && !isPaused}
                    className="p-0.5 rounded hover:bg-white/10 text-slate-400 hover:text-red-300 cursor-pointer"
                    title="Bỏ file này"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
          <input
            type="checkbox"
            checked={skipFriends}
            onChange={e => { setSkipFriends(e.target.checked); try { localStorage.setItem('milkyway_zalo_v2_fr_skip_friends', e.target.checked ? '1' : '0'); } catch {} }}
            disabled={isProcessing}
            className="w-4 h-4 accent-[#D4AF37]"
          />
          <span>Bỏ qua khách <b>đã kết bạn</b> (không gửi lời mời, tin nhắn riêng và file cho người đã là bạn bè của tài khoản gửi)</span>
        </label>
        <SkipSentControl value={skipSentDays} onChange={setSkipSentDays} disabled={isProcessing} what="gửi lời mời kết bạn" />

        {/* Live Preview Box */}
        <div className="p-3 rounded-xl bg-slate-900/80 border border-[#D4AF37]/20 flex items-start space-x-3 text-xs">
          <Eye className="w-4 h-4 text-[#D4AF37] flex-shrink-0 mt-0.5" />
          <div>
            <span className="text-[10px] uppercase font-bold text-[#D4AF37] tracking-wider block mb-0.5">
              Xem trước nội dung gửi mẫu:
            </span>
            <p className="text-slate-200 italic font-medium">"{previewSample}"</p>
          </div>
        </div>

        {/* Execution Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-white/5">
          <div className="flex items-center space-x-2">
            {!isProcessing ? (
              <button
                onClick={handleStartQueue}
                className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#D4AF37] to-amber-600 text-slate-950 font-bold text-xs hover:brightness-110 transition-all shadow-[0_0_20px_rgba(212,175,55,0.3)] cursor-pointer flex items-center space-x-2"
              >
                <Play className="w-4 h-4 fill-current" />
                <span>Bắt Đầu Gửi Kết Bạn ({parseReport.validContacts.length} số)</span>
              </button>
            ) : (
              <>
                {isPaused ? (
                  <button
                    onClick={handleResume}
                    className="px-4 py-2 rounded-xl bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-xs font-bold hover:bg-emerald-500/30 flex items-center space-x-1.5 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>Tiếp tục</span>
                  </button>
                ) : (
                  <button
                    onClick={handlePause}
                    className="px-4 py-2 rounded-xl bg-amber-500/20 text-amber-300 border border-amber-500/40 text-xs font-bold hover:bg-amber-500/30 flex items-center space-x-1.5 cursor-pointer"
                  >
                    <Pause className="w-3.5 h-3.5" />
                    <span>Tạm dừng</span>
                  </button>
                )}
                <button
                  onClick={handleStop}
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
              onClick={exportResultTxt}
              className="px-4 py-2 rounded-xl bg-slate-800 text-slate-200 hover:text-white border border-white/10 text-xs font-semibold flex items-center space-x-2 cursor-pointer"
            >
              <Download className="w-4 h-4 text-[#D4AF37]" />
              <span>Xuất Báo Cáo TXT</span>
            </button>
          )}
        </div>
      </div>

      {/* Thanh tiến trình: % xong, đếm ngược giãn cách, trạng thái khoá tìm số, nút Dừng ngay */}
      {tasks.length > 0 && (
        <SendProgressPanel
          title="Tiến độ gửi lời mời kết bạn"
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
          onPause={handlePause}
          onResume={handleResume}
          onStop={handleStop}
        />
      )}

      {/* Step 4: Results Table & Live Monitor */}
      {tasks.length > 0 && (
        <div className="glass-card rounded-2xl p-5 border border-white/10 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-white flex items-center space-x-2">
                <span>Tiến Độ Thực Thi Lời Mời Kết Bạn</span>
                {isProcessing && !isPaused && (
                  <RefreshCw className="w-4 h-4 text-[#D4AF37] animate-spin" />
                )}
              </h3>
              <p className="text-xs text-slate-400">
                Đã xử lý: {processedCount}/{tasks.length} • Thành công: {successCount} • Thất bại: {failedCount} • Đã gửi trước: {alreadySentCount}
              </p>
            </div>

            {/* Filter by status */}
            <div className="flex items-center space-x-2">
              <Filter className="w-3.5 h-3.5 text-slate-400" />
              <select
                value={statusFilter}
                onChange={e => setStatusFilter(e.target.value)}
                className="px-3 py-1.5 rounded-lg glass-input text-xs"
              >
                <option value="all" className="bg-slate-900 text-white">Tất cả ({tasks.length})</option>
                <option value="success" className="bg-slate-900 text-emerald-400">Thành công ({successCount})</option>
                <option value="failed" className="bg-slate-900 text-rose-400">Thất bại ({failedCount})</option>
                <option value="already_sent" className="bg-slate-900 text-blue-400">Đã gửi trước đó ({alreadySentCount})</option>
                <option value="needs_confirm" className="bg-slate-900 text-amber-400">Cần xác nhận ({needsConfirmCount})</option>
                <option value="opt_out" className="bg-slate-900 text-rose-300">Trong blacklist ({optOutCount})</option>
              </select>
            </div>
          </div>

          {/* Results Table */}
          <div className="overflow-x-auto rounded-xl border border-white/5">
            <table className="w-full text-left text-xs text-slate-300">
              <thead className="bg-slate-900/80 text-[11px] uppercase tracking-wider text-slate-400 border-b border-white/10">
                <tr>
                  <th className="py-3 px-4">Số điện thoại</th>
                  <th className="py-3 px-4">Khách hàng</th>
                  <th className="py-3 px-4">Tài khoản gửi</th>
                  <th className="py-3 px-4">Trạng thái</th>
                  <th className="py-3 px-4">Thời gian</th>
                  <th className="py-3 px-4">Ghi chú / Thông báo lỗi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 font-mono">
                {filteredTasks.map((t, idx) => {
                  const acc = accounts.find(a => a.id === t.accountId);

                  let statusBadge = (
                    <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 text-[10px] font-sans">
                      Chờ xử lý
                    </span>
                  );

                  if (t.status === 'success') {
                    statusBadge = (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px] font-sans font-semibold flex items-center space-x-1 w-max">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>Thành công</span>
                      </span>
                    );
                  } else if (t.status === 'failed') {
                    statusBadge = (
                      <span className="px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-300 border border-rose-500/30 text-[10px] font-sans font-semibold flex items-center space-x-1 w-max">
                        <XCircle className="w-3 h-3" />
                        <span>Thất bại</span>
                      </span>
                    );
                  } else if (t.status === 'already_sent') {
                    statusBadge = (
                      <span className="px-2 py-0.5 rounded-full bg-blue-500/15 text-blue-300 border border-blue-500/30 text-[10px] font-sans font-semibold flex items-center space-x-1 w-max">
                        <Clock className="w-3 h-3" />
                        <span>Đã gửi trước đó</span>
                      </span>
                    );
                  } else if (t.status === 'needs_confirm') {
                    statusBadge = (
                      <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[10px] font-sans font-semibold flex items-center space-x-1 w-max">
                        <AlertTriangle className="w-3 h-3" />
                        <span>Cần xác nhận</span>
                      </span>
                    );
                  } else if (t.status === 'opt_out') {
                    statusBadge = (
                      <span className="px-2 py-0.5 rounded-full bg-rose-900/40 text-rose-400 border border-rose-500/30 text-[10px] font-sans font-semibold flex items-center space-x-1 w-max">
                        <XCircle className="w-3 h-3" />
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
                        {acc?.name || 'Tài khoản Zalo'}
                      </td>
                      <td className="py-2.5 px-4">
                        {statusBadge}
                      </td>
                      <td className="py-2.5 px-4 text-slate-400 text-[11px]">
                        {t.processedAt || '-'}
                      </td>
                      <td className="py-2.5 px-4 font-sans text-slate-400 text-[11px]">
                        {t.error || (t.status === 'success' ? 'Đã gửi lời mời hợp lệ' : '-')}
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

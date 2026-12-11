import React, { useState, useRef } from 'react';
import VariableChips from '../VariableChips';
import { 
  MessagesSquare, 
  Users, 
  ShieldCheck, 
  AlertTriangle, 
  Send, 
  Filter, 
  CheckCircle2, 
  XCircle, 
  Info,
  Clock,
  Sparkles,
  ExternalLink,
  Crown,
  Search,
  Download,
  UserPlus,
  MessageSquare,
  Zap,
  Eye,
  EyeOff,
  RefreshCw,
  Plus,
  Database,
  Copy,
  Check,
  X,
  Layers,
  Heart,
  Link as LinkIcon
} from 'lucide-react';
import { confirmBigSend, formatDuration } from '../../utils/sendGuard';
import AttachmentPicker, { PickedFile, useKeepAttachments, missingFilesAlert } from '../AttachmentPicker';
import SendProgressPanel from '../SendProgressPanel';
import { useApp } from '../../context/AppContext';
import { downloadTxtFile, buildReportTxt, hiddenSourceLabel } from '../../utils/txtFormat';
import { renderPersonalizedMessage } from '../../utils/templateParser';
import { GroupMember, ZaloGroup } from '../../types';
import { mapScanMembers, mergeMembers, appendScanHistory, addedInDays } from '../../utils/groupScan';
import { uidLine } from '../../utils/phoneValidator';
import { useProgressJob } from '../../utils/progressBus';
import SkipSentControl, { useSkipSentDays, formatSentBefore, formatLedgerDate } from '../SkipSentControl';

import { usePersisted } from '../../utils/usePersisted';

export const GroupMessagingView: React.FC = () => {
  const { 
    groups, 
    accounts, 
    addLog, 
    createCampaign,
    updateCampaign,
    startCampaign,
    bumpAccountCounter,
    saveGroupMembersToCrm,
    addGroup,
    updateGroup,
    recordContactTouch,
    isContactOptedOut
  } = useApp();
  const accountsRef = useRef(accounts);
  accountsRef.current = accounts;
  const [groupDelaySeconds, setGroupDelaySeconds] = usePersisted<number>('grp_delay', 30);
  const [groupMaxPerDay, setGroupMaxPerDay] = usePersisted<number>('grp_max_per_day', 30);

  const [savedGroupId, setSelectedGroupId] = usePersisted<string>('grp_selected_group', groups[0]?.id || '');
  const selectedGroupId = groups.some(g => g.id === savedGroupId) ? savedGroupId : (groups[0]?.id || '');
  // Lọc danh sách nhóm theo tài khoản / tên / trạng thái (tài khoản đã chọn được nhớ cho lần sau)
  const GROUP_ACC_FILTER_KEY = 'milkyway_zalo_v2_group_acc_filter';
  const [groupAccFilter, setGroupAccFilterState] = useState<string>(() => {
    try { return localStorage.getItem(GROUP_ACC_FILTER_KEY) || 'all'; } catch { return 'all'; }
  });
  const setGroupAccFilter = (v: string) => {
    setGroupAccFilterState(v);
    try { localStorage.setItem(GROUP_ACC_FILTER_KEY, v); } catch {}
  };
  const [groupNameQuery, setGroupNameQuery] = useState<string>('');
  const [groupStatusFilter, setGroupStatusFilter] = usePersisted<'all' | 'unscanned' | 'scanned' | 'hidden' | 'watched'>('grp_status_filter', 'all');
  const groupAccIds = Array.from(new Set(groups.map(g => g.accountId).filter(Boolean)));
  const accFilterValid = groupAccFilter === 'all' || groupAccIds.includes(groupAccFilter);
  const effectiveAccFilter = accFilterValid ? groupAccFilter : 'all';
  const foldVn = (s: string) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd');
  const groupsOfAcc = groups.filter(g => effectiveAccFilter === 'all' || g.accountId === effectiveAccFilter);
  const filteredGroups = groupsOfAcc.filter(g => {
    if (groupStatusFilter === 'unscanned' && g.scannedAt) return false;
    if (groupStatusFilter === 'scanned' && !g.scannedAt) return false;
    if (groupStatusFilter === 'hidden' && !g.isCommunityHidden) return false;
    if (groupStatusFilter === 'watched' && !g.watched) return false;
    const q = foldVn(groupNameQuery.trim());
    return !q || foldVn(g.name).includes(q);
  });
  const [campaignMode, setCampaignMode] = usePersisted<'friend_request' | 'message' | 'combo'>('grp_mode', 'combo');

  // Scanner state
  const [isScanning, setIsScanning] = useState<boolean>(false);
  const [scanStep, setScanStep] = useState<string>('');
  const [scanProgress, setScanProgress] = useState<number>(0);

  // Filters
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [filterOnlyNotFriends, setFilterOnlyNotFriends] = usePersisted<boolean>('grp_f_not_friends', false);
  const [filterExcludeAdmins, setFilterExcludeAdmins] = usePersisted<boolean>('grp_f_no_admins', false);
  const [filterExcludeOptOut, setFilterExcludeOptOut] = usePersisted<boolean>('grp_f_no_optout', true);
  const [filterOnlyHiddenDiscovered, setFilterOnlyHiddenDiscovered] = usePersisted<boolean>('grp_f_hidden_only', false);

  // Message & Friend Request Templates
  const friendRequestRef = useRef<HTMLTextAreaElement>(null);
  const messageContentRef = useRef<HTMLTextAreaElement>(null);
  // Nội dung lời mời / tin nhắn / file đính kèm được LƯU LẠI, mở lại app không phải viết lại
  const [friendRequestTemplate, setFriendRequestTemplate] = usePersisted<string>('grp_fr_template',
    '{Chào|Xin chào} bạn {ten_khach_hang}, mình cùng tham gia nhóm {nhom_zalo}. Mình kết nối để tiện giao lưu học hỏi kinh nghiệm nhé!'
  );

  const [messageContent, setMessageContent] = usePersisted<string>('grp_msg_content',
    '{Chào|Xin chào} {danh_xung} {ten_khach_hang}! Thấy bạn hoạt động tích cực trong nhóm {nhom_zalo}, mình xin phép gửi lời chào và chia sẻ thông tin hữu ích về thị trường tuần này nhé ạ.'
  );

  // Campaign execution states
  const [rawSelectedIds, setSelectedMemberIds] = useState<string[]>([]);
  // Tài khoản gửi: mặc định là tài khoản đang ở trong nhóm; anh chọn thêm/bớt thì giữ theo lựa chọn của anh
  const [selectedSenderAccountIds, setSelectedSenderAccountIds] = usePersisted<string[]>('grp_sender_ids', []);
  const [senderTouched, setSenderTouched] = usePersisted<boolean>('grp_sender_touched', false);
  // File đính kèm (ảnh/video/tài liệu) gửi kèm tin nhắn
  const [attachments, setAttachments] = usePersisted<PickedFile[]>('grp_attachments', []);
  useKeepAttachments(attachments, setAttachments, names => addLog('warning', 'File đính kèm không còn trên máy', `Đã bỏ ${names.length} file vì đã bị xoá/đổi chỗ: ${names.join(', ')}. Chọn lại nếu cần.`));
  const [skipFriends, setSkipFriends] = usePersisted<boolean>('grp_skip_friends', false);
  // Sổ đã gửi (lõi app): ai đã được nhắn tin / gửi kết bạn, qua mọi tài khoản, qua nhiều ngày
  const [skipSentDays, setSkipSentDays] = useSkipSentDays('grp_skip_sent_days');
  const [ledger, setLedger] = useState<Record<string, { m: { at: number; accountId: string } | null; f: { at: number; accountId: string } | null }>>({});
  const [ledgerTick, setLedgerTick] = useState(0);
  const [filterNotSent, setFilterNotSent] = usePersisted<boolean>('grp_filter_not_sent', false);
  const [nextDueAt, setNextDueAt] = useState(0);
  const [execTotal, setExecTotal] = useState(0);
  const [execCurrentLabel, setExecCurrentLabel] = useState('');
  const [isExecuting, setIsExecuting] = useState<boolean>(false);
  const [executionProgress, setExecutionProgress] = useState<number>(0);
  const [dispatchResults, setDispatchResults] = useState<{ 
    id: string; 
    name: string; 
    action: string; 
    status: 'success' | 'needs_manual' | 'already_friend' | 'failed'; 
    note: string;
    time: string;
  }[]>([]);

  // Add Group & Link Scanner state
  const [isAddGroupModalOpen, setIsAddGroupModalOpen] = useState<boolean>(false);
  const [directGroupLink, setDirectGroupLink] = useState<string>('');
  const [isScanningLink, setIsScanningLink] = useState<boolean>(false);
  const [isSyncingGroups, setIsSyncingGroups] = useState<boolean>(false);
  const [newGroupName, setNewGroupName] = useState<string>('');
  const [newGroupLink, setNewGroupLink] = useState<string>('');
  const [newGroupIsCommunityHidden, setNewGroupIsCommunityHidden] = useState<boolean>(true);
  const [newGroupMemberCount, setNewGroupMemberCount] = useState<number>(500);
  const [newGroupAccountId, setNewGroupAccountId] = useState<string>(accounts[0]?.id || '');

  const handleSyncRealGroups = async () => {
    setIsSyncingGroups(true);
    const api = (window as any).electronAPI;
    // Đồng bộ nhóm của TẤT CẢ tài khoản đang online, mỗi nhóm gắn đúng tài khoản đang ở trong nhóm
    const onlineAccs = accounts.filter(a => a.status === 'online' && a.isActive);
    const syncAccs = onlineAccs.length ? onlineAccs : accounts.slice(0, 1);
    try {
      if (api?.getRealGroups) {
        let total = 0;
        let firstId = '';
        const perAcc: string[] = [];
        for (const currentAcc of syncAccs) {
        const res = await api.getRealGroups(currentAcc?.id);
        if (res?.success && Array.isArray(res.groups) && res.groups.length > 0) {
          const formattedGroups = res.groups.map((rg: any) => ({
            id: rg.id,
            name: rg.name,
            avatar: rg.avatar || 'https://res-zalo.zadn.vn/zds/v1.0.158/zds_cic_my_documents_container_56.png',
            memberCount: rg.memberCount || 0,
            myRole: rg.role === 'Trưởng nhóm' ? 'admin' : (rg.role === 'Phó nhóm' ? 'deputy' : 'member'),
            accountId: currentAcc?.id || 'primary',
            isCommunityHidden: rg.isCommunityHidden || false,
            members: (rg.memberIds || []).map((uid: string, idx: number) => ({
              id: `mem-${uid}`,
              name: `Thành viên ${uid.slice(-4)}`,
              zaloId: uid,
              avatar: 'https://res-zalo.zadn.vn/zds/v1.0.158/zds_cic_my_documents_container_56.png',
              role: idx === 0 ? 'admin' : 'member',
              isFriend: false,
              isOptOut: false
            }))
          }));

          for (const fg of formattedGroups) {
            addGroup(fg, true);
          }
          total += formattedGroups.length;
          if (!firstId) firstId = formattedGroups[0].id;
          perAcc.push(`${currentAcc?.name}: ${formattedGroups.length}`);
        } else {
          perAcc.push(`${currentAcc?.name}: ${res?.success ? 0 : 'lỗi ' + (res?.error || '')}`);
        }
        }
        if (firstId) setSelectedGroupId(firstId);
        addLog(total ? 'success' : 'warning', 'Đồng bộ nhóm thật', `Đã đồng bộ ${total} nhóm (${perAcc.join(', ')}).`);
        if (!total) alert('Không tìm thấy nhóm nào trên các tài khoản Zalo đang online.');
      }
    } catch (err: any) {
      alert('Lỗi khi đồng bộ nhóm: ' + (err?.message || err));
    } finally {
      setIsSyncingGroups(false);
    }
  };

  const handleScanDirectGroupLink = async () => {
    if (!directGroupLink.trim()) {
      alert('Vui lòng nhập đường link nhóm Zalo (ví dụ: https://zalo.me/g/xxxxxx)');
      return;
    }
    setIsScanningLink(true);
    const api = (window as any).electronAPI;
    const currentAcc = accounts.find(a => a.status === 'online') || accounts[0];
    try {
      if (api?.scanGroupLink) {
        const res = await api.scanGroupLink({ accountId: currentAcc?.id, link: directGroupLink.trim() });
        if (res?.success && res.group) {
          const rg = res.group;
          const newGrp = {
            id: rg.id || 'grp-' + Date.now(),
            name: rg.name || 'Nhóm Zalo từ Link',
            avatar: rg.avatar || 'https://res-zalo.zadn.vn/zds/v1.0.158/zds_cic_my_documents_container_56.png',
            memberCount: rg.memberCount || (rg.members || []).length || 0,
            myRole: 'member' as const,
            accountId: currentAcc?.id || 'primary',
            isCommunityHidden: !!rg.isCommunityHidden,
            scannedAt: 'Vừa xong',
            lastScanCount: (rg.members || []).length,
            members: (rg.members || []).map((m: any, idx: number) => ({
              id: m.id || `mem-${idx}`,
              name: m.name || `Thành viên ${idx + 1}`,
              zaloId: m.id || `zalo-${idx}`,
              avatar: m.avatar || 'https://res-zalo.zadn.vn/zds/v1.0.158/zds_cic_my_documents_container_56.png',
              role: m.role === 'Trưởng nhóm' ? ('admin' as const) : ('member' as const),
              phone: m.phone || '',
              phoneMasked: m.phone ? m.phone.replace(/(\d{4})\d{3}(\d{3})/, '$1***$2') : undefined,
              isFriend: m.status === 'Đã kết bạn',
              isOptOut: false
            }))
          };
          addGroup(newGrp);
          setSelectedGroupId(newGrp.id);
          setDirectGroupLink('');
          addLog('success', 'Quét link nhóm thành công', `Đã phân tích nhóm: ${newGrp.name} (lấy được ${newGrp.members.length}/${newGrp.memberCount} thành viên)`, currentAcc?.name);
          if (rg.note) alert(rg.note);
        } else {
          alert('Không thể trích xuất thông tin từ link nhóm này: ' + (res?.error || 'Link không hợp lệ'));
        }
      }
    } catch (err: any) {
      alert('Lỗi quét link: ' + (err?.message || err));
    } finally {
      setIsScanningLink(false);
    }
  };

  const currentGroup = groups.find(g => g.id === selectedGroupId) || groups[0];
  const assignedAccount = accounts.find(a => a.id === currentGroup?.accountId);
  React.useEffect(() => {
    if (senderTouched || isExecuting) return;
    const def = assignedAccount?.id || accounts.find(a => a.status === 'online')?.id || accounts[0]?.id;
    setSelectedSenderAccountIds(def ? [def] : []);
  }, [currentGroup?.id, assignedAccount?.id, senderTouched]);
  const toggleSender = (id: string) => {
    setSenderTouched(true);
    setSelectedSenderAccountIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  };
  // UID của chính các tài khoản trong app: không tự gửi cho mình
  const ownUids = new Set(accounts.map(a => String(a.zaloId || a.id.replace(/^zacc-/, ''))));
  // Tài khoản sở hữu UID của từng thành viên = tài khoản đã quét ra (mỗi tài khoản Zalo thấy 1 mã UID khác nhau)
  const ownerOf = (m: GroupMember) => m.scannedByAccountId || currentGroup?.accountId || '';

  // Tra Sổ đã gửi cho thành viên nhóm đang xem (mở nhóm / sau mỗi lượt gửi)
  const memberSig = `${currentGroup?.id}|${(currentGroup?.members || []).length}`;
  React.useEffect(() => {
    const api = (window as any).electronAPI;
    const members = currentGroup?.members || [];
    if (!api?.lookupSentLedger || !members.length) { setLedger({}); return; }
    let alive = true;
    api.lookupSentLedger(members.map(m => ({ accountId: ownerOf(m), uid: m.zaloId, phone: m.phone || '' })))
      .then((rows: any[]) => {
        if (!alive || !Array.isArray(rows)) return;
        const map: typeof ledger = {};
        members.forEach((m, i) => { const r = rows[i]; if (r && (r.m || r.f)) map[m.id] = r; });
        setLedger(map);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [memberSig, ledgerTick]);
  // Theo chế độ đang chọn: nhắn tin -> xét tin nhắn; kết bạn -> xét lời mời; combo -> cả hai
  const sentWindowDays = skipSentDays !== 0 ? skipSentDays : -1;
  const sentRecordOf = (m: GroupMember) => {
    const r = ledger[m.id];
    if (!r) return null;
    const minAt = sentWindowDays < 0 ? 0 : Date.now() - sentWindowDays * 86400000;
    const pick = [campaignMode !== 'friend_request' ? r.m : null, campaignMode !== 'message' ? r.f : null]
      .filter((x): x is { at: number; accountId: string } => !!x && x.at >= minAt);
    return pick.sort((a, b) => b.at - a.at)[0] || null;
  };

  // Filter members based on criteria
  const eligibleMembers = (currentGroup?.members || []).filter(member => {
    // Blacklist lấy từ Quản lý khách hàng (tra theo UID Zalo / số điện thoại)
    if (filterExcludeOptOut && (member.isOptOut || isContactOptedOut({ uid: member.zaloId, phone: member.phone }))) return false;
    if (filterExcludeAdmins && (member.role === 'admin' || member.role === 'deputy')) return false;
    if (filterOnlyNotFriends && member.isFriend) return false;
    if (filterOnlyHiddenDiscovered && !member.isDiscoveredFromHidden) return false;
    if (filterNotSent && sentRecordOf(member)) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const matchName = member.name.toLowerCase().includes(q);
      const matchPhone = (member.phoneMasked || member.phone || '').includes(q);
      const matchZaloId = member.zaloId.toLowerCase().includes(q);
      if (!matchName && !matchPhone && !matchZaloId) return false;
    }
    return true;
  });
  // Chỉ tính/gửi những người đang hiện sau bộ lọc (trước đây tick "Bỏ qua trưởng/phó nhóm" nhưng vẫn gửi cho họ)
  const eligibleIdSet = new Set(eligibleMembers.map(m => m.id));
  const selectedMemberIds = rawSelectedIds.filter(id => eligibleIdSet.has(id));

  const toggleSelectMember = (id: string) => {
    setSelectedMemberIds(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    );
  };

  // Thanh tiến trình nổi (hiện ở mọi màn hình)
  useProgressJob('group_send', isExecuting ? {
    label: `Gửi thành viên nhóm · ${currentGroup?.name || ''}`,
    done: dispatchResults.length,
    total: execTotal,
    nextAt: nextDueAt > Date.now() ? nextDueAt : undefined,
    detail: execCurrentLabel || undefined,
  } : null);
  useProgressJob('group_scan', isScanning ? {
    label: `Quét thành viên · ${currentGroup?.name || ''}`,
    percent: scanProgress || undefined,
    detail: scanStep || undefined,
  } : null);
  useProgressJob('group_sync', isSyncingGroups ? { label: 'Đồng bộ danh sách nhóm' } : null);
  useProgressJob('group_link', isScanningLink ? { label: 'Quét nhóm qua link' } : null);

  // "Chọn N người chưa gửi": N = giới hạn/ngày × số tài khoản gửi; bỏ qua người đã gửi, tài khoản của chính anh, blacklist
  const dailyBatchSize = Math.max(1, groupMaxPerDay * Math.max(1, selectedSenderAccountIds.length));
  const selectNextUnsent = () => {
    const pick = eligibleMembers
      .filter(m => !sentRecordOf(m) && !m.isOptOut && !ownUids.has(String(m.zaloId || m.id.replace('mem-', ''))))
      .slice(0, dailyBatchSize)
      .map(m => m.id);
    if (!pick.length) { alert('Không còn thành viên nào chưa được gửi trong danh sách đang hiện.'); return; }
    setSelectedMemberIds(pick);
  };

  const selectAllEligible = () => {
    if (selectedMemberIds.length === eligibleMembers.length) {
      setSelectedMemberIds([]);
    } else {
      setSelectedMemberIds(eligibleMembers.map(m => m.id));
    }
  };

  // Group Scanner Execution (chỉ dữ liệu thật từ Zalo, không còn sinh thành viên giả khi lỗi)
  const handleStartScanning = async () => {
    if (!currentGroup) return;
    const api = (window as any).electronAPI;
    const currentAcc = accounts.find(a => a.id === currentGroup.accountId) || accounts[0];
    if (!api?.scanGroupMembers) {
      alert('Quét nhóm chỉ hoạt động trong ứng dụng máy tính đã đăng nhập Zalo.');
      return;
    }

    setIsScanning(true);
    setScanProgress(30);
    setScanStep(
      currentGroup.isCommunityHidden
        ? 'Nhóm ẨN thành viên: đang bù tin 3 ngày gần nhất, gom người nhắn tin / được nhắc tên / thả cảm xúc / bình chọn...'
        : 'Đang đọc danh sách thành viên và bù tin 3 ngày gần nhất...'
    );
    try {
      const res = await api.scanGroupMembers({ accountId: currentAcc?.id, groupId: currentGroup.id, groupName: currentGroup.name, deepScan: true });
      if (!res?.success) throw new Error(res?.error || 'Zalo không trả về dữ liệu nhóm');

      setScanProgress(85);
      const freshMembers = mapScanMembers(res);

      // Mã nhóm cũ đã được tìm lại theo tên -> lưu mã thật để lần sau quét thẳng
      const realId = res.groupId ? String(res.groupId) : currentGroup.id;
      const idChanged = realId !== String(currentGroup.id);
      const duplicateExists = idChanged && groups.some(g => g.id === realId);
      const baseGroup = duplicateExists ? groups.find(g => g.id === realId) : currentGroup;
      // Gộp với lần quét trước: không làm mất người đã tìm được (chỉ thêm người mới)
      const prevScanned = baseGroup?.scannedAt ? (baseGroup.members || []) : [];
      const { members: realMembers, added } = mergeMembers(prevScanned, freshMembers);
      updateGroup(duplicateExists ? realId : currentGroup.id, {
        members: realMembers,
        memberCount: res.totalMember || realMembers.length,
        isCommunityHidden: !!res.isHidden,
        ...(res.accountId ? { accountId: res.accountId } : {}),
        ...(idChanged && !duplicateExists ? { id: realId } : {}),
        scannedAt: new Date().toLocaleString('vi-VN'),
        lastScanCount: realMembers.length,
        scanHistory: appendScanHistory(baseGroup, realMembers.length, prevScanned.length ? added : realMembers.length, false),
      });
      if (idChanged) setSelectedGroupId(realId);

      setScanProgress(100);
      const summary = `Lấy được ${realMembers.length}/${res.totalMember || realMembers.length} thành viên`
        + (prevScanned.length ? ` (lần này thêm ${added} người mới, giữ nguyên ${realMembers.length - added} người đã có).` : '.')
        + (res.ownSkipped ? ` Đã bỏ ${res.ownSkipped} tài khoản Zalo của chính anh.` : '')
        + (res.backfill && !res.backfill.skipped && res.backfill.msgs ? ` Đã bù ${res.backfill.msgs} tin + ${res.backfill.reactions || 0} cảm xúc của ${res.backfill.oldestDaysAgo} ngày gần nhất.` : '');
      setScanStep(res.note ? `${summary} ${res.note}` : `Quét hoàn tất! ${summary}`);
      addLog('success', 'Quét nhóm Zalo', `[${currentGroup.name}] ${summary}${res.isHidden ? ' (nhóm ẩn thành viên)' : ''}`);
      setSelectedMemberIds(realMembers.map((m: any) => m.id));
      setTimeout(() => { setIsScanning(false); setScanProgress(0); }, res.note ? 6000 : 1200);
    } catch (e: any) {
      setIsScanning(false);
      setScanProgress(0);
      setScanStep('');
      addLog('warning', 'Quét nhóm thất bại', `[${currentGroup.name}] ${e?.message || e}`);
      alert(`Không quét được nhóm: ${e?.message || e}`);
    }
  };

  // Save selected to CRM
  const handleSaveToCrm = () => {
    const targets = (currentGroup?.members || []).filter(m => selectedMemberIds.includes(m.id));
    if (targets.length === 0) {
      alert('Vui lòng chọn ít nhất 1 thành viên để lưu vào danh sách CRM.');
      return;
    }
    const added = saveGroupMembersToCrm(targets, currentGroup?.name || 'Nhóm Zalo', currentGroup?.accountId);
    alert(`Đã thêm thành công ${added} khách hàng mới từ nhóm vào danh bạ CRM!`);
  };

  // Xuất TXT
  const handleExportData = () => {
    const targets = (currentGroup?.members || []).filter(m => selectedMemberIds.includes(m.id));
    if (targets.length === 0) {
      alert('Vui lòng chọn thành viên để xuất tệp.');
      return;
    }

    downloadTxtFile(
      `Danh_Sach_Thanh_Vien_${(currentGroup?.name || 'Nhom_Zalo').slice(0, 25).replace(/[\\/:*?"<>|\s]+/g, '_')}_${new Date().toISOString().split('T')[0]}.txt`,
      buildReportTxt(
        `THÀNH VIÊN NHÓM: ${currentGroup?.name || ''}`,
        ['SĐT hoặc Zalo ID', 'Họ tên', 'Bạn bè', 'Vai trò', 'Nguồn'],
        targets.map(m => [
          // Thành viên không có SĐT: ghi "uid:...@tài khoản đã quét" để dán thẳng vào Chiến dịch nhắn tin / Kết bạn
          m.phone || uidLine(m.zaloId, ownerOf(m) || undefined),
          m.name,
          m.isFriend ? 'Đã kết bạn' : 'Chưa kết bạn',
          m.role === 'admin' ? 'Trưởng nhóm' : m.role === 'deputy' ? 'Phó nhóm' : 'Thành viên',
          m.isDiscoveredFromHidden ? `Nhóm ẩn (${hiddenSourceLabel(m.discoveryMethod)})` : 'Danh sách nhóm',
        ])
      )
    );
    addLog('info', 'Xuất dữ liệu nhóm', `Đã xuất ${targets.length} thành viên nhóm [${currentGroup?.name}] ra file TXT.`);
  };

  // ===== Chạy chiến dịch cho thành viên nhóm (3 chế độ) =====
  // Gửi theo UID Zalo (thành viên nhóm hầu như không lộ SĐT), giãn cách thật, giới hạn/ngày/tài khoản, dừng được giữa chừng.
  const stopExecRef = useRef(false);
  const handleStopExecution = () => {
    stopExecRef.current = true;
    setNextDueAt(0);
    addLog('warning', 'Dừng chiến dịch nhóm', 'Đã dừng ngay: không gửi thêm cho người nào nữa.');
  };

  const handleExecuteCampaign = async () => {
    if (selectedMemberIds.length === 0) {
      alert('Vui lòng chọn ít nhất 1 thành viên trong nhóm để triển khai chiến dịch.');
      return;
    }
    const api = (window as any).electronAPI;
    if (!api?.sendFriendRequest || !api?.sendCampaignMessage) {
      alert('Gửi kết bạn/nhắn tin chỉ hoạt động trong ứng dụng máy tính đã đăng nhập Zalo.');
      return;
    }
    const senders = selectedSenderAccountIds.filter(id => accounts.some(a => a.id === id));
    if (senders.length === 0) {
      alert('Hãy chọn ít nhất 1 tài khoản Zalo thực hiện.');
      return;
    }
    if ((campaignMode === 'message' || campaignMode === 'combo') && !messageContent.trim() && attachments.length === 0) {
      alert('Hãy nhập nội dung tin nhắn hoặc chọn file đính kèm.');
      return;
    }
    const filesAtLaunch = attachments.map(f => f.path);
    const skipFriendsAtLaunch = skipFriends;
    const skipSentAtLaunch = skipSentDays;

    // Người trong Blacklist CRM không bao giờ bị gửi, kể cả khi bỏ tick bộ lọc; bỏ qua chính các tài khoản của anh
    const allPicked = (currentGroup?.members || []).filter(m => selectedMemberIds.includes(m.id) && !m.isOptOut && !isContactOptedOut({ uid: m.zaloId, phone: m.phone }));
    const targets = allPicked.filter(m => !ownUids.has(String(m.zaloId || m.id.replace('mem-', ''))));
    const skippedOwn = allPicked.length - targets.length;
    if (targets.length === 0) {
      alert(skippedOwn ? 'Những người đã chọn đều là tài khoản Zalo của chính anh trong app, không cần gửi.' : 'Không có thành viên nào để gửi.');
      return;
    }
    const total = targets.length;
    const groupName = currentGroup?.name || 'Nhóm Zalo';
    if (!confirmBigSend(total, groupDelaySeconds, campaignMode === 'friend_request' ? 'gửi lời mời kết bạn' : campaignMode === 'message' ? 'gửi tin nhắn' : 'gửi lời mời kết bạn kèm tin nhắn', senders.length)) return;
    const modeLabel =
      campaignMode === 'combo' ? 'Combo: Kết Bạn + Nhắn Tin' : campaignMode === 'friend_request' ? 'Gửi Lời Mời Kết Bạn' : 'Gửi Tin Nhắn Chăm Sóc';

    const campId = createCampaign({
      name: `Nhóm [${groupName.slice(0, 20)}] - ${modeLabel} (${total} người)`,
      type: campaignMode === 'combo' ? 'combo_friend_and_message' : campaignMode === 'friend_request' ? 'friend_request' : 'group_message',
      accountIds: senders,
      totalCount: total,
      messageTemplate: campaignMode === 'friend_request' ? friendRequestTemplate : messageContent,
      delaySeconds: groupDelaySeconds,
      maxPerDay: groupMaxPerDay,
    });
    startCampaign(campId);

    stopExecRef.current = false;
    setIsExecuting(true);
    setExecutionProgress(0);
    setExecTotal(total);
    setDispatchResults([]);
    const senderNames = senders.map(id => accounts.find(a => a.id === id)?.name || id).join(', ');
    addLog('info', 'Khởi chạy chiến dịch nhóm', `Chế độ [${modeLabel}] tới ${total} thành viên nhóm [${groupName}] bằng ${senders.length} tài khoản (${senderNames}), gửi thẳng theo UID, giãn cách ${groupDelaySeconds}s/người${filesAtLaunch.length ? `, kèm ${filesAtLaunch.length} file` : ''}.${skippedOwn ? ` Bỏ qua ${skippedOwn} tài khoản của chính anh.` : ''}`);

    const today = new Date().toLocaleDateString('sv-SE');
    // Hạn mức = số đã dùng hôm nay (chốt lúc bắt đầu) + số dùng trong lần chạy này
    const baseUsage = new Map<string, number>();
    for (const id of senders) {
      const a = accountsRef.current.find(x => x.id === id);
      baseUsage.set(id, !a ? 0 : (a.countersDate && a.countersDate !== today ? 0 : Math.max(a.todaySentInvites || 0, a.todaySentMessages || 0)));
    }
    const usedInRun = new Map<string, number>();
    const usage = (id: string) => (baseUsage.get(id) || 0) + (usedInRun.get(id) || 0);
    const results: typeof dispatchResults = [];
    const doneUids = new Set<string>();
    let okCount = 0, failCount = 0, skippedCount = 0;
    let stoppedReason = '';
    let missingErr = '';
    let blockedErr = '';

    for (let i = 0; i < targets.length; i++) {
      if (stopExecRef.current) {
        stoppedReason = blockedErr ? 'Dừng vì tài khoản gửi bị Zalo hạn chế' : missingErr ? 'Dừng vì thiếu file đính kèm' : 'Đã dừng theo yêu cầu';
        if (blockedErr) { addLog('error', 'Tài khoản bị Zalo hạn chế', `${blockedErr}. Đã dừng chiến dịch nhóm.`); setTimeout(() => alert(`Zalo đang hạn chế tài khoản gửi:\n${blockedErr}\n\nĐã DỪNG chiến dịch nhóm. Nên nghỉ tài khoản này 1–2 ngày hoặc bỏ chọn tài khoản này rồi chạy lại.`), 0); }
        else if (missingErr) setTimeout(() => alert(missingFilesAlert(missingErr)), 0);
        break;
      }
      const member = targets[i];
      const uid = String(member.zaloId || member.id.replace('mem-', ''));
      if (doneUids.has(uid)) continue;
      doneUids.add(uid);

      // Chọn tài khoản còn hạn mức (xoay vòng)
      // UID chỉ dùng được với tài khoản đã quét ra nó (mỗi tài khoản Zalo thấy 1 mã UID khác nhau cho cùng 1 người)
      // -> tài khoản khác gửi thì app tự quy đổi UID qua danh thiếp giữa 2 tài khoản (lõi làm, có lưu lại)
      const owner = ownerOf(member);
      const preferred = senders[i % senders.length];
      const senderAccId = [preferred, ...senders.filter(s => s !== preferred)].find(s => usage(s) < groupMaxPerDay);
      if (!senderAccId) { stoppedReason = `Tất cả tài khoản đã đạt giới hạn ${groupMaxPerDay} lượt/ngày`; break; }

      setExecCurrentLabel(`${member.name} · gửi từ ${accountsRef.current.find(a => a.id === senderAccId)?.name || senderAccId}`);
      setNextDueAt(0);
      const vars = { name: member.name, phone: member.phone || '', salutation: '{danh_xung}' };
      let frOk: boolean | null = null, msgOk: boolean | null = null, sentSomething = false;
      // touched = đã thật sự gửi/thử gửi tới Zalo (tính vào hạn mức); fastSkip = bỏ qua ngay theo Sổ đã gửi, không cần chờ giãn cách
      let touched = false, allFast = true;
      const notes: string[] = [];
      const noteSkip = (r: any) => {
        if (!r?.skippedSent && !r?.skippedFriend) { touched = true; allFast = false; return false; }
        if (!r?.fast) allFast = false;
        return true;
      };

      if (campaignMode === 'friend_request' || campaignMode === 'combo') {
        const frMsg = renderPersonalizedMessage(friendRequestTemplate.replace(/\{nhom_zalo\}/g, groupName), vars, i);
        try {
          const r = await api.sendFriendRequest({ accountId: senderAccId, uid, uidOwner: owner, name: member.name, message: frMsg, skipSentDays: skipSentAtLaunch, ...(campaignMode === 'friend_request' && filesAtLaunch.length ? { attachments: filesAtLaunch } : {}) });
          if (r?.status === 'missing_files') { stopExecRef.current = true; missingErr = String(r.error || ''); frOk = false; notes.push('Chưa gửi: thiếu file đính kèm'); }
          else if (r?.status === 'account_blocked') { blockedErr = `${accountsRef.current.find(a => a.id === senderAccId)?.name || senderAccId}: ${r.error || ''}`; stopExecRef.current = true; frOk = false; notes.push('Chưa gửi: tài khoản gửi bị Zalo hạn chế'); }
          else if (noteSkip(r) && r?.skippedSent) { frOk = null; notes.push(formatSentBefore(r, accountsRef.current)); }
          else if (r?.status === 'success') { frOk = true; sentSomething = true; notes.push('Đã gửi lời mời KB'); bumpAccountCounter(senderAccId, 'todaySentInvites'); recordContactTouch({ uid, friendStatus: 'pending', accountId: senderAccId }); }
          else if (r?.status === 'already_sent') { frOk = true; notes.push(r.error || 'Đã là bạn bè'); }
          else { frOk = false; notes.push(`Kết bạn: ${r?.error || 'Thất bại'}`); }
        } catch (e: any) { frOk = false; notes.push(`Kết bạn: ${e?.message || 'lỗi'}`); }
      }

      if (campaignMode === 'message' || campaignMode === 'combo') {
        const chatMsg = renderPersonalizedMessage(messageContent.replace(/\{nhom_zalo\}/g, groupName), vars, i);
        try {
          const r = await api.sendCampaignMessage({ accountId: senderAccId, uid, uidOwner: owner, name: member.name, message: chatMsg, attachments: filesAtLaunch, runId: campId, skipFriends: skipFriendsAtLaunch, skipSentDays: skipSentAtLaunch });
          if (r?.status === 'missing_files') { stopExecRef.current = true; missingErr = String(r.error || ''); msgOk = false; notes.push('Chưa gửi: thiếu file đính kèm'); }
          else if (r?.status === 'account_blocked') { blockedErr = `${accountsRef.current.find(a => a.id === senderAccId)?.name || senderAccId}: ${r.error || ''}`; stopExecRef.current = true; msgOk = false; notes.push('Chưa gửi: tài khoản gửi bị Zalo hạn chế'); }
          else if (noteSkip(r) && r?.skippedSent) { msgOk = null; notes.push(formatSentBefore(r, accountsRef.current)); }
          else if (r?.status === 'success') { msgOk = true; sentSomething = true; notes.push('Đã gửi tin nhắn' + (filesAtLaunch.length ? ` + ${r?.attachmentsSent || 0}/${filesAtLaunch.length} file` : '') + (r?.attachmentError ? ` (lỗi file: ${r.attachmentError})` : '')); bumpAccountCounter(senderAccId, 'todaySentMessages'); recordContactTouch({ uid, accountId: senderAccId }); }
          else if (r?.status === 'already_sent') { msgOk = r?.skippedFriend ? (frOk ?? false) : false; notes.push(r?.skippedFriend ? 'Bỏ qua tin nhắn: đã là bạn bè' : 'Bỏ qua: người này đã nhận tin trong lượt chạy này'); }
          else { msgOk = false; notes.push(`Gửi tin: ${r?.error || 'Thất bại'}`); }
        } catch (e: any) { msgOk = false; notes.push(`Gửi tin: ${e?.message || 'lỗi'}`); }
      }

      // Hạn mức "người/ngày/tài khoản" tính MỌI người đã xử lý (kể cả gửi lỗi), không chỉ người gửi thành công
      // Người bị bỏ qua (đã gửi trước đó / đã là bạn bè) không tính vào hạn mức -> mỗi ngày vẫn gửi đủ số người mới
      if (touched) usedInRun.set(senderAccId, (usedInRun.get(senderAccId) || 0) + 1);
      const ok = campaignMode === 'combo' ? (frOk || msgOk) : campaignMode === 'friend_request' ? frOk : msgOk;
      const skippedOnly = !touched;
      if (skippedOnly) skippedCount++;
      else if (ok) okCount++; else failCount++;
      results.push({
        id: member.id,
        name: member.name,
        action: modeLabel,
        status: skippedOnly ? 'already_friend' : ok ? 'success' : 'failed',
        note: notes.join('. '),
        time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
      });
      setDispatchResults([...results]);
      setExecutionProgress(Math.round(((i + 1) / total) * 100));
      updateCampaign(campId, { processedCount: results.length, successCount: okCount, failedCount: failCount });

      // Giãn cách đủ thời gian anh đặt cho MỌI người (kể cả người gửi lỗi); bấm Dừng là dừng ngay trong lúc chờ
      if (i < targets.length - 1) {
        const waitMs = skippedOnly && allFast ? 300 : Math.max(2000, groupDelaySeconds * 1000 * (0.85 + Math.random() * 0.3));
        const until = Date.now() + waitMs;
        setNextDueAt(until);
        while (Date.now() < until && !stopExecRef.current) await new Promise(r => setTimeout(r, 250));
      }
    }

    setNextDueAt(0);
    setExecCurrentLabel('');
    setIsExecuting(false);
    updateCampaign(campId, {
      status: stoppedReason ? (stoppedReason.startsWith('Đã dừng') ? 'cancelled' : 'paused') : 'completed',
      completedAt: new Date().toLocaleString('sv-SE').replace('T', ' '),
    });
    if (stoppedReason && !stoppedReason.startsWith('Đã dừng')) alert(stoppedReason + '. Chiến dịch dừng lại.');
    addLog(
      stoppedReason ? 'warning' : 'success',
      stoppedReason ? 'Chiến dịch nhóm dừng' : 'Chiến dịch nhóm hoàn tất',
      `[${groupName}] Đã xử lý ${results.length}/${total}. Thành công: ${okCount}, thất bại: ${failCount}${skippedCount ? `, bỏ qua ${skippedCount} người đã gửi trước đó / đã là bạn bè` : ''}.${stoppedReason ? ' ' + stoppedReason + '.' : ''}`
    );
    setLedgerTick(x => x + 1);
  };

  const handleCreateNewGroup = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGroupName.trim()) {
      alert('Vui lòng nhập tên nhóm Zalo.');
      return;
    }
    const newId = addGroup({
      name: newGroupName,
      communityLink: newGroupLink,
      isCommunityHidden: newGroupIsCommunityHidden,
      memberCount: Number(newGroupMemberCount) || 200,
      accountId: newGroupAccountId || accounts[0]?.id || 'acc-1',
      myRole: 'member',
      avatar: newGroupIsCommunityHidden 
        ? 'https://images.unsplash.com/photo-1611974789855-9c2a0a7236a3?auto=format&fit=crop&w=200&h=200&q=80'
        : 'https://images.unsplash.com/photo-1556761175-5973dc0f32e7?auto=format&fit=crop&w=200&h=200&q=80'
    });
    setSelectedGroupId(newId);
    setIsAddGroupModalOpen(false);
    setNewGroupName('');
    setNewGroupLink('');
  };

  return (
    <div className="space-y-6">
      {/* Header bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center space-x-2">
            <MessagesSquare className="w-5 h-5 text-[#D4AF37]" />
            <span>Quét & Nhắn Tin Nhóm</span>
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Lấy danh sách thành viên nhóm (kể cả <strong>nhóm ẩn thành viên</strong>), rồi gửi lời mời kết bạn, tin nhắn, hoặc cả hai.
          </p>
        </div>

        <div className="flex items-center space-x-3 flex-shrink-0">
          <button
            onClick={() => setIsAddGroupModalOpen(true)}
            className="px-3.5 py-2.5 rounded-xl bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/40 text-blue-200 hover:text-white font-bold text-xs transition-all shadow-[0_0_15px_rgba(59,130,246,0.2)] cursor-pointer flex items-center space-x-2"
          >
            <Plus className="w-4 h-4 text-blue-400" />
            <span>Thêm Nhóm Zalo Mới</span>
          </button>
        </div>
      </div>

      {/* Main Grid: Left (Groups & Scanner Controls) | Right (Members Table & 3-Mode Campaign) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        
        {/* LEFT COLUMN: Groups List & Scanner Control (4 cols) */}
        <div className="lg:col-span-4 space-y-4">
          
          {/* Group Selector Box */}
          <div className="glass-card rounded-2xl p-5 border border-white/10 space-y-3.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-white flex items-center space-x-1.5">
                <Users className="w-4 h-4 text-[#D4AF37]" />
                <span>1. Chọn Nhóm Cần Quét & Khai Thác:</span>
              </label>
              <span className="text-[11px] text-slate-400 font-mono">
                {filteredGroups.length === groups.length ? `${groups.length} nhóm` : `${filteredGroups.length}/${groups.length} nhóm`}
              </span>
            </div>

            {/* Direct Group Link Input Section */}
            <div className="p-3 rounded-xl bg-slate-900/90 border border-blue-500/30 space-y-2">
              <div className="flex items-center justify-between text-[11px] font-bold text-blue-300">
                <span className="flex items-center space-x-1.5">
                  <LinkIcon className="w-3.5 h-3.5 text-blue-400" />
                  <span>Dán Link Nhóm Cần Quét:</span>
                </span>
                <button
                  type="button"
                  onClick={handleSyncRealGroups}
                  disabled={isSyncingGroups}
                  className="text-[10px] text-amber-400 hover:text-amber-300 flex items-center space-x-1 cursor-pointer font-semibold"
                  title="Đồng bộ tất cả các nhóm trên Zalo của bạn"
                >
                  <RefreshCw className={`w-3 h-3 ${isSyncingGroups ? 'animate-spin' : ''}`} />
                  <span>Đồng bộ nhóm thật</span>
                </button>
              </div>
              <div className="flex items-center space-x-1.5">
                <input
                  type="text"
                  value={directGroupLink}
                  onChange={e => setDirectGroupLink(e.target.value)}
                  placeholder="https://zalo.me/g/xxxxxx..."
                  className="flex-1 px-2.5 py-1.5 rounded-lg glass-input text-xs font-mono"
                  onKeyDown={e => { if (e.key === 'Enter') handleScanDirectGroupLink(); }}
                />
                <button
                  type="button"
                  onClick={handleScanDirectGroupLink}
                  disabled={isScanningLink || !directGroupLink.trim()}
                  className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-bold text-xs flex items-center space-x-1 cursor-pointer shadow-md shadow-blue-900/40 disabled:opacity-50"
                >
                  {isScanningLink ? (
                    <RefreshCw className="w-3 h-3 animate-spin" />
                  ) : (
                    <Search className="w-3 h-3" />
                  )}
                  <span>Quét</span>
                </button>
              </div>
            </div>

            {groups.length > 0 && (
              <div className="space-y-2">
                {/* Chọn tài khoản: chỉ hiện nhóm của tài khoản đó */}
                <div className="flex flex-wrap gap-1.5">
                  {[{ id: 'all', name: 'Tất cả', count: groups.length }, ...groupAccIds.map(id => ({
                    id,
                    name: accounts.find(a => a.id === id)?.name || id,
                    count: groups.filter(g => g.accountId === id).length,
                  }))].map(opt => {
                    const active = effectiveAccFilter === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setGroupAccFilter(opt.id)}
                        title={opt.id === 'all' ? 'Hiện nhóm của mọi tài khoản' : `Chỉ hiện nhóm của tài khoản ${opt.name}`}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#D4AF37]/20 border-[#D4AF37]/70 text-amber-200'
                            : 'bg-slate-900/60 border-white/10 text-slate-300 hover:border-white/25'
                        }`}
                      >
                        {opt.name} <span className="font-mono text-slate-400">({opt.count})</span>
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-center gap-1.5">
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={groupNameQuery}
                      onChange={e => setGroupNameQuery(e.target.value)}
                      placeholder="Tìm nhóm theo tên…"
                      className="w-full pl-8 pr-7 py-1.5 rounded-lg glass-input text-xs"
                    />
                    {groupNameQuery && (
                      <button type="button" onClick={() => setGroupNameQuery('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white cursor-pointer" title="Xoá tìm kiếm">
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <select
                    value={groupStatusFilter}
                    onChange={e => setGroupStatusFilter(e.target.value as any)}
                    className="px-2 py-1.5 rounded-lg glass-input text-[11px] cursor-pointer"
                    title="Lọc theo trạng thái quét"
                  >
                    <option value="all">Mọi nhóm</option>
                    <option value="unscanned">Chưa quét</option>
                    <option value="scanned">Đã quét</option>
                    <option value="hidden">Nhóm ẩn TV</option>
                    <option value="watched">Đang theo dõi</option>
                  </select>
                </div>
              </div>
            )}

            <div className="space-y-2.5 max-h-[280px] overflow-y-auto pr-1">
              {groups.length > 0 && filteredGroups.length === 0 ? (
                <div className="p-4 rounded-xl bg-slate-900/60 border border-white/5 text-center space-y-1.5">
                  <p className="text-xs text-slate-300 font-semibold">Không có nhóm nào khớp bộ lọc</p>
                  <button type="button" onClick={() => { setGroupAccFilter('all'); setGroupNameQuery(''); setGroupStatusFilter('all'); }} className="text-[11px] text-amber-300 hover:text-amber-200 cursor-pointer">Bỏ lọc</button>
                </div>
              ) : groups.length === 0 ? (
                <div className="p-4 rounded-xl bg-slate-900/60 border border-white/5 text-center space-y-1.5">
                  <p className="text-xs text-slate-300 font-semibold">Chưa có nhóm nào trong danh sách</p>
                  <p className="text-[11px] text-slate-400">Dán link nhóm vào ô trên hoặc nhấn <strong className="text-amber-300">Đồng bộ nhóm thật</strong> để nạp nhóm từ tài khoản Zalo.</p>
                </div>
              ) : (
                filteredGroups.map(grp => {
                  const isSelected = selectedGroupId === grp.id;
                  const acc = accounts.find(a => a.id === grp.accountId);
                  const isHidden = grp.isCommunityHidden;

                  return (
                    <div
                      key={grp.id}
                      onClick={() => setSelectedGroupId(grp.id)}
                      className={`p-3 rounded-xl border transition-all cursor-pointer relative overflow-hidden ${
                        isSelected
                          ? 'bg-[#D4AF37]/15 border-[#D4AF37]/60 shadow-[0_0_18px_rgba(212,175,55,0.2)]'
                          : 'bg-slate-900/60 border-white/5 hover:border-white/20'
                      }`}
                    >
                      {/* Hidden Badge Indicator */}
                      {isHidden && (
                        <div className="absolute top-0 right-0 px-2 py-0.5 rounded-bl-lg bg-rose-600/30 text-rose-300 border-l border-b border-rose-500/40 text-[9px] font-black uppercase tracking-wider flex items-center space-x-1">
                          <EyeOff className="w-2.5 h-2.5" />
                          <span>Ẩn Thành Viên</span>
                        </div>
                      )}

                      <div className="flex items-start space-x-3">
                        <img
                          src={grp.avatar}
                          alt=""
                          className="w-10 h-10 rounded-xl object-cover border border-white/10 flex-shrink-0 mt-0.5"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-bold text-white truncate pr-16" title={grp.name}>
                            {grp.name}
                          </div>
                          <div className="text-[11px] text-slate-400 mt-1 flex items-center space-x-2">
                            <span className="font-semibold text-amber-200">{grp.memberCount} thành viên</span>
                            <span>•</span>
                            <span className="text-[#D4AF37] font-medium flex items-center space-x-1">
                              <Crown className="w-3 h-3" />
                              <span>{grp.myRole === 'admin' ? 'Admin' : grp.myRole === 'deputy' ? 'Phó nhóm' : 'Thành viên'}</span>
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-400 truncate mt-1 flex items-center justify-between">
                            <span className="truncate pr-2">Acc: <strong className="text-slate-300">{acc?.name || '-'}</strong></span>
                            {grp.scannedAt ? (
                              <span className="text-emerald-400 font-medium flex-shrink-0">Đã quét {grp.lastScanCount || (grp.members || []).length} TV</span>
                            ) : (
                              <span className="text-slate-500 flex-shrink-0">Chưa quét</span>
                            )}
                          </div>
                          <div className="mt-1.5 flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                const on = !grp.watched;
                                updateGroup(grp.id, { watched: on });
                                addLog('info', on ? 'Theo dõi nhóm' : 'Bỏ theo dõi nhóm', on ? `[${grp.name}] App sẽ tự quét sâu lại nhóm này mỗi ngày và gộp thêm người mới.` : `[${grp.name}] Đã ngừng tự quét hằng ngày.`);
                              }}
                              className={`px-2 py-0.5 rounded-md text-[10px] font-bold border flex items-center gap-1 cursor-pointer transition-colors ${
                                grp.watched ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-200' : 'bg-slate-800/70 border-white/10 text-slate-400 hover:text-slate-200'
                              }`}
                              title={grp.watched ? 'Đang theo dõi: tự quét sâu lại mỗi ngày. Bấm để bỏ.' : 'Theo dõi: app tự quét sâu lại nhóm này mỗi ngày, danh sách dày dần lên'}
                            >
                              <Eye className="w-3 h-3" />
                              {grp.watched ? 'Đang theo dõi' : 'Theo dõi'}
                            </button>
                            {(() => {
                              const week = addedInDays(grp, 7);
                              return grp.watched || week > 0 ? (
                                <span className="text-[10px] text-slate-400 truncate" title={grp.lastAutoScanAt ? `Tự quét gần nhất: ${new Date(grp.lastAutoScanAt).toLocaleString('vi-VN')}` : 'Chưa tự quét lần nào'}>
                                  <b className={week > 0 ? 'text-emerald-300' : 'text-slate-400'}>+{week}</b> người mới / 7 ngày
                                </span>
                              ) : null;
                            })()}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Quét nhóm: luôn quét sâu, chỉ còn nút bấm (thanh tiến độ hiện khi đang quét) */}
          <div className="space-y-3">
            {/* Scanning Progress Banner */}
            {isScanning && (
              <div className="p-3 rounded-xl bg-black/60 border border-amber-500/40 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-amber-300 font-bold flex items-center space-x-1.5">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Đang quét bóc tách...</span>
                  </span>
                  <span className="font-mono text-white font-bold">{scanProgress}%</span>
                </div>
                <div className="w-full bg-slate-800 rounded-full h-2 overflow-hidden">
                  <div 
                    className="bg-gradient-to-r from-[#D4AF37] to-amber-500 h-2 rounded-full transition-all duration-300"
                    style={{ width: `${scanProgress}%` }}
                  />
                </div>
                <div className="text-[10px] text-slate-400 font-mono truncate">
                  {scanStep}
                </div>
              </div>
            )}

            {/* Start Scan Button */}
            <button
              onClick={handleStartScanning}
              disabled={isScanning}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-[#D4AF37] via-amber-500 to-amber-600 text-slate-950 font-extrabold text-xs hover:brightness-110 transition-all shadow-[0_0_20px_rgba(212,175,55,0.35)] cursor-pointer flex items-center justify-center space-x-2 disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${isScanning ? 'animate-spin' : ''}`} />
              <span>
                {isScanning 
                  ? 'Đang Quét Dữ Liệu...' 
                  : currentGroup?.isCommunityHidden 
                  ? 'Bắt Đầu Quét Sâu Nhóm Ẩn Thành Viên' 
                  : 'Bắt Đầu Quét Toàn Bộ Thành Viên Nhóm'}
              </span>
            </button>
          </div>

          {/* Member Filters Panel */}
          <div className="glass-card rounded-2xl p-5 border border-white/10 space-y-3">
            <label className="text-xs font-bold text-white flex items-center space-x-1.5">
              <Filter className="w-4 h-4 text-[#D4AF37]" />
              <span>Bộ Lọc Đối Tượng Mục Tiêu:</span>
            </label>

            <div className="space-y-2 text-xs">
              <label className="flex items-center space-x-2 text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={filterOnlyNotFriends}
                  onChange={e => setFilterOnlyNotFriends(e.target.checked)}
                  className="rounded text-[#D4AF37] focus:ring-[#D4AF37]"
                />
                <span>Chỉ chọn người chưa là bạn bè</span>
              </label>

              <label className="flex items-center space-x-2 text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={filterExcludeAdmins}
                  onChange={e => setFilterExcludeAdmins(e.target.checked)}
                  className="rounded text-[#D4AF37] focus:ring-[#D4AF37]"
                />
                <span>Bỏ qua Trưởng nhóm & Phó nhóm (tránh bị kick)</span>
              </label>

              <label className="flex items-center space-x-2 text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={filterOnlyHiddenDiscovered}
                  onChange={e => setFilterOnlyHiddenDiscovered(e.target.checked)}
                  className="rounded text-[#D4AF37] focus:ring-[#D4AF37]"
                />
                <span>Chỉ thành viên quét sâu từ Nhóm Ẩn</span>
              </label>

              <label className="flex items-center space-x-2 text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={filterNotSent}
                  onChange={e => setFilterNotSent(e.target.checked)}
                  className="rounded text-[#D4AF37] focus:ring-[#D4AF37]"
                />
                <span>Chỉ người <b>chưa được gửi</b> (ẩn người đã nhắn / đã gửi kết bạn)</span>
              </label>

              <label className="flex items-center space-x-2 text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={filterExcludeOptOut}
                  onChange={e => setFilterExcludeOptOut(e.target.checked)}
                  className="rounded text-[#D4AF37] focus:ring-[#D4AF37]"
                />
                <span>Bỏ qua khách trong blacklist</span>
              </label>
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN: Members List & 3 Campaign Modes (8 cols) */}
        <div className="lg:col-span-8 space-y-5">
          
          {/* Members Table Card */}
          <div className="glass-card rounded-2xl p-5 border border-white/10 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center space-x-2">
                  <Users className="w-4 h-4 text-[#D4AF37]" />
                  <span>Danh Sách Thành Viên Đã Quét ({eligibleMembers.length} người)</span>
                </h3>
                <p className="text-[11px] text-slate-400">
                  Đã chọn: <strong className="text-amber-300">{selectedMemberIds.length}</strong> / {eligibleMembers.length} thành viên hợp lệ
                </p>
              </div>

              {/* Action Buttons: Select All, Save to CRM, Export */}
              <div className="flex items-center space-x-2 flex-wrap gap-y-2">
                <button
                  onClick={selectAllEligible}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 text-slate-200 hover:text-white border border-white/10 text-xs font-semibold cursor-pointer"
                >
                  {selectedMemberIds.length === eligibleMembers.length ? 'Bỏ chọn' : 'Chọn tất cả'}
                </button>

                <button
                  onClick={selectNextUnsent}
                  disabled={isExecuting}
                  className="px-3 py-1.5 rounded-lg bg-[#D4AF37]/15 hover:bg-[#D4AF37]/25 text-amber-200 border border-[#D4AF37]/40 text-xs font-bold cursor-pointer disabled:opacity-50"
                  title={`Chọn ${dailyBatchSize} người chưa được gửi (= ${groupMaxPerDay} người/ngày × ${Math.max(1, selectedSenderAccountIds.length)} tài khoản gửi)`}
                >
                  Chọn {dailyBatchSize} người chưa gửi
                </button>

                <button
                  onClick={handleSaveToCrm}
                  disabled={selectedMemberIds.length === 0}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 text-xs font-bold flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
                  title="Lưu các thành viên đã chọn vào danh bạ Khách Hàng CRM"
                >
                  <Database className="w-3.5 h-3.5" />
                  <span>Lưu Vào CRM</span>
                </button>

                <button
                  onClick={handleExportData}
                  disabled={selectedMemberIds.length === 0}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 text-slate-300 hover:text-white border border-white/10 text-xs font-semibold flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
                  title="Xuất file TXT danh sách thành viên đã chọn"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Xuất TXT</span>
                </button>
              </div>
            </div>

            {/* Hidden Community Decoded Banner */}
            {currentGroup?.isCommunityHidden && (
              <div className="p-2.5 rounded-xl bg-purple-950/40 border border-purple-500/30 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span className="text-purple-300 font-semibold flex items-center space-x-1.5 text-[11px]">
                  <Sparkles className="w-3.5 h-3.5 text-purple-400 flex-shrink-0" />
                  <span>Nhóm ẩn thành viên: danh sách gồm ban quản trị + những người để lại dấu vết trong nhóm. Cột "Nguồn quét" cho biết tìm thấy nhờ đâu.</span>
                </span>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-200 border border-purple-500/40 font-mono self-start sm:self-auto flex-shrink-0">
                  Quy mô nhóm: {currentGroup.memberCount} TV
                </span>
              </div>
            )}

            {/* Search Input */}
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Tìm kiếm thành viên theo họ tên, SĐT hoặc Zalo ID..."
                className="w-full pl-9 pr-3 py-2 rounded-xl glass-input text-xs"
              />
            </div>

            {/* Members Table */}
            <div className="max-h-72 overflow-y-auto rounded-xl border border-white/5">
              <table className="w-full text-left text-xs text-slate-300">
                <thead className="bg-slate-900/90 text-[10px] uppercase tracking-wider text-slate-400 border-b border-white/10 sticky top-0 z-10 backdrop-blur-md">
                  <tr>
                    <th className="py-2.5 px-3 w-10"></th>
                    <th className="py-2.5 px-3">Thành viên Zalo</th>
                    <th className="py-2.5 px-3">Vai trò</th>
                    <th className="py-2.5 px-3">Nguồn Quét</th>
                    <th className="py-2.5 px-3 text-center">Trạng Thái Bạn Bè</th>
                    <th className="py-2.5 px-3 text-center">Đã gửi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {eligibleMembers.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-400">
                        {!currentGroup 
                          ? 'Vui lòng chọn hoặc thêm nhóm Zalo để bắt đầu quét thành viên.'
                          : (currentGroup.members || []).length === 0 
                          ? 'Nhóm chưa có dữ liệu thành viên. Hãy nhấn nút "Bắt Đầu Quét" ở cột bên trái!'
                          : (() => {
                              const all = currentGroup.members || [];
                              const admins = all.filter(m => m.role === 'admin' || m.role === 'deputy').length;
                              const friends = all.filter(m => m.isFriend).length;
                              const parts: string[] = [];
                              if (filterExcludeAdmins && admins) parts.push(`${admins} trưởng/phó nhóm (đang tick "Bỏ qua Trưởng nhóm & Phó nhóm")`);
                              if (filterOnlyNotFriends && friends) parts.push(`${friends} người đã là bạn bè (đang tick "Chỉ chọn người chưa là bạn bè")`);
                              if (searchQuery.trim()) parts.push('ô tìm kiếm đang có chữ');
                              return `Đã quét được ${all.length} người nhưng bộ lọc bên trái đang ẩn hết${parts.length ? ': ' + parts.join('; ') : ''}. Bỏ tick bộ lọc để xem.`
                                + (currentGroup.isCommunityHidden ? ' Nhóm này ẨN thành viên nên Zalo chỉ cho biết ban quản trị; thành viên thường chỉ được ghi nhận khi họ nhắn tin trong nhóm lúc app đang mở.' : '');
                            })()}
                      </td>
                    </tr>
                  ) : (
                    eligibleMembers.map(m => {
                      const isChecked = selectedMemberIds.includes(m.id);
                      return (
                        <tr
                          key={m.id}
                          onClick={() => toggleSelectMember(m.id)}
                          className={`hover:bg-white/5 transition-colors cursor-pointer ${
                            isChecked ? 'bg-[#D4AF37]/10' : ''
                          }`}
                        >
                          <td className="py-2.5 px-3 text-center">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => {}}
                              className="rounded text-[#D4AF37] focus:ring-[#D4AF37]"
                            />
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="flex items-center space-x-2.5">
                              <img
                                src={m.avatar}
                                alt=""
                                className="w-8 h-8 rounded-lg object-cover border border-white/10"
                                onError={e => {
                                  (e.currentTarget as HTMLImageElement).src = 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?auto=format&fit=crop&w=100&h=100&q=80';
                                }}
                              />
                              <div className="min-w-0">
                                <div className="font-semibold text-white truncate max-w-[170px]" title={m.name}>
                                  {m.name}
                                </div>
                                <div className="text-[10px] text-amber-200/90 font-mono">
                                  {m.phoneMasked || m.phone || m.zaloId}
                                </div>
                              </div>
                            </div>
                          </td>

                          <td className="py-2.5 px-3">
                            <span className={`text-[10px] px-2 py-0.5 rounded-md font-semibold ${
                              m.role === 'admin' 
                                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                                : m.role === 'deputy'
                                ? 'bg-blue-500/20 text-blue-300 border border-blue-500/30'
                                : 'bg-slate-800 text-slate-300'
                            }`}>
                              {m.role === 'admin' ? 'Trưởng nhóm' : m.role === 'deputy' ? 'Phó nhóm' : 'Thành viên'}
                            </span>
                          </td>

                          <td className="py-2.5 px-3">
                            {m.isDiscoveredFromHidden ? (
                              <div className="space-y-0.5">
                                <span className="inline-flex items-center space-x-1 text-[10px] px-2 py-0.5 rounded-md bg-purple-500/20 text-purple-300 border border-purple-500/30 font-semibold">
                                  <Sparkles className="w-2.5 h-2.5 text-purple-400" />
                                  <span>Nhóm Ẩn: {hiddenSourceLabel(m.discoveryMethod)}</span>
                                </span>
                                {m.lastActiveSnippet && (
                                  <div className="text-[9px] text-slate-400 truncate max-w-[160px]" title={m.lastActiveSnippet}>
                                    {m.lastActiveSnippet}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="text-[10px] text-slate-400">Danh bạ nhóm</span>
                            )}
                          </td>

                          <td className="py-2.5 px-3 text-center">
                            {m.isFriend ? (
                              <span className="inline-flex items-center space-x-1 text-emerald-400 text-[11px] font-semibold">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Bạn bè</span>
                              </span>
                            ) : (
                              <span className="text-slate-400 text-[11px]">Chưa kết bạn</span>
                            )}
                          </td>

                          <td className="py-2.5 px-3 text-center text-[10px] leading-tight">
                            {(() => {
                              const r = ledger[m.id];
                              if (!r) return <span className="text-slate-500">Chưa</span>;
                              const accName = (id: string) => accounts.find(a => a.id === id)?.name || '';
                              return (
                                <div className="space-y-0.5">
                                  {r.m && <div className="text-amber-300" title={accName(r.m.accountId)}>Nhắn {formatLedgerDate(r.m.at).slice(0, 5)}</div>}
                                  {r.f && <div className="text-sky-300" title={accName(r.f.accountId)}>KB {formatLedgerDate(r.f.at).slice(0, 5)}</div>}
                                </div>
                              );
                            })()}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* 3 CAMPAIGN MODES WORKSTATION CARD */}
          <div className="glass-card-gold rounded-2xl p-5 border border-[#D4AF37]/50 space-y-4 shadow-xl">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/10 pb-3">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center space-x-2">
                  <Sparkles className="w-4 h-4 text-[#D4AF37]" />
                  <span>2. Chọn Chế Độ Tiếp Cận Thành Viên Sau Khi Quét</span>
                </h3>
                <p className="text-[11px] text-slate-400">
                  Lựa chọn phương thức tương tác phù hợp với mục tiêu tiếp thị và chăm sóc khách hàng
                </p>
              </div>

              {/* 3-Mode Segmented Control */}
              <div className="grid grid-cols-3 gap-1 bg-slate-900/90 p-1 rounded-xl border border-white/10 text-xs">
                <button
                  type="button"
                  onClick={() => setCampaignMode('friend_request')}
                  className={`py-1.5 px-2.5 rounded-lg font-bold transition-all flex items-center justify-center space-x-1.5 cursor-pointer ${
                    campaignMode === 'friend_request'
                      ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-md'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>1. Gửi Kết Bạn</span>
                </button>

                <button
                  type="button"
                  onClick={() => setCampaignMode('message')}
                  className={`py-1.5 px-2.5 rounded-lg font-bold transition-all flex items-center justify-center space-x-1.5 cursor-pointer ${
                    campaignMode === 'message'
                      ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-md'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>2. Nhắn Tin</span>
                </button>

                <button
                  type="button"
                  onClick={() => setCampaignMode('combo')}
                  className={`py-1.5 px-2.5 rounded-lg font-bold transition-all flex items-center justify-center space-x-1.5 cursor-pointer ${
                    campaignMode === 'combo'
                      ? 'bg-gradient-to-r from-[#D4AF37] to-amber-600 text-slate-950 shadow-md shadow-amber-950/40'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Zap className="w-3.5 h-3.5 text-slate-950" />
                  <span>3. Kết bạn + nhắn tin</span>
                </button>
              </div>
            </div>

            {/* Campaign Mode Details Banner */}
            {campaignMode === 'combo' ? (
              <div className="p-3 rounded-xl bg-gradient-to-r from-amber-500/15 via-blue-500/10 to-transparent border border-amber-500/30 text-xs space-y-1">
                <span className="font-bold text-amber-200 flex items-center space-x-1.5">
                  <Zap className="w-4 h-4 text-[#D4AF37]" />
                  <span>Kết bạn + nhắn tin chào</span>
                </span>
                <p className="text-[11px] text-slate-300 leading-relaxed">
                  Gửi lời mời kết bạn rồi gửi luôn một tin nhắn cho từng người. Lời mời có nhắc tên nhóm chung nên dễ được chấp nhận hơn lời mời từ người hoàn toàn lạ.
                </p>
              </div>
            ) : campaignMode === 'friend_request' ? (
              <div className="p-3 rounded-xl bg-blue-950/40 border border-blue-500/30 text-xs space-y-1">
                <span className="font-bold text-blue-300 flex items-center space-x-1.5">
                  <UserPlus className="w-4 h-4" />
                  <span>Chế độ 1: Chỉ Gửi Lời Mời Kết Bạn Zalo</span>
                </span>
                <p className="text-[11px] text-slate-300 leading-relaxed">
                  Tự động gửi lời mời kết bạn đến các thành viên được chọn theo hạn mức mỗi ngày và giãn cách anh đặt ở dưới (nên 30-50 lời mời/ngày, giãn cách 25-45 giây).
                </p>
              </div>
            ) : (
              <div className="p-3 rounded-xl bg-blue-950/40 border border-blue-500/30 text-xs space-y-1">
                <span className="font-bold text-blue-300 flex items-center space-x-1.5">
                  <MessageSquare className="w-4 h-4" />
                  <span>Chế độ 2: Chỉ Gửi Tin Nhắn Chăm Sóc Đến Thành Viên</span>
                </span>
                <p className="text-[11px] text-slate-300 leading-relaxed">
                  Nhắn tin trực tiếp qua cửa sổ chat với thành viên cùng nhóm. Với thành viên bật chế độ chặn người lạ, hệ thống sẽ tự động gắn thẻ "Cần xác nhận".
                </p>
              </div>
            )}

            {/* Template Editors */}
            <div className="space-y-3">
              {(campaignMode === 'friend_request' || campaignMode === 'combo') && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <label className="font-bold text-white flex items-center space-x-1.5">
                      <UserPlus className="w-3.5 h-3.5 text-[#D4AF37]" />
                      <span>Nội dung lời mời kết bạn:</span>
                    </label>
                    <span className="text-[10px] text-slate-400">
                      Tối đa 150 ký tự chuẩn Zalo
                    </span>
                  </div>
                  <VariableChips
                    label="Biến (bấm để chèn):"
                    tokens={['{ten_khach_hang}', '{danh_xung}', '{nhom_zalo}', '{Chào|Xin chào}']}
                    textareaRef={friendRequestRef}
                    value={friendRequestTemplate}
                    onChange={setFriendRequestTemplate}
                  />
                  <textarea
                    ref={friendRequestRef}
                    rows={2}
                    value={friendRequestTemplate}
                    onChange={e => setFriendRequestTemplate(e.target.value)}
                    className="w-full p-2.5 rounded-xl glass-input text-xs font-sans leading-relaxed resize-none"
                    placeholder="Nhập nội dung lời mời kết bạn..."
                  />
                </div>
              )}

              {(campaignMode === 'message' || campaignMode === 'combo') && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <label className="font-bold text-white flex items-center space-x-1.5">
                      <MessageSquare className="w-3.5 h-3.5 text-blue-400" />
                      <span>Nội dung tin nhắn:</span>
                    </label>
                    <VariableChips
                      label=""
                      tokens={['{ten_khach_hang}', '{nhom_zalo}']}
                      textareaRef={messageContentRef}
                      value={messageContent}
                      onChange={setMessageContent}
                    />
                  </div>
                  <textarea
                    ref={messageContentRef}
                    rows={3}
                    value={messageContent}
                    onChange={e => setMessageContent(e.target.value)}
                    className="w-full p-2.5 rounded-xl glass-input text-xs font-sans leading-relaxed resize-none"
                    placeholder="Nhập nội dung tin nhắn gửi tới thành viên..."
                  />
                </div>
              )}

              {/* File đính kèm: gửi sau tin nhắn (hoặc sau lời mời kết bạn ở chế độ 1) */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-white flex items-center space-x-1.5">
                  <span>File gửi kèm (ảnh / video / tài liệu):</span>
                </label>
                <AttachmentPicker
                  files={attachments}
                  onChange={setAttachments}
                  disabled={isExecuting}
                  hint={campaignMode === 'friend_request' ? 'Gửi ngay sau lời mời kết bạn' : 'Gửi ngay sau tin nhắn, cho từng người'}
                />
              </div>
              {(campaignMode === 'message' || campaignMode === 'combo') && (
                <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={skipFriends}
                    onChange={e => setSkipFriends(e.target.checked)}
                    disabled={isExecuting}
                    className="w-4 h-4 accent-[#D4AF37]"
                  />
                  <span>Bỏ qua gửi tin nhắn cho khách <b>đã kết bạn</b> (với tài khoản gửi)</span>
                </label>
              )}
              <SkipSentControl
                value={skipSentDays}
                onChange={setSkipSentDays}
                disabled={isExecuting}
                what={campaignMode === 'friend_request' ? 'gửi lời mời kết bạn' : campaignMode === 'message' ? 'nhắn tin' : 'gửi (kết bạn / nhắn tin)'}
              />
            </div>

            {/* Chọn tài khoản thực hiện */}
            <div className="pt-2 border-t border-white/10 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-white">Tài khoản Zalo thực hiện{selectedSenderAccountIds.length > 1 ? ` (${selectedSenderAccountIds.length} tài khoản, xoay vòng lần lượt)` : ''}:</span>
                {assignedAccount && <span className="text-[10px] text-slate-400">Nhóm thuộc: <b className="text-slate-300">{assignedAccount.name}</b></span>}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {accounts.map(a => {
                  const on = selectedSenderAccountIds.includes(a.id);
                  const online = a.status === 'online';
                  const canUse = true;
                  return (
                    <button
                      key={a.id}
                      type="button"
                      disabled={isExecuting}
                      onClick={() => toggleSender(a.id)}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border flex items-center gap-1.5 transition-colors cursor-pointer disabled:cursor-not-allowed ${
                        !canUse ? 'bg-slate-900/40 border-white/5 text-slate-600 line-through' :
                        on ? 'bg-[#D4AF37]/20 border-[#D4AF37]/70 text-amber-200' : 'bg-slate-900/60 border-white/10 text-slate-300 hover:border-white/25'
                      } ${isExecuting ? 'opacity-60' : ''}`}
                      title={!canUse
                        ? 'Không gửi được: tài khoản này chưa quét nhóm này. Mỗi tài khoản Zalo thấy 1 mã UID khác nhau cho cùng 1 người, nên chỉ tài khoản đã quét nhóm mới gửi theo UID được.'
                        : online ? 'Bấm để chọn / bỏ chọn' : 'Tài khoản đang ngoại tuyến'}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${online ? 'bg-emerald-400' : 'bg-slate-500'}`} />
                      {on ? '✓ ' : ''}{a.name}
                    </button>
                  );
                })}
              </div>
              <p className="text-[10px] text-slate-500">
                Gửi thẳng theo <b className="text-slate-300">UID Zalo</b> của thành viên (không bị Zalo khoá tìm số). Mọi tài khoản đều gửi được: tài khoản không ở trong nhóm thì app tự <b className="text-slate-300">quy đổi UID</b> trước khi gửi (tài khoản đã quét gửi danh thiếp người đó cho tài khoản gửi rồi thu hồi ngay; mỗi người chỉ quy đổi 1 lần, có lưu lại). Các tài khoản của chính anh có trong nhóm sẽ tự được bỏ qua.
              </p>
            </div>

            {/* Giãn cách & khởi chạy */}
            <div className="pt-2 border-t border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-slate-300 space-y-1.5 flex-1 min-w-0">
                <div className="flex items-center justify-between">
                  <span>Giãn cách giữa mỗi người:</span>
                  <span className="font-bold text-[#D4AF37] font-mono">{groupDelaySeconds} giây / người{groupDelaySeconds >= 60 ? ` (≈ ${Math.floor(groupDelaySeconds / 60)} phút${groupDelaySeconds % 60 ? ` ${groupDelaySeconds % 60}s` : ""})` : ""}</span>
                </div>
                <input
                  type="range" min={10} max={300} step={5} value={groupDelaySeconds}
                  onChange={e => setGroupDelaySeconds(Number(e.target.value))}
                  disabled={isExecuting}
                  className="w-full accent-[#D4AF37] cursor-pointer"
                />
                <div className="text-[10px] text-slate-500">
                  Áp dụng cho mọi người (lệch ngẫu nhiên ±15% cho tự nhiên). Khuyên dùng 30–60 giây.
                  {selectedMemberIds.length > 0 && <> {selectedMemberIds.length} người mất khoảng <b className="text-slate-300">{formatDuration(selectedMemberIds.length * groupDelaySeconds)}</b>.</>}
                </div>
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                  <label className="flex items-center gap-1.5">
                    Tối đa
                    <input
                      type="number" min={1} max={200} value={groupMaxPerDay}
                      onChange={e => setGroupMaxPerDay(Math.max(1, Number(e.target.value) || 1))}
                      disabled={isExecuting}
                      className="w-16 px-2 py-1 rounded-lg glass-input text-xs font-mono"
                    />
                    người/ngày/tài khoản
                  </label>
                </div>
              </div>

              {isExecuting && (
                <button
                  onClick={handleStopExecution}
                  className="px-4 py-3 rounded-xl bg-rose-500/20 text-rose-300 border border-rose-500/40 text-xs font-bold hover:bg-rose-500/30 cursor-pointer flex-shrink-0"
                >
                  Dừng
                </button>
              )}
              <button
                onClick={handleExecuteCampaign}
                disabled={isExecuting || selectedMemberIds.length === 0}
                className="px-6 py-3 rounded-xl bg-gradient-to-r from-[#D4AF37] to-amber-600 text-slate-950 font-black text-xs hover:brightness-110 transition-all shadow-[0_0_20px_rgba(212,175,55,0.35)] disabled:opacity-50 cursor-pointer flex items-center justify-center space-x-2 flex-shrink-0"
              >
                <Send className="w-4 h-4" />
                <span>
                  {isExecuting 
                    ? `Đang thực hiện (${executionProgress}%)...` 
                    : `Khởi Chạy: ${campaignMode === 'combo' ? 'Vừa Kết Bạn + Nhắn Tin' : campaignMode === 'friend_request' ? 'Gửi Kết Bạn' : 'Gửi Tin Nhắn'} (${selectedMemberIds.length} TV)`}
                </span>
              </button>
            </div>
          </div>

          {/* Thanh tiến trình + Dừng ngay */}
          {(isExecuting || dispatchResults.length > 0) && (
            <SendProgressPanel
              title="Tiến độ gửi cho thành viên nhóm"
              unit="người"
              total={Math.max(execTotal, dispatchResults.length)}
              processed={dispatchResults.length}
              success={dispatchResults.filter(r => r.status === 'success').length}
              failed={dispatchResults.filter(r => r.status === 'failed').length}
              skipped={0}
              isRunning={isExecuting}
              isPaused={false}
              delaySeconds={groupDelaySeconds}
              nextDueAt={nextDueAt}
              currentLabel={execCurrentLabel}
              limitedUntil={0}
              limitedMessage=""
              onStop={handleStopExecution}
            />
          )}

          {/* Real-time Dispatch Results Table */}
          {dispatchResults.length > 0 && (
            <div className="glass-card rounded-2xl p-5 border border-white/10 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold text-white flex items-center space-x-2">
                  <Clock className="w-4 h-4 text-[#D4AF37]" />
                  <span>Báo Cáo Kết Quả Tiếp Cận Trực Tiếp ({dispatchResults.length} thành viên)</span>
                </h4>
                <div className="flex items-center space-x-2 text-[11px]">
                  <span className="text-emerald-400 font-semibold">
                    ✓ Thành công: {dispatchResults.filter(r => r.status === 'success').length}
                  </span>
                  <span className="text-slate-500">•</span>
                  <span className="text-rose-400 font-semibold">
                    ✗ Thất bại: {dispatchResults.filter(r => r.status === 'failed').length}
                  </span>
                </div>
              </div>

              <div className="max-h-60 overflow-y-auto rounded-xl border border-white/5 divide-y divide-white/5">
                {dispatchResults.map((res, i) => (
                  <div
                    key={i}
                    className="p-3 bg-slate-900/60 flex items-center justify-between text-xs hover:bg-white/5 transition-colors"
                  >
                    <div className="flex items-center space-x-2.5">
                      {res.status === 'success' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0" />
                      ) : res.status === 'already_friend' ? (
                        <Check className="w-4 h-4 text-blue-400 flex-shrink-0" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-amber-400 flex-shrink-0" />
                      )}
                      <div>
                        <span className="font-bold text-white">{res.name}</span>
                        <span className="text-[10px] text-slate-400 ml-2">[{res.action}] lúc {res.time}</span>
                      </div>
                    </div>
                    <span className="text-slate-300 text-[11px] truncate max-w-[280px]" title={res.note}>
                      {res.note}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Add New Group Modal */}
      {isAddGroupModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 overflow-y-auto">
          <div className="w-full max-w-lg glass-card-gold rounded-2xl p-6 border border-[#D4AF37]/50 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <h3 className="text-base font-bold text-white flex items-center space-x-2">
                <Plus className="w-5 h-5 text-[#D4AF37]" />
                <span>Thêm Nhóm Zalo Mới Cần Khai Thác</span>
              </h3>
              <button 
                onClick={() => setIsAddGroupModalOpen(false)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateNewGroup} className="space-y-3.5 text-xs">
              <div>
                <label className="block text-slate-300 font-semibold mb-1">
                  Tên Nhóm Zalo: *
                </label>
                <input
                  type="text"
                  required
                  value={newGroupName}
                  onChange={e => setNewGroupName(e.target.value)}
                  placeholder="Ví dụ: Cộng Đồng Bất Động Sản Hà Nội 2026..."
                  className="w-full p-2.5 rounded-xl glass-input text-xs"
                />
              </div>

              <div>
                <label className="block text-slate-300 font-semibold mb-1">
                  Đường Link Tham Gia Nhóm Zalo (Link/QR):
                </label>
                <input
                  type="text"
                  value={newGroupLink}
                  onChange={e => setNewGroupLink(e.target.value)}
                  placeholder="https://zalo.me/g/xxxxxx"
                  className="w-full p-2.5 rounded-xl glass-input text-xs font-mono"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-300 font-semibold mb-1">
                    Số Thành Viên Dự Kiến:
                  </label>
                  <input
                    type="number"
                    value={newGroupMemberCount}
                    onChange={e => setNewGroupMemberCount(Number(e.target.value))}
                    className="w-full p-2.5 rounded-xl glass-input text-xs font-mono"
                  />
                </div>

                <div>
                  <label className="block text-slate-300 font-semibold mb-1">
                    Tài Khoản Phụ Trách:
                  </label>
                  <select
                    value={newGroupAccountId}
                    onChange={e => setNewGroupAccountId(e.target.value)}
                    className="w-full p-2.5 rounded-xl glass-input text-xs"
                  >
                    {accounts.map(a => (
                      <option key={a.id} value={a.id} className="bg-slate-900 text-white">
                        {a.name} ({a.phone})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Toggle Hidden Community */}
              <div className="p-3 rounded-xl bg-slate-900/80 border border-white/10 space-y-2">
                <label className="flex items-center space-x-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newGroupIsCommunityHidden}
                    onChange={e => setNewGroupIsCommunityHidden(e.target.checked)}
                    className="rounded text-[#D4AF37] focus:ring-[#D4AF37] w-4 h-4"
                  />
                  <div>
                    <span className="font-bold text-amber-200 block text-xs">
                      Đây là Nhóm Cộng Đồng ĐÃ ẨN THÀNH VIÊN
                    </span>
                    <span className="text-[11px] text-slate-400 block">
                      Khi quét sẽ lấy ban quản trị + người nhắn tin, được nhắc tên, bình chọn, thả cảm xúc trong nhóm.
                    </span>
                  </div>
                </label>
              </div>

              <div className="flex items-center justify-end space-x-3 pt-2">
                <button
                  type="button"
                  onClick={() => setIsAddGroupModalOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 hover:text-white font-semibold cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-gradient-to-r from-[#D4AF37] to-amber-600 text-slate-950 font-bold hover:brightness-110 cursor-pointer shadow-lg"
                >
                  Thêm Nhóm
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

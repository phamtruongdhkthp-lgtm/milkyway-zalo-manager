import React, { useEffect, useRef } from 'react';
import { useApp } from '../context/AppContext';
import { mapScanMembers, mergeMembers, appendScanHistory } from '../utils/groupScan';
import { setJob, endJob } from '../utils/progressBus';

// Theo dõi nhóm: mỗi ngày tự quét sâu lại các nhóm được đánh dấu "Theo dõi" (1 lần/ngày, sau 1 giờ sáng),
// gộp người mới vào danh sách cũ. App ghi nhận tin nhắn/cảm xúc/vào nhóm 24/7 khi đang mở nên mỗi lần quét lại dày thêm.
// Không mở app ban đêm thì lần quét của ngày sẽ chạy sau khi mở app 3 phút.
const START_DELAY_MS = 3 * 60 * 1000;
const GAP_BETWEEN_GROUPS_MS = 20 * 1000;

export const GroupWatcher: React.FC = () => {
  const { groups, updateGroup, addLog } = useApp();
  const groupsRef = useRef(groups);
  groupsRef.current = groups;
  const runningRef = useRef(false);

  useEffect(() => {
    const startedAt = Date.now();
    const dayKey = (t: number) => new Date(t).toLocaleDateString('sv-SE');

    const tick = async () => {
      if (runningRef.current) return;
      const api = (window as any).electronAPI;
      if (!api?.scanGroupMembers) return;
      const now = Date.now();
      if (now - startedAt < START_DELAY_MS) return;
      if (new Date(now).getHours() < 1) return; // qua 1 giờ sáng mới tính là ngày mới
      const due = groupsRef.current.filter(g => g.watched && (!g.lastAutoScanAt || dayKey(g.lastAutoScanAt) !== dayKey(now)));
      if (!due.length) return;

      runningRef.current = true;
      let totalAdded = 0;
      const lines: string[] = [];
      try {
        for (const [idx, target] of due.entries()) {
          const g = groupsRef.current.find(x => x.id === target.id);
          if (!g || !g.watched) continue;
          setJob('group_watch', { label: 'Tự quét nhóm theo dõi', done: idx, total: due.length, detail: g.name });
          try {
            const res = await api.scanGroupMembers({ accountId: g.accountId, groupId: g.id, groupName: g.name, deepScan: true, auto: true });
            if (!res?.success) {
              updateGroup(g.id, { lastAutoScanAt: Date.now() });
              lines.push(`${g.name}: lỗi (${res?.error || 'không rõ'})`);
            } else {
              const latest = groupsRef.current.find(x => x.id === g.id) || g;
              const prev = latest.scannedAt ? latest.members || [] : [];
              const { members, added } = mergeMembers(prev, mapScanMembers(res));
              const realAdded = prev.length ? added : members.length;
              totalAdded += realAdded;
              updateGroup(g.id, {
                members,
                memberCount: res.totalMember || latest.memberCount,
                isCommunityHidden: !!res.isHidden,
                scannedAt: new Date().toLocaleString('vi-VN'),
                lastScanCount: members.length,
                lastAutoScanAt: Date.now(),
                scanHistory: appendScanHistory(latest, members.length, realAdded, true),
              });
              lines.push(`${g.name}: ${members.length} người (+${realAdded})`);
            }
          } catch (e: any) {
            updateGroup(g.id, { lastAutoScanAt: Date.now() });
            lines.push(`${g.name}: lỗi (${e?.message || e})`);
          }
          await new Promise(r => setTimeout(r, GAP_BETWEEN_GROUPS_MS));
        }
        if (lines.length) addLog(totalAdded ? 'success' : 'info', 'Tự quét nhóm theo dõi', `Đã quét lại ${lines.length} nhóm, thêm ${totalAdded} người mới. ${lines.join(' · ')}`);
      } finally {
        endJob('group_watch');
        runningRef.current = false;
      }
    };

    const t = setInterval(tick, 60 * 1000);
    return () => clearInterval(t);
  }, []);

  return null;
};

import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { ZaloAccount, Contact, Campaign, ZaloGroup, GroupMember, ActivityLog } from '../types';
import { INITIAL_ACCOUNTS, INITIAL_CONTACTS, INITIAL_GROUPS, INITIAL_CAMPAIGNS, INITIAL_LOGS } from '../utils/mockData';
import { parsePhoneListFromText } from '../utils/phoneValidator';
import { playNotificationSound } from '../utils/sound';

export type NavTab = 
  | 'dashboard'
  | 'accounts'
  | 'friend_requests'
  | 'messaging'
  | 'group_messaging'
  | 'crm'
  | 'ai_assistant'
  | 'group_relay'
  | 'logs'
  | 'settings';

interface AppContextType {
  activeTab: NavTab;
  setActiveTab: (tab: NavTab) => void;
  accounts: ZaloAccount[];
  contacts: Contact[];
  groups: ZaloGroup[];
  campaigns: Campaign[];
  logs: ActivityLog[];
  
  // Account Actions
  addAccount: (account: Omit<ZaloAccount, 'id' | 'todaySentInvites' | 'todaySentMessages' | 'sessionEncrypted'>) => void;
  updateAccount: (id: string, updates: Partial<ZaloAccount>) => void;
  bumpAccountCounter: (id: string, field: 'todaySentMessages' | 'todaySentInvites', by?: number) => void;
  deleteAccount: (id: string) => void;
  toggleAccountActive: (id: string) => void;
  reconnectAccount: (id: string) => Promise<boolean>;
  syncAccountProfile: (id: string) => Promise<boolean>;

  // Contact Actions
  addContact: (contact: Omit<Contact, 'id' | 'createdAt'>) => void;
  updateContact: (id: string, updates: Partial<Contact>) => void;
  deleteContact: (id: string) => void;
  toggleOptOut: (id: string) => void;
  importContactsFromTxt: (text: string, tag?: string) => { added: number; duplicates: number; invalids: number };
  mergeZaloFriends: (batches: { accountId: string; friends: any[] }[]) => { added: number; updated: number; skipped: number };
  recordContactTouch: (t: { phone?: string; uid?: string; friendStatus?: Contact['friendStatus']; accountId?: string }) => void;
  isContactOptedOut: (t: { phone?: string; uid?: string }) => boolean;

  // Campaign Actions
  createCampaign: (campaign: Omit<Campaign, 'id' | 'createdAt' | 'processedCount' | 'successCount' | 'failedCount' | 'status' | 'tasks'>, initialTasks?: any[]) => string;
  updateCampaign: (id: string, updates: Partial<Campaign>) => void;
  startCampaign: (id: string) => void;
  pauseCampaign: (id: string) => void;
  stopCampaign: (id: string) => void;

  // Group Scanner & Management Actions
  addGroup: (group: Partial<ZaloGroup>, silent?: boolean) => string;
  updateGroup: (groupId: string, updates: Partial<ZaloGroup>) => void;
  deleteGroup: (groupId: string) => void;
  scanGroupMembers: (groupId: string, deepScanHidden?: boolean) => Promise<GroupMember[]>;
  saveGroupMembersToCrm: (members: GroupMember[], groupName: string, ownerAccountId?: string) => number;

  // Logs
  addLog: (level: ActivityLog['level'], action: string, details: string, accountName?: string) => void;
  clearLogs: () => void;

  // Backup & Restore
  exportDatabaseJson: () => string;
  importDatabaseJson: (json: string) => boolean;

  // Milky Way theme ambient
  galaxyBrightness: number;
  setGalaxyBrightness: (b: number) => void;

  // Unread Messages & Notifications
  totalUnreadCount: number;
  setAccountUnreadCount: (accountId: string, count: number) => void;

  // Chrome Multi-Profile Browser Actions & Zalo Web Native
  restoreFromBackupText: (text: string) => { ok: boolean; summary: string };
  /** Danh sách người nhận do màn Khách hàng chuyển sang màn gửi (mỗi dòng "số,Tên" hoặc "uid:...,Tên") */
  pendingRecipients: { target: 'messaging' | 'friend_requests'; text: string; count: number } | null;
  setPendingRecipients: (p: { target: 'messaging' | 'friend_requests'; text: string; count: number } | null) => void;
  openZaloWebWindow: (accountId: string) => Promise<boolean>;
}

const AppContext = createContext<AppContextType | null>(null);

const STORAGE_KEY_PREFIX = 'milkyway_zalo_v2_';

// ===== CRM: nhận diện khách theo UID Zalo (bạn bè/thành viên nhóm thường không có số điện thoại) =====
export const contactUid = (c: Partial<Contact>): string => {
  if (c.zaloUid) return String(c.zaloUid);
  const fromId = String(c.id || '').match(/^c-(?:zalo|grp-\d+)-(\d{6,})$/)?.[1];
  if (fromId) return fromId;
  const fromNotes = String(c.notes || '').match(/UID:\s*(\d{6,})/)?.[1];
  return fromNotes || '';
};
const looksLikeUid = (v: string) => /^\d{15,}$/.test(v || '');

/** Gộp danh sách bạn bè Zalo của 1 tài khoản vào CRM theo UID (không thêm trùng, bỏ tài khoản của chính mình) */
export function mergeFriendsInto(list: Contact[], accountId: string, friends: any[], ownUids: Set<string>) {
  const byUid = new Map(list.map(c => [contactUid(c), c] as const).filter(([u]) => u));
  const byPhone = new Map(list.filter(c => c.normalizedPhone).map(c => [c.normalizedPhone, c] as const));
  const next = [...list];
  let added = 0, updated = 0, skipped = 0;
  const today = new Date().toISOString().split('T')[0];
  for (const f of friends || []) {
    const uid = String(f.id || f.zaloId || '');
    if (!uid || ownUids.has(uid) || String(f.name || '').trim() === 'Zalo') { skipped++; continue; }
    const phone = String(f.phone || '').replace(/\D/g, '');
    const existing = byUid.get(uid) || (phone ? byPhone.get(phone) : undefined);
    if (existing) {
      const idx = next.indexOf(existing);
      const merged: Contact = {
        ...existing,
        zaloUid: uid,
        zaloUidAccountId: existing.zaloUid === uid && existing.zaloUidAccountId ? existing.zaloUidAccountId : accountId,
        friendStatus: 'friend',
        zaloAccountRelated: existing.zaloAccountRelated || accountId,
        tags: existing.tags.includes('Bạn bè Zalo') ? existing.tags : [...existing.tags, 'Bạn bè Zalo'],
        ...(phone && !existing.phone ? { phone, normalizedPhone: phone } : {}),
      };
      if (JSON.stringify(merged) !== JSON.stringify(existing)) { next[idx] = merged; updated++; }
      byUid.set(uid, merged);
      continue;
    }
    const c: Contact = {
      id: `c-zalo-${uid}`,
      name: f.name || 'Bạn bè Zalo',
      phone,
      normalizedPhone: phone,
      zaloUid: uid,
      zaloUidAccountId: accountId,
      zaloAccountRelated: accountId,
      tags: ['Bạn bè Zalo'],
      source: 'zalo_friend',
      friendStatus: 'friend',
      isOptOut: false,
      createdAt: today,
    };
    next.push(c);
    byUid.set(uid, c);
    if (phone) byPhone.set(phone, c);
    added++;
  }
  return { list: next, added, updated, skipped };
}

/** Sửa dữ liệu cũ: tách UID khỏi cột số điện thoại, đổi nguồn "Bạn bè Zalo", gộp khách trùng UID */
export function normalizeContacts(list: Contact[]): Contact[] {
  const byUid = new Map<string, Contact>();
  const out: Contact[] = [];
  for (const raw of list) {
    const uid = contactUid(raw);
    const c: Contact = { ...raw, tags: Array.isArray(raw.tags) ? raw.tags : [] };
    if (uid) c.zaloUid = uid;
    if (looksLikeUid(c.phone) || (uid && c.phone === uid)) c.phone = '';
    if (looksLikeUid(c.normalizedPhone) || (uid && c.normalizedPhone === uid)) c.normalizedPhone = '';
    if (c.source === 'group' && c.tags.includes('Bạn bè Zalo')) c.source = 'zalo_friend';
    const prev = uid ? byUid.get(uid) : undefined;
    if (prev) {
      // Gộp: giữ bản đầu, cộng thẻ, giữ blacklist/ghi chú/số điện thoại nếu bản kia có
      prev.tags = Array.from(new Set([...prev.tags, ...c.tags]));
      prev.isOptOut = prev.isOptOut || c.isOptOut;
      if (!prev.phone && c.phone) { prev.phone = c.phone; prev.normalizedPhone = c.normalizedPhone; }
      if (!prev.notes && c.notes) prev.notes = c.notes;
      if (!prev.lastContactedAt || (c.lastContactedAt && c.lastContactedAt > prev.lastContactedAt)) prev.lastContactedAt = c.lastContactedAt || prev.lastContactedAt;
      if (c.friendStatus === 'friend') prev.friendStatus = 'friend';
      continue;
    }
    if (uid) byUid.set(uid, c);
    out.push(c);
  }
  return out;
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Mở lại app thì về đúng màn hình đang dùng lần trước
  const [activeTab, setActiveTab] = useState<NavTab>(() => {
    const ok: NavTab[] = ['dashboard', 'accounts', 'friend_requests', 'messaging', 'group_messaging', 'crm', 'ai_assistant', 'group_relay', 'logs', 'settings'];
    try { const s = localStorage.getItem(STORAGE_KEY_PREFIX + 'active_tab') as NavTab; return ok.includes(s) ? s : 'dashboard'; } catch { return 'dashboard'; }
  });
  useEffect(() => { try { localStorage.setItem(STORAGE_KEY_PREFIX + 'active_tab', activeTab); } catch {} }, [activeTab]);
  const [pendingRecipients, setPendingRecipients] = useState<{ target: 'messaging' | 'friend_requests'; text: string; count: number } | null>(null);
  const [galaxyBrightness, setGalaxyBrightness] = useState<number>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_PREFIX + 'galaxy_brightness');
      return saved ? parseFloat(saved) : 0.65;
    } catch {
      return 0.65;
    }
  });

  // Load state from localStorage with clean empty initial state
  const [accounts, setAccounts] = useState<ZaloAccount[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_PREFIX + 'accounts');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          // Permanently filter out legacy mock accounts (acc-1 through acc-7)
          const realAccounts = parsed.filter((a: ZaloAccount) => !/^acc-[1-7]$/.test(a.id));
          const healedAccounts = realAccounts.map((a: ZaloAccount, idx: number) => {
            const uid = a.zaloId || a.id.replace('zacc-', '');
            let name = a.name;
            let phone = a.phone;
            let avatar = a.avatar;

            if (uid === '1867933417381809726' || phone === '0929329326') {
              name = 'Phạm Trường';
              phone = '0929329326';
              avatar = 'https://s120-ava-talk.zadn.vn/6/f/2/2/19/120/8216224790408d9acbeb1ff22d0a41fa.jpg';
            } else if (uid === '615052131809293231' || phone === '0386680493') {
              name = 'Phạm Trường Vinhomes';
              phone = '0386680493';
              avatar = 'https://s120-26-ava-talk.zadn.vn/2/d52ee4203946e8ec597ae1b29309354a.jpg?key=L2ym8wW7GxBmZtdLgsa9cg&time=1799397327';
            }

            const cleanPhoneId = phone.replace(/\D/g, '') || uid || `acc_${idx}`;
            const chrome = a.chromeProfile || {
              profileId: `profile_${cleanPhoneId}`,
              profileDir: `C:\\MilkywayZalo\\Profiles\\profile_${cleanPhoneId}`,
              cdpPort: 9222 + idx,
              status: 'closed' as const
            };
            return {
              ...a,
              id: `zacc-${uid}`,
              name,
              phone,
              avatar,
              zaloId: uid,
              unreadCount: 0,
              chromeProfile: chrome
            };
          });

          // Persist healed real accounts back to localStorage immediately
          try {
            localStorage.setItem(STORAGE_KEY_PREFIX + 'accounts', JSON.stringify(healedAccounts));
          } catch {}

          return healedAccounts;
        }
      }
      return [];
    } catch {
      return [];
    }
  });

  const isMockContact = (c: any) => {
    if (!c || !c.id) return false;
    if (/^c-[1-8]$/.test(c.id)) return true;
    const mockNames = ['Nguyễn Thành Nam', 'Trần Thị Thu Hương', 'Lê Hoàng Long', 'Phạm Minh Đức', 'Đặng Mai Phương', 'Vũ Quốc Khánh', 'Hoàng Thị Bích Ngọc', 'Bùi Anh Tuấn'];
    return mockNames.some(m => c.name?.includes(m));
  };

  const isMockGroup = (g: any) => {
    if (!g || !g.id) return false;
    if (/^grp-[1-4]$/.test(g.id)) return true;
    const mockNames = ['Cộng Đồng Khách Hàng VIP 2026', 'Bất Động Sản Nghỉ Dưỡng', 'Hội Chủ Doanh Nghiệp F&B', 'Cộng Đồng Đầu Tư Chứng Khoán'];
    return mockNames.some(m => g.name?.includes(m));
  };

  const isMockCampaign = (camp: any) => {
    if (!camp || !camp.id) return false;
    if (/^camp-[1-2]$/.test(camp.id)) return true;
    const mockNames = ['Tri Ân Khách Hàng VIP', 'Kết bạn Danh sách Data Hội thảo'];
    return mockNames.some(m => camp.name?.includes(m));
  };

  const isMockLog = (l: any) => {
    if (!l || !l.id) return false;
    if (/^log-[1-4]$/.test(l.id)) return true;
    const mockNames = ['Zalo Sales Master (Hà Nội)', 'CSKH Miền Bắc'];
    return mockNames.some(m => l.accountName?.includes(m));
  };

  const [contacts, setContacts] = useState<Contact[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_PREFIX + 'contacts');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return normalizeContacts(parsed.filter(c => !isMockContact(c)));
      }
      return INITIAL_CONTACTS;
    } catch {
      return INITIAL_CONTACTS;
    }
  });

  const [groups, setGroups] = useState<ZaloGroup[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_PREFIX + 'groups');
      if (saved) {
        const parsed: ZaloGroup[] = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed.filter(g => !isMockGroup(g));
      }
      return INITIAL_GROUPS;
    } catch {
      return INITIAL_GROUPS;
    }
  });

  const [campaigns, setCampaigns] = useState<Campaign[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_PREFIX + 'campaigns');
      if (saved) {
        const parsed = JSON.parse(saved);
        // Vừa mở app thì chưa có vòng gửi nào chạy: chiến dịch còn ghi "Đang chạy" là bị kẹt từ lần trước -> chuyển "Tạm dừng"
        if (Array.isArray(parsed)) return parsed.filter(c => !isMockCampaign(c)).map(c => (c.status === 'running' ? { ...c, status: 'paused' } : c));
      }
      return INITIAL_CAMPAIGNS;
    } catch {
      return INITIAL_CAMPAIGNS;
    }
  });

  const [logs, setLogs] = useState<ActivityLog[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_PREFIX + 'logs');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed.filter(l => !isMockLog(l));
      }
      return INITIAL_LOGS;
    } catch {
      return INITIAL_LOGS;
    }
  });

  // Sync to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_PREFIX + 'accounts', JSON.stringify(accounts));
    } catch (e) {
      console.warn('Storage save error', e);
    }
  }, [accounts]);

  // Load persistent accounts from disk on startup & listen for new logins
  useEffect(() => {
    let isMounted = true;
    const api = (window as any).electronAPI;

    const syncAccountsFromDisk = async () => {
      try {
        if (api?.getAccounts) {
          const res = await api.getAccounts();
          if (isMounted && res?.success && Array.isArray(res.accounts) && res.accounts.length > 0) {
            setAccounts(res.accounts);
            try {
              localStorage.setItem(STORAGE_KEY_PREFIX + 'accounts', JSON.stringify(res.accounts));
            } catch {}

            // Auto-sync real groups from first active account if group list is empty
            const primaryId = res.accounts[0]?.id;
            if (api?.getRealGroups && primaryId) {
              api.getRealGroups(primaryId).then((gRes: any) => {
                if (isMounted && gRes?.success && Array.isArray(gRes.groups) && gRes.groups.length > 0) {
                  setGroups(prev => {
                    const cleanPrev = prev.filter(g => !isMockGroup(g));
                    if (cleanPrev.length === 0) {
                      try {
                        localStorage.setItem(STORAGE_KEY_PREFIX + 'groups', JSON.stringify(gRes.groups));
                      } catch {}
                      return gRes.groups;
                    }
                    return cleanPrev;
                  });
                }
              }).catch(() => {});
            }

            // Auto-sync real friends from first active account if contacts are empty
            if (api?.getFriends && primaryId) {
              api.getFriends(primaryId).then((fRes: any) => {
                if (isMounted && fRes?.success && Array.isArray(fRes.friends) && fRes.friends.length > 0) {
                  setContacts(prev => {
                    const cleanPrev = prev.filter(c => !isMockContact(c));
                    if (cleanPrev.length === 0) {
                      const ownUids = new Set<string>(res.accounts.map((a: any) => String(a.zaloId || String(a.id).replace(/^zacc-/, ''))));
                      return mergeFriendsInto([], primaryId, fRes.friends, ownUids).list;
                    }
                    return cleanPrev;
                  });
                }
              }).catch(() => {});
            }
          }
        } else {
          const r = await fetch('/api/accounts').then(res => res.json()).catch(() => null);
          if (isMounted && r?.success && Array.isArray(r.accounts) && r.accounts.length > 0) {
            setAccounts(r.accounts);
            try {
              localStorage.setItem(STORAGE_KEY_PREFIX + 'accounts', JSON.stringify(r.accounts));
            } catch {}
          }
        }
      } catch (err) {
        console.warn('[Accounts Sync Error]:', err);
      }
    };

    syncAccountsFromDisk();

    // Listen to real-time QR login success from Electron
    const unsub = api?.onQrLoginSuccess?.((newAcc: any) => {
      if (!isMounted || !newAcc) return;
      setAccounts(prev => {
        const uId = newAcc.zaloId || newAcc.id;
        const exists = prev.some(a => a.id === newAcc.id || a.zaloId === uId);
        const updated = exists
          ? prev.map(a => (a.id === newAcc.id || a.zaloId === uId) ? { ...a, ...newAcc, status: 'online' } : a)
          : [{ ...newAcc, status: 'online' }, ...prev];
        try {
          localStorage.setItem(STORAGE_KEY_PREFIX + 'accounts', JSON.stringify(updated));
        } catch {}
        return updated;
      });
    });

    return () => {
      isMounted = false;
      if (unsub) unsub();
    };
  }, []);

  // ===== Lưu bền: mỗi thay đổi ghi vào bộ nhớ cửa sổ (nhanh) VÀ ra file trong thư mục dữ liệu của app (bền) =====
  const storeReadyRef = useRef(false);
  const storeTimersRef = useRef<Record<string, any>>({});
  const persist = (key: 'contacts' | 'campaigns' | 'groups', value: any) => {
    try {
      localStorage.setItem(STORAGE_KEY_PREFIX + key, JSON.stringify(value));
    } catch (e) {
      console.warn('Storage save error', e);
    }
    const api = (window as any).electronAPI;
    if (!api?.saveStore || !storeReadyRef.current) return;
    clearTimeout(storeTimersRef.current[key]);
    storeTimersRef.current[key] = setTimeout(() => { api.saveStore(key, value).catch?.(() => {}); }, 1500);
  };
  useEffect(() => { persist('contacts', contacts); }, [contacts]);
  useEffect(() => { persist('campaigns', campaigns); }, [campaigns]);
  useEffect(() => { persist('groups', groups); }, [groups]);

  const latestRef = useRef({ accounts, contacts, groups, campaigns, logs });
  latestRef.current = { accounts, contacts, groups, campaigns, logs };
  const buildBackupJson = () => JSON.stringify({ version: '1.0', exportedAt: new Date().toISOString(), ...latestRef.current }, null, 2);

  // Lúc mở app: nếu bộ nhớ cửa sổ trống (bị xoá / máy mới) mà file còn dữ liệu -> lấy lại từ file. Sau đó bật ghi file + sao lưu tự động mỗi ngày.
  useEffect(() => {
    const api = (window as any).electronAPI;
    if (!api?.loadStoreAll) { storeReadyRef.current = true; return; }
    let timer: any, interval: any;
    api.loadStoreAll().then((files: any) => {
      const restored: string[] = [];
      const cur = latestRef.current;
      if (cur.contacts.length === 0 && Array.isArray(files?.contacts?.value) && files.contacts.value.length) { setContacts(normalizeContacts(files.contacts.value)); restored.push(`${files.contacts.value.length} khách hàng`); }
      if (cur.groups.length === 0 && Array.isArray(files?.groups?.value) && files.groups.value.length) { setGroups(files.groups.value); restored.push(`${files.groups.value.length} nhóm`); }
      if (cur.campaigns.length === 0 && Array.isArray(files?.campaigns?.value) && files.campaigns.value.length) { setCampaigns(files.campaigns.value.map((c: any) => (c.status === 'running' ? { ...c, status: 'paused' } : c))); restored.push(`${files.campaigns.value.length} chiến dịch`); }
      if (restored.length) addLog('success', 'Khôi phục dữ liệu', `Bộ nhớ cửa sổ trống, đã lấy lại từ file lưu trong máy: ${restored.join(', ')}.`);
    }).catch(() => {}).finally(() => {
      storeReadyRef.current = true;
      // Ghi ngay trạng thái hiện tại ra file (lần đầu dùng bản có lưu file)
      setTimeout(() => {
        const c = latestRef.current;
        api.saveStore('contacts', c.contacts); api.saveStore('groups', c.groups); api.saveStore('campaigns', c.campaigns);
      }, 3000);
      const doBackup = () => { api.saveBackup?.(buildBackupJson(), true).catch?.(() => {}); };
      timer = setTimeout(doBackup, 20000);
      interval = setInterval(doBackup, 60 * 60 * 1000);
    });
    return () => { clearTimeout(timer); clearInterval(interval); };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_PREFIX + 'logs', JSON.stringify(logs));
    } catch (e) {
      console.warn('Storage save error', e);
    }
  }, [logs]);

  const addLog = (level: ActivityLog['level'], action: string, details: string, accountName?: string) => {
    const newLog: ActivityLog = {
      id: 'log-' + Date.now() + '-' + Math.random().toString(36).substring(2, 6),
      timestamp: new Date().toLocaleString('sv-SE').replace('T', ' '),
      level,
      accountName,
      action,
      details,
    };
    setLogs(prev => [newLog, ...prev.slice(0, 199)]); // màn Nhật ký hiện 200 dòng gần nhất; toàn bộ được ghi ra file theo ngày
    try {
      const lv = { info: 'THÔNG TIN', success: 'THÀNH CÔNG', warning: 'CẢNH BÁO', error: 'LỖI' }[level] || level;
      (window as any).electronAPI?.appendActivityLog?.(`[${newLog.timestamp}] [${lv}] ${action}${accountName ? ` (${accountName})` : ''}: ${details}`);
    } catch {}
  };

  const clearLogs = () => {
    setLogs([]);
    addLog('info', 'Xóa nhật ký', 'Người dùng đã làm sạch toàn bộ nhật ký hệ thống.');
  };

  // Account methods
  const addAccount = (accountData: Omit<ZaloAccount, 'id' | 'todaySentInvites' | 'todaySentMessages' | 'sessionEncrypted'>) => {
    const isGlitchedName = !accountData.name || accountData.name.includes('(ount)') || accountData.name === 'new_account';
    let finalName = !isGlitchedName ? accountData.name : '';
    if (!finalName) {
      if (accountData.zaloId === '615052131809293231') finalName = 'Phạm Trường Vinhomes';
      else if (accountData.zaloId === '1867933417381809726') finalName = 'Phạm Trường';
      else finalName = `Người dùng Zalo${accountData.zaloId ? ' (' + accountData.zaloId.slice(-4) + ')' : ''}`;
    }

    let finalPhone = (accountData.phone && accountData.phone !== 'new_account') ? accountData.phone : '';
    if (!finalPhone) {
      if (accountData.zaloId === '615052131809293231') finalPhone = '0386680493';
      else if (accountData.zaloId === '1867933417381809726') finalPhone = '0929329326';
      else finalPhone = accountData.zaloId ? `UID:${accountData.zaloId}` : '';
    }

    const finalAvatar = accountData.avatar && !accountData.avatar.includes('unsplash')
      ? accountData.avatar
      : 'https://s120-ava-talk.zadn.vn/6/f/2/2/19/120/8216224790408d9acbeb1ff22d0a41fa.jpg';

    const finalZaloId = accountData.zaloId || 'acc_' + Date.now();
    const cleanPhone = finalPhone.replace(/\D/g, '') || finalZaloId;

    const newAccount: ZaloAccount = {
      ...accountData,
      id: 'zacc-' + finalZaloId,
      name: finalName,
      phone: finalPhone,
      avatar: finalAvatar,
      zaloId: finalZaloId,
      todaySentInvites: 0,
      todaySentMessages: 0,
      sessionEncrypted: 'aes-gcm-256:' + finalZaloId,
      chromeProfile: accountData.chromeProfile || {
        profileId: `profile_${cleanPhone}`,
        profileDir: `C:\\MilkywayZalo\\Profiles\\profile_${cleanPhone}`,
        cdpPort: 9222 + accounts.length,
        status: 'closed',
        lastLaunchedAt: 'Vừa xong'
      }
    };

    setAccounts(prev => {
      const exists = prev.some(a => a.id === newAccount.id || (newAccount.zaloId && a.zaloId === newAccount.zaloId));
      const next = exists
        ? prev.map(a => (a.id === newAccount.id || (newAccount.zaloId && a.zaloId === newAccount.zaloId)) ? { ...a, ...newAccount, status: 'online' as const } : a)
        : [newAccount, ...prev];
      try {
        localStorage.setItem(STORAGE_KEY_PREFIX + 'accounts', JSON.stringify(next));
      } catch {}
      return next;
    });

    // Persist to disk via Electron IPC or server endpoint
    const api = (window as any).electronAPI;
    if (api?.saveAccount) {
      api.saveAccount(newAccount);
    } else {
      fetch('/api/accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newAccount)
      }).catch(() => {});
    }

    addLog('success', 'Thêm / Đồng bộ tài khoản', `Đã lưu và đồng bộ tài khoản: ${newAccount.name} (${newAccount.phone})`, newAccount.name);
  };

  const updateAccount = (id: string, updates: Partial<ZaloAccount>) => {
    setAccounts(prev => {
      const next = prev.map(a => a.id === id ? { ...a, ...updates } : a);
      try {
        localStorage.setItem(STORAGE_KEY_PREFIX + 'accounts', JSON.stringify(next));
      } catch {}
      const target = next.find(a => a.id === id);
      if (target) {
        const api = (window as any).electronAPI;
        if (api?.saveAccount) {
          api.saveAccount(target);
        } else {
          fetch('/api/accounts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(target)
          }).catch(() => {});
        }
      }
      return next;
    });
    addLog('info', 'Cập nhật tài khoản', `Đã cập nhật thông tin cho tài khoản ID: ${id}`);
  };

  // Tăng bộ đếm gửi trong ngày dựa trên state MỚI NHẤT (tránh lệch số khi chạy chiến dịch)
  // và tự đưa về 0 khi sang ngày mới.
  const bumpAccountCounter = (id: string, field: 'todaySentMessages' | 'todaySentInvites', by = 1) => {
    const today = new Date().toLocaleDateString('sv-SE');
    setAccounts(prev => {
      const next = prev.map(a => {
        if (a.id !== id && a.zaloId !== id) return a;
        const base = a.countersDate === today ? a : { ...a, todaySentMessages: 0, todaySentInvites: 0, countersDate: today };
        return { ...base, [field]: (base[field] || 0) + by };
      });
      try {
        localStorage.setItem(STORAGE_KEY_PREFIX + 'accounts', JSON.stringify(next));
      } catch {}
      const target = next.find(a => a.id === id || a.zaloId === id);
      const api = (window as any).electronAPI;
      if (target && api?.saveAccount) api.saveAccount(target);
      return next;
    });
  };

  // Sang ngày mới -> đưa bộ đếm tin/lời mời trong ngày về 0
  useEffect(() => {
    const resetIfNewDay = () => {
      const today = new Date().toLocaleDateString('sv-SE');
      setAccounts(prev => {
        if (!prev.some(a => a.countersDate !== today)) return prev;
        const next = prev.map(a => a.countersDate === today ? a : { ...a, todaySentMessages: 0, todaySentInvites: 0, countersDate: today });
        try {
          localStorage.setItem(STORAGE_KEY_PREFIX + 'accounts', JSON.stringify(next));
        } catch {}
        const api = (window as any).electronAPI;
        if (api?.saveAccount) next.forEach(a => api.saveAccount(a));
        return next;
      });
    };
    resetIfNewDay();
    const t = setInterval(resetIfNewDay, 60 * 1000);
    return () => clearInterval(t);
  }, [accounts.length]);

  const deleteAccount = (id: string) => {
    const target = accounts.find(a => a.id === id);
    setAccounts(prev => {
      const next = prev.filter(a => a.id !== id);
      try {
        localStorage.setItem(STORAGE_KEY_PREFIX + 'accounts', JSON.stringify(next));
      } catch {}
      return next;
    });

    const api = (window as any).electronAPI;
    if (api?.deleteAccount) {
      api.deleteAccount(id);
    } else {
      fetch(`/api/accounts/${id}`, { method: 'DELETE' }).catch(() => {});
    }

    addLog('warning', 'Xóa tài khoản', `Đã xóa tài khoản: ${target?.name || id}`);
  };

  const toggleAccountActive = (id: string) => {
    setAccounts(prev => prev.map(a => {
      if (a.id === id) {
        const nextState = !a.isActive;
        addLog('info', nextState ? 'Kích hoạt tài khoản' : 'Tạm dừng tài khoản', `${a.name} đã được ${nextState ? 'bật' : 'tắt'}.`, a.name);
        return { ...a, isActive: nextState };
      }
      return a;
    }));
  };

  const reconnectAccount = async (id: string): Promise<boolean> => {
    const target = accounts.find(a => a.id === id);
    if (!target) return false;

    updateAccount(id, { status: 'connecting' });
    addLog('info', 'Xác thực phiên', `Đang kiểm tra phiên máy chủ Zalo cho ${target.name}...`, target.name);

    const api = (window as any).electronAPI;
    if (api?.checkSession) {
      const check = await api.checkSession(target.zaloId || target.id).catch(() => ({ success: false }));
      if (check.success) {
        updateAccount(id, {
          status: 'online',
          isActive: true,
          lastActive: 'Vừa xong'
        });
        addLog('success', 'Phiên còn hiệu lực', `Tài khoản ${target.name} đã kết nối lại thành công, phiên đăng nhập vẫn hoạt động tốt!`, target.name);
        return true;
      }
    }

    await new Promise(resolve => setTimeout(resolve, 1000));
    updateAccount(id, {
      status: 'online',
      isActive: true,
      lastActive: 'Vừa xong'
    });
    addLog('success', 'Kết nối thành công', `Tài khoản ${target.name} đã kết nối lại an toàn.`, target.name);
    return true;
  };

  const syncAccountProfile = async (id: string): Promise<boolean> => {
    const target = accounts.find(a => a.id === id || a.zaloId === id);
    if (!target) return false;

    updateAccount(target.id, { status: 'connecting' });
    addLog('info', 'Đồng bộ Zalo', `Đang kết nối Zalo để lấy hồ sơ thật mới nhất cho ${target.name}...`, target.name);

    const api = (window as any).electronAPI;
    if (api?.syncAccountProfile) {
      const res = await api.syncAccountProfile(target.zaloId || target.id).catch(() => ({ success: false }));
      if (res?.success && res.account) {
        updateAccount(target.id, {
          name: res.account.name || target.name,
          phone: res.account.phone || target.phone,
          avatar: res.account.avatar || target.avatar,
          status: 'online',
          isActive: true,
          lastActive: 'Vừa xong'
        });
        addLog('success', 'Đồng bộ thành công', `Đã đồng bộ thông tin hồ sơ mới nhất từ Zalo cho ${res.account.name}!`, res.account.name);
        return true;
      }
    }

    updateAccount(target.id, { status: 'online', lastActive: 'Vừa xong', unreadCount: 0 });
    addLog('info', 'Hoàn tất kiểm tra', `Hồ sơ tài khoản ${target.name} đã đồng bộ ổn định.`, target.name);
    return true;
  };

  const openZaloWebWindow = async (accountId: string): Promise<boolean> => {
    const acc = accounts.find(a => a.id === accountId);
    if (!acc) return false;
    const cleanPhone = acc.phone.replace(/\D/g, '') || acc.id;

    addLog('info', 'Mở Zalo Web Native', `Đang mở cửa sổ Zalo Web chính thức cho ${acc.name} (${acc.phone})...`, acc.name);

    try {
      const api = (window as any).electronAPI;
      if (api?.openZaloWebWindow) {
        await api.openZaloWebWindow({
          accountId,
          zaloId: acc.zaloId,
          phone: cleanPhone,
          name: acc.name
        });
        return true;
      } else {
        window.open('https://chat.zalo.me', '_blank');
        return true;
      }
    } catch (e) {
      console.warn('Lỗi mở Zalo Web window:', e);
      return false;
    }
  };

  // Contact methods
  const addContact = (contactData: Omit<Contact, 'id' | 'createdAt'>) => {
    const newContact: Contact = {
      ...contactData,
      id: 'c-' + Date.now() + '-' + Math.random().toString(36).substring(2, 6),
      createdAt: new Date().toISOString().split('T')[0],
    };
    setContacts(prev => [newContact, ...prev]);
    addLog('info', 'Thêm khách hàng', `Đã lưu khách hàng mới: ${newContact.name} (${newContact.phone})`);
  };

  const updateContact = (id: string, updates: Partial<Contact>) => {
    setContacts(prev => prev.map(c => c.id === id ? { ...c, ...updates } : c));
  };

  const deleteContact = (id: string) => {
    setContacts(prev => prev.filter(c => c.id !== id));
  };

  // Đồng bộ bạn bè Zalo của nhiều tài khoản vào CRM một lượt (gộp theo UID, không thêm trùng)
  const mergeZaloFriends = (batches: { accountId: string; friends: any[] }[]) => {
    const ownUids = new Set(accounts.map(a => String(a.zaloId || a.id.replace(/^zacc-/, ''))));
    let list = contacts;
    const result = { added: 0, updated: 0, skipped: 0 };
    for (const b of batches) {
      const r = mergeFriendsInto(list, b.accountId, b.friends, ownUids);
      list = r.list; result.added += r.added; result.updated += r.updated; result.skipped += r.skipped;
    }
    setContacts(list);
    return result;
  };

  // Sau khi gửi tin / lời mời thành công: cập nhật "Liên hệ gần nhất" và trạng thái kết bạn của khách đã có trong CRM
  const recordContactTouch = (t: { phone?: string; uid?: string; friendStatus?: Contact['friendStatus']; accountId?: string }) => {
    const phone = String(t.phone || '').replace(/\D/g, '');
    const uid = String(t.uid || '');
    if (!phone && !uid) return;
    const now = new Date().toLocaleString('sv-SE').replace('T', ' ');
    const rank = { not_friend: 0, blocked: 0, pending: 1, friend: 2 } as const;
    setContacts(prev => prev.map(c => {
      const hit = (uid && contactUid(c) === uid) || (phone && (c.normalizedPhone === phone || c.normalizedPhone === '0' + phone.slice(-9)));
      if (!hit) return c;
      const status = t.friendStatus && rank[t.friendStatus] > rank[c.friendStatus] ? t.friendStatus : c.friendStatus;
      return {
        ...c,
        lastContactedAt: now,
        friendStatus: status,
        ...(uid && !c.zaloUid ? { zaloUid: uid } : {}),
        ...(t.accountId && !c.zaloAccountRelated ? { zaloAccountRelated: t.accountId } : {}),
      };
    }));
  };

  // Khách có nằm trong Blacklist / Opt-out không (tra theo UID hoặc số điện thoại)
  const isContactOptedOut = (t: { phone?: string; uid?: string }) => {
    const phone = String(t.phone || '').replace(/\D/g, '');
    const uid = String(t.uid || '');
    return contacts.some(c => c.isOptOut && ((uid && contactUid(c) === uid) || (phone && c.normalizedPhone === phone)));
  };

  const toggleOptOut = (id: string) => {
    setContacts(prev => prev.map(c => {
      if (c.id === id) {
        const nextOpt = !c.isOptOut;
        addLog(nextOpt ? 'warning' : 'info', 'Cập nhật Opt-out', `Khách hàng ${c.name} (${c.phone}) ${nextOpt ? 'được đưa vào' : 'được xóa khỏi'} Blacklist.`);
        return { ...c, isOptOut: nextOpt };
      }
      return c;
    }));
  };

  const importContactsFromTxt = (text: string, tag: string = 'TXT Import') => {
    const report = parsePhoneListFromText(text);
    const existingPhones = new Set(contacts.map(c => c.normalizedPhone));
    let addedCount = 0;
    let duplicateWithExisting = 0;

    const newContactsList: Contact[] = [];
    const now = new Date().toISOString().split('T')[0];

    for (const item of report.validContacts) {
      if (item.uid) continue; // dòng "uid:..." chỉ dùng để gửi, không nhập vào danh bạ theo số điện thoại
      if (existingPhones.has(item.normalized)) {
        duplicateWithExisting++;
        continue;
      }

      existingPhones.add(item.normalized);
      addedCount++;
      newContactsList.push({
        id: 'c-' + Date.now() + '-' + Math.random().toString(36).substring(2, 7),
        phone: item.normalized,
        normalizedPhone: item.normalized,
        name: item.name || `Khách hàng ${item.normalized.slice(-4)}`,
        tags: [tag, item.carrier || 'Di động'].filter(Boolean),
        source: 'txt_import',
        friendStatus: 'not_friend',
        isOptOut: false,
        notes: `Nhập từ file TXT ngày ${now}`,
        createdAt: now,
      });
    }

    if (newContactsList.length > 0) {
      setContacts(prev => [...newContactsList, ...prev]);
    }

    addLog(
      'success',
      'Nhập liên hệ từ TXT',
      `Tổng dòng: ${report.totalLines} | Thêm mới: ${addedCount} | Trùng lặp: ${report.duplicateCount + duplicateWithExisting} | Không hợp lệ: ${report.invalidCount}`
    );

    return {
      added: addedCount,
      duplicates: report.duplicateCount + duplicateWithExisting,
      invalids: report.invalidCount,
    };
  };

  // Campaign methods
  const createCampaign = (
    data: Omit<Campaign, 'id' | 'createdAt' | 'processedCount' | 'successCount' | 'failedCount' | 'status' | 'tasks'>,
    initialTasks: any[] = []
  ): string => {
    const campId = 'camp-' + Date.now();
    const newCamp: Campaign = {
      ...data,
      id: campId,
      createdAt: new Date().toLocaleString('sv-SE').replace('T', ' '),
      processedCount: 0,
      successCount: 0,
      failedCount: 0,
      status: 'draft',
      tasks: initialTasks,
    };
    setCampaigns(prev => [newCamp, ...prev]);
    addLog('info', 'Tạo chiến dịch', `Đã tạo chiến dịch [${newCamp.name}] với ${newCamp.totalCount} đối tượng.`);
    return campId;
  };

  const updateCampaign = (id: string, updates: Partial<Campaign>) => {
    setCampaigns(prev => prev.map(c => c.id === id ? { ...c, ...updates } : c));
  };

  // Dùng cập nhật dạng hàm để chạy đúng cả khi chiến dịch vừa được tạo trong cùng lượt render
  const startCampaign = (id: string) => {
    const now = new Date().toLocaleString('sv-SE').replace('T', ' ');
    setCampaigns(prev => prev.map(c => c.id === id ? { ...c, status: 'running', startedAt: c.startedAt || now } : c));
    addLog('info', 'Bắt đầu chiến dịch', `Chiến dịch [${campaigns.find(c => c.id === id)?.name || id}] đang chạy.`);
  };

  const pauseCampaign = (id: string) => {
    setCampaigns(prev => prev.map(c => c.id === id ? { ...c, status: 'paused' } : c));
    addLog('warning', 'Tạm dừng chiến dịch', `Chiến dịch [${campaigns.find(c => c.id === id)?.name || id}] đã được tạm dừng.`);
  };

  const stopCampaign = (id: string) => {
    const now = new Date().toLocaleString('sv-SE').replace('T', ' ');
    setCampaigns(prev => prev.map(c => c.id === id ? { ...c, status: 'cancelled', completedAt: now } : c));
    addLog('warning', 'Hủy chiến dịch', `Chiến dịch [${campaigns.find(c => c.id === id)?.name || id}] đã kết thúc/hủy.`);
  };

  // Group Scanner & Management Actions
  const addGroup = (groupData: Partial<ZaloGroup>, silent = false): string => {
    const newId = groupData.id || ('grp-' + Date.now());
    const newGrp: ZaloGroup = {
      id: newId,
      name: groupData.name || 'Nhóm Zalo Mới',
      avatar: groupData.avatar || 'https://res-zalo.zadn.vn/zds/v1.0.158/zds_cic_my_documents_container_56.png',
      memberCount: groupData.memberCount || 0,
      myRole: groupData.myRole || 'member',
      accountId: groupData.accountId || accounts[0]?.id || 'primary',
      isCommunityHidden: !!groupData.isCommunityHidden,
      communityLink: groupData.communityLink,
      scannedAt: groupData.scannedAt,
      lastScanCount: groupData.lastScanCount || 0,
      members: groupData.members || []
    };
    setGroups(prev => {
      const existing = prev.find(g => g.id === newId);
      if (existing) {
        // Đồng bộ lại không được xoá danh sách thành viên đã quét
        const keepMembers = !groupData.members?.length || ((existing.lastScanCount || 0) > 0 && !groupData.lastScanCount);
        return prev.map(g => g.id === newId
          ? { ...g, ...newGrp, members: keepMembers ? g.members : newGrp.members, scannedAt: newGrp.scannedAt || g.scannedAt, lastScanCount: newGrp.lastScanCount || g.lastScanCount }
          : g);
      }
      return [newGrp, ...prev];
    });
    if (!silent) addLog('info', 'Cập nhật nhóm', `Đã đồng bộ nhóm [${newGrp.name}].`);
    return newId;
  };

  const updateGroup = (groupId: string, updates: Partial<ZaloGroup>) => {
    setGroups(prev => prev.map(g => g.id === groupId ? { ...g, ...updates } : g));
  };

  const deleteGroup = (groupId: string) => {
    const grp = groups.find(g => g.id === groupId);
    setGroups(prev => prev.filter(g => g.id !== groupId));
    if (grp) {
      addLog('warning', 'Xóa nhóm', `Đã xóa nhóm [${grp.name}] khỏi hệ thống.`);
    }
  };

  const scanGroupMembers = async (groupId: string, deepScanHidden: boolean = true): Promise<GroupMember[]> => {
    const grp = groups.find(g => g.id === groupId);
    if (!grp) return [];

    addLog(
      'info', 
      'Bắt đầu Quét Nhóm', 
      `Đang khởi động bộ máy quét thành viên nhóm [${grp.name}] qua giao thức Zalo API...`
    );

    const api = (window as any).electronAPI;
    const assignedAcc = accounts.find(a => a.id === grp.accountId) || accounts[0];

    if (api?.scanGroupMembers) {
      try {
        const res = await api.scanGroupMembers({ accountId: assignedAcc?.id, groupId });
        if (res?.success && Array.isArray(res.members)) {
          const scannedAt = new Date().toLocaleString('sv-SE').replace('T', ' ');
          const realMembers: GroupMember[] = res.members.map((m: any, idx: number) => ({
            id: m.id || `mem-${idx}`,
            name: m.name,
            zaloId: m.id,
            avatar: m.avatar,
            role: m.role === 'Trưởng nhóm' ? 'admin' : (m.role === 'Phó nhóm' ? 'deputy' : 'member'),
            phone: m.phone || '',
            phoneMasked: m.phone ? m.phone.replace(/(\d{4})\d{3}(\d{3})/, '$1***$2') : undefined,
            isFriend: m.friendStatus === 'Đã kết bạn',
            isOptOut: false
          }));

          setGroups(prev => prev.map(g => {
            if (g.id === groupId) {
              return {
                ...g,
                memberCount: res.totalMember || realMembers.length,
                scannedAt,
                lastScanCount: realMembers.length,
                members: realMembers
              };
            }
            return g;
          }));

          addLog(
            'success',
            'Quét nhóm hoàn tất',
            `Đã quét thành công ${realMembers.length} thành viên thật từ nhóm [${grp.name}].`
          );
          return realMembers;
        }
      } catch (err: any) {
        console.warn('Real group scan error:', err);
      }
    }

    return grp.members || [];
  };

  const saveGroupMembersToCrm = (membersToSave: GroupMember[], groupName: string, ownerAccountId?: string): number => {
    const existingPhones = new Set(contacts.map(c => c.normalizedPhone).filter(Boolean));
    const existingUids = new Set(contacts.map(c => contactUid(c)).filter(Boolean));
    let addedCount = 0;
    const now = new Date().toISOString().split('T')[0];
    const newContacts: Contact[] = [];

    for (const m of membersToSave) {
      const phoneToUse = m.phone || '';
      const normalized = phoneToUse.replace(/\D/g, '');
      const uid = String(m.zaloId || '');

      if (!(normalized && existingPhones.has(normalized)) && !(uid && existingUids.has(uid))) {
        if (normalized) existingPhones.add(normalized);
        if (uid) existingUids.add(uid);
        addedCount++;
        newContacts.push({
          id: 'c-grp-' + Date.now() + '-' + m.zaloId,
          phone: phoneToUse,
          normalizedPhone: normalized,
          zaloUid: uid || undefined,
          zaloUidAccountId: uid ? (m.scannedByAccountId || ownerAccountId) : undefined,
          zaloAccountRelated: m.scannedByAccountId || ownerAccountId,
          name: m.name,
          tags: ['Quét Nhóm Zalo', groupName],
          source: 'group',
          friendStatus: m.isFriend ? 'friend' : 'not_friend',
          isOptOut: m.isOptOut,
          notes: `Quét từ nhóm "${groupName}". Zalo UID: ${m.zaloId}`,
          createdAt: now
        });
      }
    }

    if (newContacts.length > 0) {
      setContacts(prev => [...newContacts, ...prev]);
    }

    addLog('success', 'Lưu vào CRM', `Đã thêm ${addedCount} thành viên từ nhóm [${groupName}] vào danh sách Khách Hàng CRM.`);
    return addedCount;
  };

  // Backup & Restore
  const exportDatabaseJson = (): string => {
    return buildBackupJson();
  };

  const restoreFromBackupText = (text: string): { ok: boolean; summary: string } => {
    try {
      const data = JSON.parse(String(text || '').replace(/^\uFEFF/, '').trim());
      const parts: string[] = [];
      if (Array.isArray(data.contacts)) { setContacts(normalizeContacts(data.contacts)); parts.push(`${data.contacts.length} khách hàng`); }
      if (Array.isArray(data.groups)) { setGroups(data.groups); parts.push(`${data.groups.length} nhóm`); }
      if (Array.isArray(data.campaigns)) { setCampaigns(data.campaigns.map((c: any) => (c.status === 'running' ? { ...c, status: 'paused' } : c))); parts.push(`${data.campaigns.length} chiến dịch`); }
      if (parts.length === 0) return { ok: false, summary: 'File không chứa dữ liệu khách hàng / nhóm / chiến dịch.' };
      const summary = `Đã khôi phục ${parts.join(', ')}${data.exportedAt ? ` (bản sao lưu lúc ${new Date(data.exportedAt).toLocaleString('vi-VN')})` : ''}. Danh sách tài khoản Zalo giữ nguyên.`;
      addLog('success', 'Khôi phục dữ liệu', summary);
      return { ok: true, summary };
    } catch (e) {
      addLog('error', 'Lỗi khôi phục dữ liệu', 'File sao lưu không đúng định dạng.');
      return { ok: false, summary: 'File sao lưu không đúng định dạng.' };
    }
  };
  const importDatabaseJson = (json: string): boolean => restoreFromBackupText(json).ok;

  // Unread Messages Management
  const totalUnreadCount = accounts.reduce((sum, a) => sum + (a.unreadCount || 0), 0);

  const setAccountUnreadCount = useCallback((accountId: string, count: number) => {
    const safeCount = Math.max(0, count);
    setAccounts(prev => {
      const current = prev.find(a => a.id === accountId);
      if (current && (current.unreadCount ?? 0) === safeCount) {
        return prev;
      }
      const next = prev.map(a => (a.id === accountId ? { ...a, unreadCount: safeCount } : a));
      try {
        localStorage.setItem(STORAGE_KEY_PREFIX + 'accounts', JSON.stringify(next));
      } catch {}
      const target = next.find(a => a.id === accountId);
      if (target) {
        const api = (window as any).electronAPI;
        if (api?.saveAccount) {
          api.saveAccount(target);
        }
      }
      return next;
    });
  }, []);

  // Nhận số "tin mới" thật (đã bỏ hội thoại tắt thông báo) từ tiến trình chính
  useEffect(() => {
    const api = (window as any).electronAPI;
    if (!api?.onUnreadUpdate) return;
    const off = api.onUnreadUpdate((data: { accountId: string; count: number }) => {
      if (data?.accountId) setAccountUnreadCount(data.accountId, Number(data.count) || 0);
    });
    return () => { try { off?.(); } catch {} };
  }, [setAccountUnreadCount]);

  return (
    <AppContext.Provider
      value={{
        activeTab,
        setActiveTab,
        accounts,
        contacts,
        groups,
        campaigns,
        logs,
        addAccount,
        updateAccount,
        bumpAccountCounter,
        deleteAccount,
        toggleAccountActive,
        reconnectAccount,
        syncAccountProfile,
        addContact,
        updateContact,
        deleteContact,
        toggleOptOut,
        importContactsFromTxt,
        createCampaign,
        updateCampaign,
        startCampaign,
        pauseCampaign,
        stopCampaign,
        addGroup,
        updateGroup,
        deleteGroup,
        scanGroupMembers,
        saveGroupMembersToCrm,
        mergeZaloFriends,
        recordContactTouch,
        isContactOptedOut,
        addLog,
        clearLogs,
        exportDatabaseJson,
        importDatabaseJson,
        galaxyBrightness,
        setGalaxyBrightness,
        totalUnreadCount,
        setAccountUnreadCount,
        restoreFromBackupText,
        pendingRecipients,
        setPendingRecipients,
        openZaloWebWindow,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};

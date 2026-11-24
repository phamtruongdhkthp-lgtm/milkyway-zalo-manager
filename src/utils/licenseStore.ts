// Trạng thái bản quyền phía giao diện (lấy từ lõi app qua electronAPI)
import { useSyncExternalStore } from 'react';

export interface LicenseInfo {
  uid?: string;
  email?: string;
  name?: string;
  avatar?: string;
  status?: string;
  plan?: string;
  plan_name?: string;
  max_devices?: number;
  max_zalo?: number;
  expires_at?: number | null;
  lock_at?: number | null;
  admin?: boolean;
  min_version?: string | null;
}
export interface LicenseState {
  status: string;            // signed_out | pending | active | expired_grace | expired | locked | device_limit | device_revoked | offline_expired | update_required
  usable: boolean;
  canSend: boolean;
  maxZalo: number;
  info: LicenseInfo | null;
  offline?: boolean;
  message?: string;
  login?: { code: string; url: string; startedAt: number } | null;
  devices?: { device_name: string; last_seen: number }[] | null;
  supportEmail?: string;
  deviceName?: string;
  disabled?: boolean;
}

const api = () => (window as any).electronAPI;
export const licenseSupported = () => !!api()?.licenseGet;

let current: LicenseState | null = null;
const listeners = new Set<() => void>();
const set = (s: LicenseState) => { current = s; listeners.forEach(l => l()); };

let started = false;
function start() {
  if (started || !licenseSupported()) return;
  started = true;
  api().licenseGet().then(set).catch(() => {});
  api().onLicenseChanged?.((s: LicenseState) => set(s));
}

export function useLicense(): LicenseState | null {
  start();
  return useSyncExternalStore(l => { listeners.add(l); return () => listeners.delete(l); }, () => current);
}

/** Đọc nhanh trạng thái hiện tại (ngoài React) */
export const getLicenseNow = () => current;

export const licenseActions = {
  login: async () => set(await api().licenseLogin()),
  cancel: async () => set(await api().licenseCancel()),
  refresh: async () => set(await api().licenseRefresh()),
  logout: async () => set(await api().licenseLogout()),
};

export const fmtDay = (t?: number | null) => {
  if (!t) return '';
  const d = new Date(t);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
};
export const daysLeft = (t?: number | null) => (t ? Math.ceil((t - Date.now()) / 86400000) : 0);

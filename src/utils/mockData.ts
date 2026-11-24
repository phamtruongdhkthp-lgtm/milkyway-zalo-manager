import { ZaloAccount, Contact, Campaign, ZaloGroup, ActivityLog } from '../types';

export const INITIAL_ACCOUNTS: ZaloAccount[] = [];

export const INITIAL_CONTACTS: Contact[] = [];

export const INITIAL_GROUPS: ZaloGroup[] = [];

export const INITIAL_CAMPAIGNS: Campaign[] = [];

export const INITIAL_LOGS: ActivityLog[] = [
  {
    id: 'log-sys-ready',
    timestamp: new Date().toLocaleString('sv-SE').replace('T', ' '),
    level: 'info',
    accountName: 'Hệ thống Zalo',
    action: 'Khởi động ứng dụng',
    details: 'Đã sẵn sàng kết nối và đồng bộ tài khoản Zalo.'
  }
];

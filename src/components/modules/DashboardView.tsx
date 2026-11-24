import React from 'react';
import { Users, Send, UserCheck, Bell, ArrowUpRight, ShieldCheck, UserPlus, MessagesSquare, AlertTriangle } from 'lucide-react';
import { useApp, NavTab } from '../../context/AppContext';
import { Campaign } from '../../types';

// Tổng quan: chỉ hiện số liệu thật của hôm nay (tài khoản, hạn mức, chiến dịch) và lối vào nhanh
export const DashboardView: React.FC = () => {
  const { accounts, contacts, campaigns, setActiveTab, totalUnreadCount } = useApp();

  const today = new Date().toLocaleDateString('sv-SE');
  const usedToday = (a: any, field: 'todaySentMessages' | 'todaySentInvites') =>
    a.countersDate && a.countersDate !== today ? 0 : (a[field] || 0);

  const online = accounts.filter(a => a.status === 'online' && a.isActive);
  const needLogin = accounts.filter(a => a.status !== 'online');
  const msgToday = accounts.reduce((s, a) => s + usedToday(a, 'todaySentMessages'), 0);
  const invToday = accounts.reduce((s, a) => s + usedToday(a, 'todaySentInvites'), 0);
  const optOut = contacts.filter(c => c.isOptOut).length;

  const tabOf = (c: Campaign): NavTab =>
    c.type === 'friend_request' ? 'friend_requests' : c.type === 'txt_message' ? 'messaging' : 'group_messaging';
  const typeLabel = (c: Campaign) =>
    c.type === 'friend_request' ? 'Kết bạn theo danh sách' : c.type === 'txt_message' ? 'Nhắn tin theo danh sách' : 'Gửi cho thành viên nhóm';
  const statusInfo: Record<string, { label: string; cls: string }> = {
    running: { label: 'Đang gửi', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' },
    completed: { label: 'Hoàn tất', cls: 'bg-blue-500/15 text-blue-300 border-blue-500/30' },
    paused: { label: 'Tạm dừng', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
    cancelled: { label: 'Đã dừng', cls: 'bg-slate-800 text-slate-400 border-white/10' },
    draft: { label: 'Nháp', cls: 'bg-slate-800 text-slate-400 border-white/10' },
  };
  const recent = [...campaigns].sort((a, b) => (a.status === 'running' ? -1 : 0) - (b.status === 'running' ? -1 : 0)).slice(0, 5);

  const Bar = ({ used, max }: { used: number; max: number }) => {
    const pct = max > 0 ? Math.min(100, Math.round((used / max) * 100)) : 0;
    return (
      <div className="flex items-center space-x-2">
        <div className="flex-1 h-1.5 rounded-full bg-slate-800 overflow-hidden min-w-[60px]">
          <div className={`h-full ${pct >= 100 ? 'bg-rose-500' : pct >= 80 ? 'bg-amber-400' : 'bg-emerald-400'}`} style={{ width: `${pct}%` }} />
        </div>
        <span className="font-mono text-[11px] text-slate-300 whitespace-nowrap">{used}/{max}</span>
      </div>
    );
  };

  const Kpi = ({ icon: Icon, tone, label, value, sub, onClick }: any) => (
    <button onClick={onClick} className="glass-card rounded-xl p-4 border border-white/10 hover:border-[#D4AF37]/40 transition-all text-left cursor-pointer">
      <div className="flex items-center justify-between text-slate-400 mb-2">
        <span className="text-xs font-medium">{label}</span>
        <div className={`p-2 rounded-lg ${tone}`}><Icon className="w-4 h-4" /></div>
      </div>
      <div className="text-2xl font-black text-white">{value}</div>
      <div className="mt-2 text-[11px] text-slate-400 border-t border-white/5 pt-2">{sub}</div>
    </button>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-white">Tổng quan hôm nay</h2>
          <p className="text-xs text-slate-400 mt-1">Số liệu thật của các tài khoản Zalo đang dùng trong app.</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button onClick={() => setActiveTab('friend_requests')} className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-[#D4AF37] to-amber-600 text-slate-950 font-bold text-xs hover:brightness-110 cursor-pointer flex items-center space-x-2">
            <UserPlus className="w-4 h-4" /><span>Kết bạn tự động</span>
          </button>
          <button onClick={() => setActiveTab('messaging')} className="px-3.5 py-2 rounded-xl bg-slate-900/80 border border-white/15 text-white font-semibold text-xs hover:border-[#D4AF37]/50 cursor-pointer flex items-center space-x-2">
            <Send className="w-4 h-4 text-[#D4AF37]" /><span>Chiến dịch nhắn tin</span>
          </button>
          <button onClick={() => setActiveTab('group_messaging')} className="px-3.5 py-2 rounded-xl bg-slate-900/80 border border-white/15 text-white font-semibold text-xs hover:border-[#D4AF37]/50 cursor-pointer flex items-center space-x-2">
            <MessagesSquare className="w-4 h-4 text-[#D4AF37]" /><span>Quét nhóm</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Kpi icon={Users} tone="bg-blue-500/15 text-blue-400" label="Tài khoản đang kết nối" value={`${online.length}/${accounts.length}`}
          sub={needLogin.length ? <span className="text-amber-300">{needLogin.length} tài khoản cần đăng nhập lại</span> : 'Tất cả đang kết nối'} onClick={() => setActiveTab('accounts')} />
        <Kpi icon={Send} tone="bg-amber-500/15 text-[#D4AF37]" label="Đã gửi hôm nay" value={msgToday + invToday}
          sub={`Tin nhắn: ${msgToday} · Lời mời kết bạn: ${invToday}`} onClick={() => setActiveTab('logs')} />
        <Kpi icon={Bell} tone="bg-rose-500/15 text-rose-400" label="Tin mới chưa đọc" value={totalUnreadCount}
          sub="Không tính hội thoại đã tắt thông báo" onClick={() => setActiveTab('accounts')} />
        <Kpi icon={UserCheck} tone="bg-purple-500/15 text-purple-400" label="Khách hàng" value={contacts.length}
          sub={`Trong blacklist: ${optOut}`} onClick={() => setActiveTab('crm')} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          {/* Hạn mức từng tài khoản */}
          <div className="glass-card rounded-2xl p-5 border border-white/10 space-y-3">
            <h3 className="text-sm font-bold text-white">Hạn mức hôm nay theo tài khoản</h3>
            {accounts.length === 0 ? (
              <div className="text-center py-6 text-slate-400 text-xs">
                Chưa có tài khoản Zalo nào. <button onClick={() => setActiveTab('accounts')} className="text-[#D4AF37] hover:underline cursor-pointer">Thêm tài khoản</button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-slate-300">
                  <thead className="text-[11px] text-slate-400 border-b border-white/10">
                    <tr>
                      <th className="py-2 pr-3 font-medium">Tài khoản</th>
                      <th className="py-2 px-3 font-medium">Trạng thái</th>
                      <th className="py-2 px-3 font-medium">Tin nhắn</th>
                      <th className="py-2 px-3 font-medium">Lời mời kết bạn</th>
                      <th className="py-2 pl-3 font-medium text-right">Tin mới</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {accounts.map(a => (
                      <tr key={a.id}>
                        <td className="py-2 pr-3">
                          <div className="font-semibold text-white">{a.name}</div>
                          <div className="text-[10px] text-slate-500 font-mono">{a.phone || '—'}</div>
                        </td>
                        <td className="py-2 px-3">
                          {a.status === 'online' && a.isActive
                            ? <span className="text-emerald-400">Đang kết nối</span>
                            : a.status === 'online' ? <span className="text-slate-400">Đang tắt</span>
                            : <span className="text-amber-300">Cần đăng nhập lại</span>}
                        </td>
                        <td className="py-2 px-3"><Bar used={usedToday(a, 'todaySentMessages')} max={a.maxDailyMessages || 0} /></td>
                        <td className="py-2 px-3"><Bar used={usedToday(a, 'todaySentInvites')} max={a.maxDailyInvites || 0} /></td>
                        <td className="py-2 pl-3 text-right font-mono">{a.unreadCount || 0}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Chiến dịch */}
          <div className="glass-card rounded-2xl p-5 border border-white/10 space-y-3">
            <h3 className="text-sm font-bold text-white">Chiến dịch gần đây</h3>
            {recent.length === 0 ? (
              <div className="text-center py-6 text-slate-400 text-xs">Chưa có chiến dịch nào.</div>
            ) : (
              <div className="space-y-2.5">
                {recent.map(camp => {
                  const percent = camp.totalCount > 0 ? Math.round((camp.processedCount / camp.totalCount) * 100) : 0;
                  const st = statusInfo[camp.status] || statusInfo.draft;
                  return (
                    <div key={camp.id} className="p-3.5 rounded-xl bg-slate-900/60 border border-white/5 space-y-2">
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center space-x-2">
                            <span className="text-xs font-bold text-white truncate">{camp.name}</span>
                            <span className={`text-[10px] px-2 py-0.5 rounded-full border font-semibold flex-shrink-0 ${st.cls}`}>{st.label}</span>
                          </div>
                          <p className="text-[11px] text-slate-400">{typeLabel(camp)} · {camp.accountIds.length} tài khoản · giãn cách {camp.delaySeconds} giây</p>
                        </div>
                        <button onClick={() => setActiveTab(tabOf(camp))} className="text-[11px] text-[#D4AF37] hover:underline flex items-center space-x-1 flex-shrink-0 cursor-pointer">
                          <span>Mở</span><ArrowUpRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="flex justify-between text-[11px] text-slate-400">
                        <span>Đã xử lý {camp.processedCount}/{camp.totalCount} ({percent}%)</span>
                        <span><span className="text-emerald-400">Thành công {camp.successCount}</span> · <span className="text-rose-400">Thất bại {camp.failedCount}</span></span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
                        <div className="h-full bg-gradient-to-r from-amber-500 via-[#D4AF37] to-emerald-400 transition-all duration-500" style={{ width: `${percent}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Lưu ý gửi an toàn (đúng với cách app đang chạy) */}
        <div className="glass-card rounded-2xl p-5 border border-white/10 space-y-3 h-max">
          <div className="flex items-center space-x-2 text-[#D4AF37]">
            <ShieldCheck className="w-5 h-5" />
            <h3 className="text-sm font-bold text-white">Lưu ý để gửi an toàn</h3>
          </div>
          <div className="space-y-2 text-[11px] text-slate-300 leading-relaxed">
            <p><b className="text-amber-200">Giãn cách:</b> nên từ 25 giây trở lên. App tự cộng trừ ngẫu nhiên khoảng 15% để các lượt gửi không đều tăm tắp.</p>
            <p><b className="text-amber-200">Hạn mức ngày:</b> nên giữ 30–50 lời mời và dưới 150 tin cho mỗi tài khoản. Hết hạn mức app tự chuyển sang tài khoản khác hoặc dừng.</p>
            <p><b className="text-amber-200">Nội dung:</b> dùng biến thể câu chữ kiểu {`{Chào|Xin chào}`} và tên riêng {`{ten_khach_hang}`} để mỗi tin khác nhau.</p>
            <p><b className="text-amber-200">Blacklist:</b> khách trong blacklist không bao giờ nhận tin, lời mời, kể cả khi nằm trong danh sách gửi.</p>
            <p className="flex items-start space-x-1.5 text-slate-400"><AlertTriangle className="w-3.5 h-3.5 text-amber-400 flex-shrink-0 mt-0.5" /><span>Zalo vẫn có thể hạn chế tài khoản gửi quá nhiều cho người lạ. Không có công cụ nào đảm bảo tránh được hoàn toàn.</span></p>
          </div>
        </div>
      </div>
    </div>
  );
};

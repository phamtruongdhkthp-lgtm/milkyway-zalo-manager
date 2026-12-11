/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { CosmicBackground } from './components/layout/CosmicBackground';
import { Navbar } from './components/layout/Navbar';
import { Sidebar } from './components/layout/Sidebar';
import { DashboardView } from './components/modules/DashboardView';
import { AccountManagerView } from './components/modules/AccountManagerView';
import { FriendRequestView } from './components/modules/FriendRequestView';
import { MessagingCampaignView } from './components/modules/MessagingCampaignView';
import { GroupMessagingView } from './components/modules/GroupMessagingView';
import { CustomerCrmView } from './components/modules/CustomerCrmView';
import { AuditLogView } from './components/modules/AuditLogView';
import { SettingsAndPackagingView } from './components/modules/SettingsAndPackagingView';
import { AiAssistantView } from './components/modules/AiAssistantView';
import { GroupRelayView } from './components/modules/GroupRelayView';
import { ChatHost } from './components/ChatHost';
import { GroupWatcher } from './components/GroupWatcher';
import { FloatingProgress } from './components/FloatingProgress';
import { LicenseGate } from './components/LicenseGate';

const MainLayout: React.FC = () => {
  const { activeTab, galaxyBrightness } = useApp();
  const [visited, setVisited] = React.useState<Set<string>>(() => new Set([activeTab]));
  React.useEffect(() => {
    setVisited(prev => (prev.has(activeTab) ? prev : new Set(prev).add(activeTab)));
  }, [activeTab]);
  const mounted = (tab: string) => activeTab === tab || visited.has(tab);

  return (
    <div className="relative min-h-screen flex flex-col bg-[#060814] text-slate-100 overflow-x-hidden selection:bg-[#D4AF37]/30 selection:text-amber-200">
      {/* Animated Milkyway stars background */}
      <CosmicBackground opacity={galaxyBrightness} />

      {/* Top Navigation */}
      <Navbar />

      {/* Body Area */}
      <div className="relative z-10 flex flex-1 h-[calc(100vh-4rem)] overflow-hidden">
        {/* Left Nav Menu */}
        <Sidebar />

        {/* Dynamic Main Workspace */}
        <main className="flex-1 overflow-y-auto p-6 md:p-8 space-y-6">
          <div className="max-w-7xl mx-auto">
            {activeTab === 'dashboard' && <DashboardView />}
            {activeTab === 'accounts' && <AccountManagerView />}
            {/* 3 màn chạy chiến dịch được GIỮ SỐNG khi chuyển sang màn khác (chỉ ẩn đi),
                nếu không vòng gửi bị huỷ giữa chừng và chiến dịch kẹt mãi ở "Đang chạy" */}
            {mounted('friend_requests') && <div hidden={activeTab !== 'friend_requests'}><FriendRequestView /></div>}
            {mounted('messaging') && <div hidden={activeTab !== 'messaging'}><MessagingCampaignView /></div>}
            {mounted('group_messaging') && <div hidden={activeTab !== 'group_messaging'}><GroupMessagingView /></div>}
            {activeTab === 'crm' && <CustomerCrmView />}
            {activeTab === 'ai_assistant' && <AiAssistantView />}
            {activeTab === 'group_relay' && <GroupRelayView />}
            {activeTab === 'logs' && <AuditLogView />}
            {activeTab === 'settings' && <SettingsAndPackagingView />}
          </div>
        </main>
      </div>

      {/* Khung chat Zalo Web: giữ chạy ngầm qua mọi màn hình */}
      <ChatHost />
      {/* Tự quét lại các nhóm đang theo dõi mỗi ngày */}
      <GroupWatcher />
      {/* Thanh tiến trình nổi ở góc phải: mọi việc đang chạy, ở bất kỳ màn hình nào */}
      <FloatingProgress />
    </div>
  );
};

export default function App() {
  return (
    <AppProvider>
      <LicenseGate>
        <MainLayout />
      </LicenseGate>
    </AppProvider>
  );
}

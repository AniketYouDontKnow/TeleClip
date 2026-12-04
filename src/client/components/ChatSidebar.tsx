import React, { useMemo, useState } from 'react';
import {
  Bookmark,
  LogOut,
  MessageCircle,
  RefreshCw,
  Search,
  Tv,
  Users,
} from 'lucide-react';
import type { ChatKind, ChatSummary, TelegramUserSummary } from '../../shared/types';

interface ChatSidebarProps {
  readonly user: TelegramUserSummary | null;
  readonly chats: readonly ChatSummary[];
  readonly selectedChatId: string | null;
  readonly loading: boolean;
  readonly onSelectChat: (chat: ChatSummary) => void;
  readonly onRefresh: () => void;
  readonly onLogout: () => void;
}

type FilterTab = 'all' | ChatKind;

const FILTER_TABS: readonly { readonly id: FilterTab; readonly label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'saved', label: 'Saved' },
  { id: 'channel', label: 'Channels' },
  { id: 'group', label: 'Groups' },
  { id: 'user', label: 'Direct' },
];

function renderChatIcon(kind: ChatKind): React.JSX.Element {
  switch (kind) {
    case 'saved':
      return <Bookmark className="w-4 h-4 text-sky-300" />;
    case 'channel':
      return <Tv className="w-4 h-4 text-purple-300" />;
    case 'group':
      return <Users className="w-4 h-4 text-emerald-300" />;
    case 'user':
      return <MessageCircle className="w-4 h-4 text-amber-300" />;
  }
}

export function ChatSidebar({
  user,
  chats,
  selectedChatId,
  loading,
  onSelectChat,
  onRefresh,
  onLogout,
}: ChatSidebarProps): React.JSX.Element {
  const [query, setQuery] = useState('');
  const [activeTab, setActiveTab] = useState<FilterTab>('all');

  const filteredChats = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return chats.filter((chat) => {
      if (activeTab !== 'all' && chat.kind !== activeTab) {
        return false;
      }
      if (!normalized) {
        return true;
      }
      return (
        chat.title.toLowerCase().includes(normalized) ||
        (chat.username?.toLowerCase().includes(normalized) ?? false)
      );
    });
  }, [chats, query, activeTab]);

  return (
    <aside className="w-80 shrink-0 bg-[#17212b] border-r border-[#242f3d] flex flex-col h-screen">
      <div className="p-3.5 border-b border-[#242f3d] flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-white truncate">
            {user ? `${user.firstName} ${user.lastName}`.trim() : 'Telegram'}
          </div>
          <div className="text-[11px] text-slate-400 truncate">
            {user?.username ? `@${user.username}` : user?.phone ?? 'Connected'}
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            title="Refresh chats"
            aria-label="Refresh chats"
            onClick={onRefresh}
            disabled={loading}
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-[#202b36] transition"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            title="Sign out"
            aria-label="Sign out"
            onClick={onLogout}
            className="p-2 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-[#202b36] transition"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="p-3 space-y-2.5 border-b border-[#242f3d]">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            aria-label="Search chats"
            placeholder="Search chats or @channels..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-full rounded-xl bg-[#0e1621] border border-[#242f3d] pl-9 pr-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
          />
        </div>

        <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
          {FILTER_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap transition ${
                activeTab === tab.id
                  ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-[#202b36]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-[#242f3d]/50">
        {filteredChats.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            {loading ? 'Loading Telegram chats...' : 'No matching chats found.'}
          </div>
        ) : (
          filteredChats.map((chat) => {
            const isSelected = chat.id === selectedChatId;
            return (
              <button
                key={chat.id}
                type="button"
                onClick={() => onSelectChat(chat)}
                className={`w-full text-left px-3.5 py-2.5 flex items-center gap-3 transition ${
                  isSelected ? 'bg-[#2b5278]' : 'hover:bg-[#202b36]'
                }`}
              >
                <div className="w-9 h-9 rounded-full bg-[#0e1621] border border-[#242f3d] flex items-center justify-center shrink-0">
                  {renderChatIcon(chat.kind)}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-white truncate">{chat.title}</span>
                    {chat.unreadCount > 0 && (
                      <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded-full bg-sky-500 text-slate-950 shrink-0">
                        {chat.unreadCount}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-400 truncate capitalize">
                    {chat.username ? `@${chat.username}` : chat.kind}
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
}

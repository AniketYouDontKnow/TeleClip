import React, { useCallback, useEffect, useState } from 'react';
import type { AuthStatus, ChatSummary, VideoItem } from '../shared/types';
import { apiClient } from './api/client';
import { AuthWizard } from './components/AuthWizard';
import { ChatSidebar } from './components/ChatSidebar';
import { VideoClipper } from './components/VideoClipper';
import { VideoGrid } from './components/VideoGrid';

export function App(): React.JSX.Element {
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);

  const [chats, setChats] = useState<readonly ChatSummary[]>([]);
  const [chatsLoading, setChatsLoading] = useState<boolean>(false);
  const [selectedChat, setSelectedChat] = useState<ChatSummary | null>(null);

  const [videos, setVideos] = useState<readonly VideoItem[]>([]);
  const [videosLoading, setVideosLoading] = useState<boolean>(false);
  const [hasMoreVideos, setHasMoreVideos] = useState<boolean>(false);
  const [nextOffsetId, setNextOffsetId] = useState<number | null>(null);
  const [includeFiles, setIncludeFiles] = useState<boolean>(false);
  const [selectedVideo, setSelectedVideo] = useState<VideoItem | null>(null);

  useEffect(() => {
    let active = true;
    apiClient
      .getAuthStatus()
      .then((status) => {
        if (active) setAuthStatus(status);
      })
      .catch((err) => {
        if (active) {
          setBootError(err instanceof Error ? err.message : 'Unable to connect to TeleClip server');
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const loadChats = useCallback(async () => {
    setChatsLoading(true);
    try {
      const list = await apiClient.listChats();
      setChats(list);
      setSelectedChat((prev) => prev ?? list[0] ?? null);
    } catch (err) {
      setBootError(err instanceof Error ? err.message : 'Failed to load Telegram chats');
    } finally {
      setChatsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (authStatus?.stage === 'authenticated') {
      void loadChats();
    }
  }, [authStatus?.stage, loadChats]);

  const fetchVideosPage = useCallback(
    async (chatId: string, filesFlag: boolean, offsetId = 0, append = false) => {
      setVideosLoading(true);
      try {
        const page = await apiClient.listVideos(chatId, {
          offsetId,
          includeFiles: filesFlag,
        });
        setVideos((prev) => (append ? [...prev, ...page.items] : page.items));
        setHasMoreVideos(page.hasMore);
        setNextOffsetId(page.nextOffsetId);
      } catch (err) {
        setBootError(err instanceof Error ? err.message : 'Failed to load chat videos');
      } finally {
        setVideosLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (authStatus?.stage === 'authenticated' && selectedChat) {
      void fetchVideosPage(selectedChat.id, includeFiles, 0, false);
    }
  }, [authStatus?.stage, selectedChat, includeFiles, fetchVideosPage]);

  async function handleLogout(): Promise<void> {
    const next = await apiClient.logout();
    setChats([]);
    setSelectedChat(null);
    setVideos([]);
    setSelectedVideo(null);
    setAuthStatus(next);
  }

  if (!authStatus) {
    return (
      <div className="min-h-screen bg-[#0e1621] flex items-center justify-center text-sm text-slate-400">
        {bootError ? `Error: ${bootError}` : 'Connecting to TeleClip...'}
      </div>
    );
  }

  if (authStatus.stage !== 'authenticated') {
    return <AuthWizard status={authStatus} onStatusChange={setAuthStatus} />;
  }

  return (
    <div className="min-h-screen bg-[#0e1621] text-slate-100 flex overflow-hidden">
      <ChatSidebar
        user={authStatus.user}
        chats={chats}
        selectedChatId={selectedChat?.id ?? null}
        loading={chatsLoading}
        onSelectChat={(chat) => {
          setSelectedChat(chat);
          setSelectedVideo(null);
        }}
        onRefresh={() => void loadChats()}
        onLogout={() => void handleLogout()}
      />

      <VideoGrid
        chat={selectedChat}
        videos={videos}
        selectedVideoId={selectedVideo?.id ?? null}
        loading={videosLoading}
        hasMore={hasMoreVideos}
        includeFiles={includeFiles}
        onToggleIncludeFiles={(next) => setIncludeFiles(next)}
        onSelectVideo={(video) => setSelectedVideo(video)}
        onLoadMore={() => {
          if (selectedChat && nextOffsetId) {
            void fetchVideosPage(selectedChat.id, includeFiles, nextOffsetId, true);
          }
        }}
        onRefresh={() => {
          if (selectedChat) {
            void fetchVideosPage(selectedChat.id, includeFiles, 0, false);
          }
        }}
      />

      <VideoClipper
        key={selectedVideo ? `${selectedVideo.chatId}:${selectedVideo.id}` : 'empty'}
        video={selectedVideo}
        chats={chats}
      />
    </div>
  );
}

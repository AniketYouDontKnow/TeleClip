import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { AuthStatus, ChatSummary, VideoItem } from '../shared/types';
import { apiClient } from './api/client';
import { AuthWizard } from './components/AuthWizard';
import { ChatSidebar } from './components/ChatSidebar';
import { VideoClipper } from './components/VideoClipper';
import { VideoGrid } from './components/VideoGrid';

export function App(): React.JSX.Element {
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [appError, setAppError] = useState<string | null>(null);

  const [chats, setChats] = useState<readonly ChatSummary[]>([]);
  const [chatsLoading, setChatsLoading] = useState<boolean>(false);
  const [selectedChat, setSelectedChat] = useState<ChatSummary | null>(null);

  const [videos, setVideos] = useState<readonly VideoItem[]>([]);
  const [videosLoading, setVideosLoading] = useState<boolean>(false);
  const [hasMoreVideos, setHasMoreVideos] = useState<boolean>(false);
  const [nextOffsetId, setNextOffsetId] = useState<number | null>(null);
  const [includeFiles, setIncludeFiles] = useState<boolean>(false);
  const [selectedVideo, setSelectedVideo] = useState<VideoItem | null>(null);

  const fetchSeqRef = useRef<number>(0);

  useEffect(() => {
    let active = true;
    apiClient
      .getAuthStatus()
      .then((status) => {
        if (active) setAuthStatus(status);
      })
      .catch((err) => {
        if (active) {
          setAppError(err instanceof Error ? err.message : 'Unable to connect to TeleClip server');
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const loadChats = useCallback(async () => {
    setChatsLoading(true);
    setAppError(null);
    try {
      const list = await apiClient.listChats();
      setChats(list);
      setSelectedChat((prev) => prev ?? list[0] ?? null);
    } catch (err) {
      setAppError(err instanceof Error ? err.message : 'Failed to load Telegram chats');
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
      const seq = ++fetchSeqRef.current;
      setVideosLoading(true);
      setAppError(null);
      try {
        const page = await apiClient.listVideos(chatId, {
          offsetId,
          includeFiles: filesFlag,
        });
        if (seq !== fetchSeqRef.current) {
          return;
        }
        setVideos((prev) => (append ? [...prev, ...page.items] : page.items));
        setHasMoreVideos(page.hasMore);
        setNextOffsetId(page.nextOffsetId);
      } catch (err) {
        if (seq === fetchSeqRef.current) {
          setAppError(err instanceof Error ? err.message : 'Failed to load chat videos');
        }
      } finally {
        if (seq === fetchSeqRef.current) {
          setVideosLoading(false);
        }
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
    try {
      const next = await apiClient.logout();
      setChats([]);
      setSelectedChat(null);
      setVideos([]);
      setSelectedVideo(null);
      setAppError(null);
      setAuthStatus(next);
    } catch (err) {
      setAppError(err instanceof Error ? err.message : 'Failed to sign out');
    }
  }

  if (!authStatus) {
    return (
      <div className="min-h-screen bg-[#0e1621] flex items-center justify-center text-sm text-slate-400">
        {appError ? `Error: ${appError}` : 'Connecting to TeleClip...'}
      </div>
    );
  }

  if (authStatus.stage !== 'authenticated') {
    return <AuthWizard status={authStatus} onStatusChange={setAuthStatus} />;
  }

  return (
    <div className="min-h-screen bg-[#0e1621] text-slate-100 flex flex-col overflow-hidden">
      {appError && (
        <div
          role="alert"
          className="bg-rose-500/15 border-b border-rose-500/30 px-4 py-2 text-xs text-rose-200 flex items-center justify-between"
        >
          <span>{appError}</span>
          <button
            type="button"
            onClick={() => setAppError(null)}
            className="text-rose-300 hover:text-white font-medium ml-4"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="flex flex-1 overflow-hidden">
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
    </div>
  );
}

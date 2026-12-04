import React, { useState } from 'react';
import { FileVideo, Film, Play, RefreshCw } from 'lucide-react';
import { formatBytes, formatTimestamp } from '../../shared/time';
import type { ChatSummary, VideoItem } from '../../shared/types';

interface VideoGridProps {
  readonly chat: ChatSummary | null;
  readonly videos: readonly VideoItem[];
  readonly selectedVideoId: number | null;
  readonly loading: boolean;
  readonly hasMore: boolean;
  readonly includeFiles: boolean;
  readonly onToggleIncludeFiles: (next: boolean) => void;
  readonly onSelectVideo: (video: VideoItem) => void;
  readonly onLoadMore: () => void;
  readonly onRefresh: () => void;
}

function VideoThumbnail({ video }: { readonly video: VideoItem }): React.JSX.Element {
  const [imgFailed, setImgFailed] = useState(false);

  if (!video.hasThumb || imgFailed) {
    return (
      <div className="w-full h-full bg-[#0e1621] flex items-center justify-center text-slate-600">
        <Film className="w-7 h-7" />
      </div>
    );
  }

  const thumbUrl = `/api/chats/${encodeURIComponent(video.chatId)}/videos/${video.id}/thumb`;
  return (
    <img
      src={thumbUrl}
      alt={video.title}
      loading="lazy"
      onError={() => setImgFailed(true)}
      className="w-full h-full object-cover"
    />
  );
}

export function VideoGrid({
  chat,
  videos,
  selectedVideoId,
  loading,
  hasMore,
  includeFiles,
  onToggleIncludeFiles,
  onSelectVideo,
  onLoadMore,
  onRefresh,
}: VideoGridProps): React.JSX.Element {
  if (!chat) {
    return (
      <section className="w-96 shrink-0 bg-[#131c26] border-r border-[#242f3d] flex items-center justify-center p-6 text-center">
        <div className="space-y-2 text-slate-400">
          <FileVideo className="w-10 h-10 mx-auto text-slate-600" />
          <p className="text-sm font-medium text-slate-300">Select a Telegram chat</p>
          <p className="text-xs text-slate-500">
            Choose any conversation, group, or channel on the left to browse its videos.
          </p>
        </div>
      </section>
    );
  }

  return (
    <section className="w-96 shrink-0 bg-[#131c26] border-r border-[#242f3d] flex flex-col h-screen">
      <div className="p-3.5 border-b border-[#242f3d] space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-white truncate">{chat.title}</h2>
            <p className="text-[11px] text-slate-400">
              {videos.length} {videos.length === 1 ? 'video' : 'videos'} loaded
            </p>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            title="Reload videos"
            aria-label="Reload videos"
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-[#202b36] transition"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        <label className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={includeFiles}
            onChange={(e) => onToggleIncludeFiles(e.target.checked)}
            className="rounded border-slate-600 bg-[#0e1621] text-sky-500 focus:ring-0"
          />
          <span>Also scan uncompressed video files (.mkv / .mp4)</span>
        </label>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
        {videos.length === 0 && !loading ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No videos found in this chat yet.
          </div>
        ) : (
          videos.map((video) => {
            const isSelected = video.id === selectedVideoId;
            return (
              <button
                key={video.id}
                type="button"
                onClick={() => onSelectVideo(video)}
                className={`w-full text-left rounded-xl border p-2.5 flex gap-3 transition ${
                  isSelected
                    ? 'bg-[#2b5278]/60 border-sky-400/50'
                    : 'bg-[#17212b] border-[#242f3d] hover:border-slate-600'
                }`}
              >
                <div className="w-28 h-16 rounded-lg overflow-hidden relative shrink-0 border border-[#242f3d]">
                  <VideoThumbnail video={video} />
                  <div className="absolute inset-0 bg-black/20 flex items-center justify-center opacity-0 hover:opacity-100 transition">
                    <Play className="w-5 h-5 text-white fill-white" />
                  </div>
                  {video.duration > 0 && (
                    <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-mono text-white">
                      {formatTimestamp(video.duration)}
                    </span>
                  )}
                </div>

                <div className="min-w-0 flex-1 flex flex-col justify-between">
                  <div className="text-xs font-medium text-white line-clamp-2 leading-snug">
                    {video.title}
                  </div>
                  <div className="flex items-center gap-2 text-[11px] text-slate-400 mt-1">
                    <span>{formatBytes(video.size)}</span>
                    {video.height > 0 && <span>• {video.height}p</span>}
                  </div>
                </div>
              </button>
            );
          })
        )}

        {hasMore && (
          <button
            type="button"
            disabled={loading}
            onClick={onLoadMore}
            className="w-full py-2 rounded-xl bg-[#17212b] hover:bg-[#202b36] border border-[#242f3d] text-xs font-medium text-sky-300 disabled:opacity-50 transition"
          >
            {loading ? 'Loading...' : 'Load Older Videos'}
          </button>
        )}
      </div>
    </section>
  );
}

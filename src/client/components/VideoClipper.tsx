import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Play,
  Repeat,
  Scissors,
  Send,
  Sparkles,
  Zap,
} from 'lucide-react';
import {
  clampClipRange,
  formatBytes,
  formatTimestamp,
  formatTimestampPrecise,
  parseTimestamp,
} from '../../shared/time';
import type { ChatSummary, ClipMode, ClipResult, VideoItem } from '../../shared/types';
import { apiClient } from '../api/client';

interface VideoClipperProps {
  readonly video: VideoItem | null;
  readonly chats: readonly ChatSummary[];
}

export function VideoClipper({ video, chats }: VideoClipperProps): React.JSX.Element {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const initialMax = video && video.duration > 0 ? video.duration : 60;
  const initialEnd = Math.min(initialMax, Math.max(5, Math.min(30, initialMax)));

  const [duration, setDuration] = useState<number>(initialMax);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [range, setRange] = useState<{ readonly start: number; readonly end: number }>({
    start: 0,
    end: initialEnd,
  });
  const [startDraft, setStartDraft] = useState<string>(formatTimestamp(0));
  const [endDraft, setEndDraft] = useState<string>(formatTimestamp(initialEnd));
  const [loopPreview, setLoopPreview] = useState<boolean>(true);
  const [mode, setMode] = useState<ClipMode>('fast');

  const [clipping, setClipping] = useState<boolean>(false);
  const [clipResult, setClipResult] = useState<ClipResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [targetChatId, setTargetChatId] = useState<string>('me');
  const [caption, setCaption] = useState<string>('');
  const [sending, setSending] = useState<boolean>(false);
  const [sentResult, setSentResult] = useState<string | null>(null);

  if (!video) {
    return (
      <main className="flex-1 bg-[#0e1621] flex items-center justify-center p-8">
        <div className="max-w-sm text-center space-y-3">
          <div className="w-14 h-14 rounded-2xl bg-[#17212b] border border-[#242f3d] flex items-center justify-center mx-auto text-sky-400">
            <Scissors className="w-7 h-7" />
          </div>
          <h2 className="text-base font-semibold text-white">No Video Selected</h2>
          <p className="text-xs text-slate-400 leading-relaxed">
            Pick any video from the chat feed to stream it instantly and clip your exact highlight
            without downloading the entire file.
          </p>
        </div>
      </main>
    );
  }

  const activeVideo = video;
  const streamUrl = `/api/chats/${encodeURIComponent(activeVideo.chatId)}/videos/${activeVideo.id}/stream`;
  const effectiveMax = Math.max(duration, range.end, 1);
  const startPercent = Math.min(100, Math.max(0, (range.start / effectiveMax) * 100));
  const widthPercent = Math.min(
    100 - startPercent,
    Math.max(1, ((range.end - range.start) / effectiveMax) * 100),
  );
  const playheadPercent = Math.min(100, Math.max(0, (currentTime / effectiveMax) * 100));

  function applyClampedRange(nextStart: number, nextEnd: number, maxDur = effectiveMax): {
    readonly start: number;
    readonly end: number;
  } {
    const clamped = clampClipRange(nextStart, nextEnd, maxDur, 0.5);
    setRange(clamped);
    setStartDraft(formatTimestampPrecise(clamped.start));
    setEndDraft(formatTimestampPrecise(clamped.end));
    return clamped;
  }

  function handleLoadedMetadata(): void {
    const el = videoRef.current;
    if (!el || !Number.isFinite(el.duration) || el.duration <= 0) {
      return;
    }
    const realDuration = el.duration;
    setDuration(realDuration);
    const defaultEnd = Math.min(realDuration, range.end > 0 ? range.end : Math.min(30, realDuration));
    applyClampedRange(range.start, defaultEnd, realDuration);
  }

  function handleTimeUpdate(): void {
    const el = videoRef.current;
    if (!el) return;
    const now = el.currentTime;
    setCurrentTime(now);
    if (loopPreview && !el.paused && now >= range.end) {
      el.currentTime = range.start;
    }
  }

  function seekTo(seconds: number): void {
    const safe = Math.max(0, Math.min(seconds, effectiveMax));
    setCurrentTime(safe);
    if (videoRef.current) {
      videoRef.current.currentTime = safe;
    }
  }

  function commitStartInput(raw: string): number {
    const parsed = parseTimestamp(raw);
    if (parsed === null) {
      setStartDraft(formatTimestampPrecise(range.start));
      return range.start;
    }
    const updated = applyClampedRange(parsed, Math.max(range.end, parsed + 0.5));
    return updated.start;
  }

  function commitEndInput(raw: string): number {
    const parsed = parseTimestamp(raw);
    if (parsed === null) {
      setEndDraft(formatTimestampPrecise(range.end));
      return range.end;
    }
    const updated = applyClampedRange(Math.min(range.start, Math.max(0, parsed - 0.5)), parsed);
    return updated.end;
  }

  function handlePreviewSelection(): void {
    const el = videoRef.current;
    if (!el) return;
    el.currentTime = range.start;
    void el.play();
  }

  async function handleCreateClip(): Promise<void> {
    setError(null);
    setClipResult(null);
    setSentResult(null);

    const parsedStart = parseTimestamp(startDraft) ?? range.start;
    const parsedEnd = parseTimestamp(endDraft) ?? range.end;
    const finalRange = applyClampedRange(
      parsedStart,
      parsedEnd,
      Math.max(effectiveMax, parsedEnd),
    );

    setClipping(true);
    try {
      const created = await apiClient.createClip({
        chatId: activeVideo.chatId,
        messageId: activeVideo.id,
        startTime: finalRange.start,
        endTime: finalRange.end,
        mode,
        title: activeVideo.title,
      });
      setClipResult(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create video clip');
    } finally {
      setClipping(false);
    }
  }

  async function handleSendToTelegram(): Promise<void> {
    if (!clipResult) return;
    setSending(true);
    setError(null);
    setSentResult(null);
    try {
      await apiClient.sendClip(clipResult.clipId, {
        targetChatId,
        caption: caption.trim() || undefined,
      });
      const targetName =
        chats.find((c) => c.id === targetChatId)?.title ??
        (targetChatId === 'me' ? 'Saved Messages' : targetChatId);
      setSentResult(`Sent to Telegram (${targetName})`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send clip to Telegram');
    } finally {
      setSending(false);
    }
  }

  const clipLength = Math.max(0, range.end - range.start);

  return (
    <main className="flex-1 bg-[#0e1621] overflow-y-auto p-6">
      <div className="max-w-4xl mx-auto space-y-5">
        <header className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-lg font-semibold text-white truncate">{video.title}</h1>
            <p className="text-xs text-slate-400 mt-0.5">
              {video.fileName} • {formatBytes(video.size)}
              {video.width > 0 && video.height > 0 ? ` • ${video.width}×${video.height}` : ''}
            </p>
          </div>
          <span className="px-2.5 py-1 rounded-lg bg-[#17212b] border border-[#242f3d] text-xs font-mono text-sky-300 shrink-0">
            Playhead {formatTimestampPrecise(currentTime)}
          </span>
        </header>

        <div className="rounded-2xl overflow-hidden bg-black border border-[#242f3d] shadow-2xl">
          <video
            ref={videoRef}
            src={streamUrl}
            controls
            preload="metadata"
            onLoadedMetadata={handleLoadedMetadata}
            onTimeUpdate={handleTimeUpdate}
            className="w-full max-h-[52vh] bg-black mx-auto"
          />
        </div>

        {/* Trimmer Studio Card */}
        <div className="rounded-2xl bg-[#17212b] border border-[#242f3d] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Scissors className="w-4 h-4 text-sky-400" />
              <span className="text-sm font-semibold text-white">Clip Selection</span>
              <span className="px-2 py-0.5 rounded-md bg-sky-500/15 text-sky-300 text-xs font-mono">
                {formatTimestampPrecise(clipLength)}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => applyClampedRange(currentTime, Math.max(range.end, currentTime + 0.5))}
                className="px-2.5 py-1.5 rounded-lg bg-[#0e1621] hover:bg-[#202b36] border border-[#242f3d] text-xs text-slate-200 transition"
              >
                [ Set Start Here
              </button>
              <button
                type="button"
                onClick={() =>
                  applyClampedRange(Math.min(range.start, Math.max(0, currentTime - 0.5)), currentTime)
                }
                className="px-2.5 py-1.5 rounded-lg bg-[#0e1621] hover:bg-[#202b36] border border-[#242f3d] text-xs text-slate-200 transition"
              >
                Set End Here ]
              </button>
              <button
                type="button"
                onClick={handlePreviewSelection}
                className="px-2.5 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-xs text-sky-300 flex items-center gap-1.5 transition"
              >
                <Play className="w-3.5 h-3.5" />
                Preview Clip
              </button>
              <button
                type="button"
                onClick={() => setLoopPreview((v) => !v)}
                className={`px-2.5 py-1.5 rounded-lg border text-xs flex items-center gap-1.5 transition ${
                  loopPreview
                    ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                    : 'bg-[#0e1621] border-[#242f3d] text-slate-400'
                }`}
              >
                <Repeat className="w-3.5 h-3.5" />
                Loop
              </button>
            </div>
          </div>

          {/* Visual Selection Timeline */}
          <div className="space-y-2">
            <div
              className="relative h-8 rounded-xl bg-[#0e1621] border border-[#242f3d] overflow-hidden cursor-pointer"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                if (rect.width > 0) {
                  const ratio = (e.clientX - rect.left) / rect.width;
                  seekTo(ratio * effectiveMax);
                }
              }}
            >
              <div
                className="absolute top-0 bottom-0 bg-sky-500/25 border-x-2 border-sky-400"
                style={{ left: `${startPercent}%`, width: `${widthPercent}%` }}
              />
              <div
                className="absolute top-0 bottom-0 w-0.5 bg-amber-400 shadow"
                style={{ left: `${playheadPercent}%` }}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <input
                type="range"
                aria-label="Start Slider"
                min={0}
                max={effectiveMax}
                step={0.1}
                value={range.start}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  applyClampedRange(val, Math.max(range.end, val + 0.5));
                  seekTo(val);
                }}
                className="w-full accent-sky-400"
              />
              <input
                type="range"
                aria-label="End Slider"
                min={0}
                max={effectiveMax}
                step={0.1}
                value={range.end}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  applyClampedRange(Math.min(range.start, Math.max(0, val - 0.5)), val);
                  seekTo(val);
                }}
                className="w-full accent-sky-400"
              />
            </div>
          </div>

          {/* Exact Timestamp Controls & Mode */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
            <div className="rounded-xl bg-[#0e1621] border border-[#242f3d] p-3">
              <label htmlFor="clip-start-input" className="block text-[11px] text-slate-400 mb-1">
                Start Time (MM:SS or sec)
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  id="clip-start-input"
                  type="text"
                  value={startDraft}
                  onChange={(e) => setStartDraft(e.target.value)}
                  onBlur={(e) => commitStartInput(e.target.value)}
                  className="w-full rounded-lg bg-[#17212b] border border-[#242f3d] px-2.5 py-1.5 text-xs font-mono text-white focus:outline-none focus:border-sky-500"
                />
                <button
                  type="button"
                  onClick={() => applyClampedRange(Math.max(0, range.start - 1), range.end)}
                  className="px-2 py-1.5 rounded-lg bg-[#17212b] border border-[#242f3d] text-[11px] text-slate-300 hover:text-white"
                >
                  -1s
                </button>
                <button
                  type="button"
                  onClick={() => applyClampedRange(range.start + 1, Math.max(range.end, range.start + 1.5))}
                  className="px-2 py-1.5 rounded-lg bg-[#17212b] border border-[#242f3d] text-[11px] text-slate-300 hover:text-white"
                >
                  +1s
                </button>
              </div>
            </div>

            <div className="rounded-xl bg-[#0e1621] border border-[#242f3d] p-3">
              <label htmlFor="clip-end-input" className="block text-[11px] text-slate-400 mb-1">
                End Time (MM:SS or sec)
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  id="clip-end-input"
                  type="text"
                  value={endDraft}
                  onChange={(e) => setEndDraft(e.target.value)}
                  onBlur={(e) => commitEndInput(e.target.value)}
                  className="w-full rounded-lg bg-[#17212b] border border-[#242f3d] px-2.5 py-1.5 text-xs font-mono text-white focus:outline-none focus:border-sky-500"
                />
                <button
                  type="button"
                  onClick={() => applyClampedRange(range.start, Math.max(range.start + 0.5, range.end - 1))}
                  className="px-2 py-1.5 rounded-lg bg-[#17212b] border border-[#242f3d] text-[11px] text-slate-300 hover:text-white"
                >
                  -1s
                </button>
                <button
                  type="button"
                  onClick={() => applyClampedRange(range.start, range.end + 1)}
                  className="px-2 py-1.5 rounded-lg bg-[#17212b] border border-[#242f3d] text-[11px] text-slate-300 hover:text-white"
                >
                  +1s
                </button>
              </div>
            </div>

            <div className="rounded-xl bg-[#0e1621] border border-[#242f3d] p-3 flex flex-col justify-between">
              <span className="block text-[11px] text-slate-400 mb-1">Clip Engine Mode</span>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setMode('fast')}
                  className={`px-2 py-1.5 rounded-lg text-xs font-medium flex items-center justify-center gap-1 border transition ${
                    mode === 'fast'
                      ? 'bg-sky-500/20 border-sky-400/50 text-sky-300'
                      : 'bg-[#17212b] border-[#242f3d] text-slate-400'
                  }`}
                >
                  <Zap className="w-3.5 h-3.5" />
                  Fast Copy
                </button>
                <button
                  type="button"
                  onClick={() => setMode('accurate')}
                  className={`px-2 py-1.5 rounded-lg text-xs font-medium flex items-center justify-center gap-1 border transition ${
                    mode === 'accurate'
                      ? 'bg-purple-500/20 border-purple-400/50 text-purple-300'
                      : 'bg-[#17212b] border-[#242f3d] text-slate-400'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Accurate
                </button>
              </div>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-200"
            >
              {error}
            </div>
          )}

          <button
            type="button"
            disabled={clipping}
            onClick={handleCreateClip}
            className="w-full rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-semibold py-2.5 text-sm flex items-center justify-center gap-2 transition"
          >
            <Scissors className="w-4 h-4" />
            {clipping ? 'Clipping Segment via FFmpeg...' : 'Create Clip'}
          </button>
        </div>

        {/* Ready Clip Export Card */}
        {clipResult && (
          <div className="rounded-2xl bg-[#17212b] border border-emerald-500/30 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-emerald-300 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4" />
                  Clip Ready: {clipResult.fileName}
                </div>
                <div className="text-xs text-slate-400 mt-0.5">
                  Duration {formatTimestampPrecise(clipResult.duration)} •{' '}
                  {formatBytes(clipResult.size)}
                </div>
              </div>

              <a
                href={clipResult.downloadUrl}
                download={clipResult.fileName}
                className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs flex items-center gap-2 transition"
              >
                <Download className="w-4 h-4" />
                Download MP4
              </a>
            </div>

            <div className="pt-3 border-t border-[#242f3d] flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
              <select
                aria-label="Target Telegram Chat"
                value={targetChatId}
                onChange={(e) => setTargetChatId(e.target.value)}
                className="rounded-xl bg-[#0e1621] border border-[#242f3d] px-3 py-2 text-xs text-white focus:outline-none focus:border-sky-500"
              >
                <option value="me">Saved Messages</option>
                {chats
                  .filter((c) => c.id !== 'me')
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
              </select>

              <input
                type="text"
                placeholder="Optional Telegram caption..."
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                className="flex-1 rounded-xl bg-[#0e1621] border border-[#242f3d] px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
              />

              <button
                type="button"
                disabled={sending}
                onClick={handleSendToTelegram}
                className="px-4 py-2 rounded-xl bg-[#2b5278] hover:bg-sky-600 disabled:opacity-50 text-white font-medium text-xs flex items-center justify-center gap-1.5 transition"
              >
                <Send className="w-3.5 h-3.5" />
                {sending ? 'Sending...' : 'Send to Telegram'}
              </button>
            </div>

            {sentResult && (
              <div className="text-xs text-emerald-300 font-medium flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                {sentResult}
              </div>
            )}
          </div>
        )}
      </div>
    </main>
  );
}

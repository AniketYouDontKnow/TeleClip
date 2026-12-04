import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { sanitizeClipFileName } from '../shared/time.js';
import type { ClipMode, ClipResult } from '../shared/types.js';

export interface BuildFfmpegArgsInput {
  readonly inputUrl: string;
  readonly outputPath: string;
  readonly startTime: number;
  readonly endTime: number;
  readonly mode: ClipMode;
}

export interface StoredClipRecord {
  readonly clipId: string;
  readonly fileName: string;
  readonly filePath: string;
  readonly duration: number;
  readonly size: number;
  readonly createdAt: string;
}

export interface CreateClipJobInput {
  readonly inputUrl: string;
  readonly title: string;
  readonly startTime: number;
  readonly endTime: number;
  readonly mode: ClipMode;
}

export interface ClipService {
  createClip(input: CreateClipJobInput): Promise<ClipResult>;
  getClip(clipId: string): Promise<StoredClipRecord | null>;
}

const MAX_STORED_CLIPS = 30;
const MAX_CONCURRENT_FFMPEG_JOBS = 2;
const FFMPEG_TIMEOUT_MS = 5 * 60 * 1000;

export function buildFfmpegArgs(input: BuildFfmpegArgsInput): readonly string[] {
  const duration = Math.max(0.5, input.endTime - input.startTime);
  const startStr = input.startTime.toFixed(3);
  const durationStr = duration.toFixed(3);

  const httpInputFlags = input.inputUrl.startsWith('http')
    ? ['-rw_timeout', '30000000', '-protocol_whitelist', 'http,tcp']
    : [];

  const baseArgs = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    ...httpInputFlags,
    '-ss',
    startStr,
    '-i',
    input.inputUrl,
    '-t',
    durationStr,
  ];

  if (input.mode === 'fast') {
    return [
      ...baseArgs,
      '-c',
      'copy',
      '-avoid_negative_ts',
      'make_zero',
      '-movflags',
      '+faststart',
      input.outputPath,
    ];
  }

  return [
    ...baseArgs,
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '21',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-movflags',
    '+faststart',
    input.outputPath,
  ];
}

export function defaultRunFfmpeg(args: readonly string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', [...args], {
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe'],
    });

    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('FFmpeg timed out while processing clip.'));
    }, FFMPEG_TIMEOUT_MS);
    timer.unref?.();

    const stderrChunks: Buffer[] = [];
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderrChunks.length < 20) {
        stderrChunks.push(chunk);
      }
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      reject(new Error(`Failed to launch FFmpeg: ${err.message}`));
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve();
        return;
      }
      const stderrText = Buffer.concat(stderrChunks).toString('utf8').trim();
      reject(
        new Error(
          `FFmpeg exited with code ${code}${stderrText ? `: ${stderrText.slice(0, 300)}` : ''}`,
        ),
      );
    });
  });
}

export function createClipService(options: {
  readonly clipsDir: string;
  readonly runFfmpeg?: (args: readonly string[]) => Promise<void>;
}): ClipService {
  const runner = options.runFfmpeg ?? defaultRunFfmpeg;
  let records = new Map<string, StoredClipRecord>();
  let activeJobs = 0;
  let sweptStaleFiles = false;

  async function sweepStaleDiskClipsOnce(): Promise<void> {
    if (sweptStaleFiles) return;
    sweptStaleFiles = true;
    try {
      const entries = await fs.readdir(options.clipsDir);
      for (const name of entries) {
        if (name.endsWith('.mp4')) {
          await fs.rm(path.join(options.clipsDir, name), { force: true }).catch(() => undefined);
        }
      }
    } catch {
      // Directory may not exist yet
    }
  }

  async function pruneOldClips(): Promise<void> {
    if (records.size <= MAX_STORED_CLIPS) {
      return;
    }
    const entries = [...records.values()].sort((a, b) =>
      a.createdAt.localeCompare(b.createdAt),
    );
    const excess = entries.slice(0, records.size - MAX_STORED_CLIPS);
    const nextMap = new Map(records);
    for (const old of excess) {
      nextMap.delete(old.clipId);
      await fs.rm(old.filePath, { force: true }).catch(() => undefined);
    }
    records = nextMap;
  }

  return {
    async createClip(input: CreateClipJobInput): Promise<ClipResult> {
      if (activeJobs >= MAX_CONCURRENT_FFMPEG_JOBS) {
        throw new Error('Too many concurrent clip jobs running. Please wait a moment.');
      }
      activeJobs += 1;
      await sweepStaleDiskClipsOnce();
      await fs.mkdir(options.clipsDir, { recursive: true });

      const clipId = crypto.randomUUID();
      const fileName = sanitizeClipFileName(input.title, input.startTime, input.endTime);
      const outputPath = path.join(options.clipsDir, `${clipId}.mp4`);

      const args = buildFfmpegArgs({
        inputUrl: input.inputUrl,
        outputPath,
        startTime: input.startTime,
        endTime: input.endTime,
        mode: input.mode,
      });

      try {
        await runner(args);
        const stat = await fs.stat(outputPath);
        if (stat.size <= 0) {
          throw new Error('FFmpeg produced an empty clip output file.');
        }

        const duration = Math.round((input.endTime - input.startTime) * 100) / 100;
        const createdAt = new Date().toISOString();

        const record: StoredClipRecord = {
          clipId,
          fileName,
          filePath: outputPath,
          duration,
          size: stat.size,
          createdAt,
        };

        const nextMap = new Map(records);
        nextMap.set(clipId, record);
        records = nextMap;
        await pruneOldClips();

        return {
          clipId,
          fileName,
          duration,
          size: stat.size,
          downloadUrl: `/api/clips/${clipId}/download`,
          createdAt,
        };
      } catch (err) {
        await fs.rm(outputPath, { force: true }).catch(() => undefined);
        throw err;
      } finally {
        activeJobs = Math.max(0, activeJobs - 1);
      }
    },

    async getClip(clipId: string): Promise<StoredClipRecord | null> {
      const record = records.get(clipId);
      if (!record) {
        return null;
      }
      try {
        await fs.access(record.filePath);
        return record;
      } catch {
        return null;
      }
    },
  };
}

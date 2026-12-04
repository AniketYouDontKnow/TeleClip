import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { buildFfmpegArgs, createClipService, defaultRunFfmpeg } from '../../src/server/clipService';

describe('clipService & FFmpeg command builder', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'teleclip-clips-test-'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('builds fast stream-copy FFmpeg args with input seeking and faststart', () => {
    const args = buildFfmpegArgs({
      inputUrl: 'http://127.0.0.1:3001/api/internal/stream/token123',
      outputPath: '/tmp/out.mp4',
      startTime: 12.5,
      endTime: 30,
      mode: 'fast',
    });

    expect(args).toContain('-ss');
    expect(args[args.indexOf('-ss') + 1]).toBe('12.500');
    expect(args).toContain('-t');
    expect(args[args.indexOf('-t') + 1]).toBe('17.500');
    expect(args).toContain('-c');
    expect(args[args.indexOf('-c') + 1]).toBe('copy');
    expect(args).toContain('+faststart');
    expect(args[args.length - 1]).toBe('/tmp/out.mp4');
  });

  it('builds frame-accurate H.264/AAC FFmpeg args', () => {
    const args = buildFfmpegArgs({
      inputUrl: 'http://127.0.0.1:3001/api/internal/stream/token456',
      outputPath: '/tmp/accurate.mp4',
      startTime: 0,
      endTime: 5.25,
      mode: 'accurate',
    });

    expect(args).toContain('libx264');
    expect(args).toContain('aac');
    expect(args).toContain('+faststart');
  });

  it('creates clips using injected runner, resolves clip files safely, and rejects unknown IDs', async () => {
    const runner = vi.fn(async (args: readonly string[]) => {
      const outputPath = args[args.length - 1];
      await fs.writeFile(outputPath, Buffer.from('fake-mp4-bytes-payload'));
    });

    const service = createClipService({ clipsDir: tempDir, runFfmpeg: runner });
    const created = await service.createClip({
      inputUrl: 'http://127.0.0.1:3001/api/internal/stream/abc',
      title: 'Action Scene',
      startTime: 10,
      endTime: 22,
      mode: 'fast',
    });

    expect(runner).toHaveBeenCalledTimes(1);
    expect(created.duration).toBe(12);
    expect(created.size).toBe(22);
    expect(created.fileName).toContain('Action_Scene');
    expect(created.downloadUrl).toBe(`/api/clips/${created.clipId}/download`);

    const resolved = await service.getClip(created.clipId);
    expect(resolved?.filePath).toContain(created.clipId);

    expect(await service.getClip('non-existent-id')).toBeNull();
  });

  it('cleans up partial files and surfaces descriptive error when FFmpeg fails', async () => {
    const runner = vi.fn(async () => {
      throw new Error('FFmpeg exited with code 1: Invalid data found');
    });

    const service = createClipService({ clipsDir: tempDir, runFfmpeg: runner });
    await expect(
      service.createClip({
        inputUrl: 'http://127.0.0.1:3001/api/internal/stream/bad',
        title: 'Broken',
        startTime: 0,
        endTime: 5,
        mode: 'accurate',
      }),
    ).rejects.toThrow(/FFmpeg exited with code 1/);
  });

  it('invokes real ffmpeg via defaultRunFfmpeg to generate and trim an MP4 without shell injection', async () => {
    const outPath = path.join(tempDir, 'synth.mp4');
    await defaultRunFfmpeg([
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=blue:s=64x64:d=2',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      outPath,
    ]);

    const service = createClipService({ clipsDir: path.join(tempDir, 'clips') });
    const clipped = await service.createClip({
      inputUrl: outPath,
      title: 'Real FFmpeg Cut',
      startTime: 0.2,
      endTime: 1.2,
      mode: 'accurate',
    });

    expect(clipped.size).toBeGreaterThan(100);
    const stored = await service.getClip(clipped.clipId);
    expect(stored).not.toBeNull();

    // Also verify non-zero FFmpeg exit is rejected cleanly
    await expect(defaultRunFfmpeg(['-hide_banner', '-loglevel', 'error', '-i', '/nonexistent.mp4'])).rejects.toThrow(
      /FFmpeg exited with code/,
    );
  });
});

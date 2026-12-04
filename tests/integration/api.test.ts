import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createApp } from '../../src/server/app';
import { createClipService } from '../../src/server/clipService';
import type { TelegramGateway } from '../../src/server/telegramGateway';
import type { AuthStatus, ChatSummary, VideoPage } from '../../src/shared/types';

describe('Express API integration', () => {
  let tempDir: string;
  let stage: AuthStatus['stage'];
  let gateway: TelegramGateway;

  const sampleVideoBytes = Buffer.from('abcdefghijklmnopqrstuvwxyz'); // 26 bytes

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'teleclip-api-test-'));
    stage = 'unauthenticated';

    gateway = {
      getAuthStatus: vi.fn(async (): Promise<AuthStatus> => ({
        stage,
        hasConfiguredApiCredentials: false,
        defaultApiId: null,
        maskedPhone: stage === 'unauthenticated' ? null : '+1******2671',
        user:
          stage === 'authenticated'
            ? {
                id: '777',
                firstName: 'Alex',
                lastName: 'Clipper',
                username: 'alexclip',
                phone: '+14155552671',
              }
            : null,
      })),
      sendCode: vi.fn(async () => {
        stage = 'awaiting_code';
        return await gateway.getAuthStatus();
      }),
      verifyCode: vi.fn(async (code: string) => {
        stage = code === '22222' ? 'awaiting_password' : 'authenticated';
        return await gateway.getAuthStatus();
      }),
      verifyPassword: vi.fn(async () => {
        stage = 'authenticated';
        return await gateway.getAuthStatus();
      }),
      logout: vi.fn(async () => {
        stage = 'unauthenticated';
      }),
      listChats: vi.fn(async (): Promise<readonly ChatSummary[]> => [
        {
          id: 'me',
          title: 'Saved Messages',
          kind: 'saved',
          unreadCount: 0,
          lastMessageDate: '2026-12-04T00:00:00.000Z',
          username: 'alexclip',
        },
        {
          id: '-100999',
          title: 'Sports Highlights',
          kind: 'channel',
          unreadCount: 2,
          lastMessageDate: '2026-12-04T01:00:00.000Z',
          username: 'sports_hd',
        },
      ]),
      listVideos: vi.fn(async (chatId: string): Promise<VideoPage> => ({
        items: [
          {
            id: 101,
            chatId,
            title: 'Bicycle Kick',
            caption: 'Bicycle Kick in 90th minute',
            fileName: 'kick.mp4',
            mimeType: 'video/mp4',
            size: sampleVideoBytes.length,
            duration: 30,
            width: 1280,
            height: 720,
            date: '2026-12-04T01:00:00.000Z',
            hasThumb: true,
          },
        ],
        hasMore: false,
        nextOffsetId: null,
      })),
      getVideoThumbnail: vi.fn(async () => Buffer.from([0xff, 0xd8, 0xff, 0xd9])),
      getVideoMeta: vi.fn(async () => ({
        size: sampleVideoBytes.length,
        mimeType: 'video/mp4',
        fileName: 'kick.mp4',
      })),
      streamVideoAlignedChunks: vi.fn(async function* (_chatId: string, _msgId: number, alignedOffset: number) {
        // Yield in 8-byte chunks starting from alignedOffset
        for (let pos = alignedOffset; pos < sampleVideoBytes.length; pos += 8) {
          yield sampleVideoBytes.subarray(pos, Math.min(pos + 8, sampleVideoBytes.length));
        }
      }),
      sendClipToChat: vi.fn(async (targetChatId: string) => ({
        sentMessageId: '5001',
        targetChatId,
      })),
    };
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('completes auth flow (send-code -> 2FA -> password) and blocks unauthenticated chat access', async () => {
    const clipService = createClipService({
      clipsDir: tempDir,
      runFfmpeg: async (args) => {
        await fs.writeFile(args[args.length - 1], Buffer.from('mp4-clip-content'));
      },
    });
    const app = createApp({ gateway, clipService, getInternalBaseUrl: () => 'http://127.0.0.1:3001' });

    // Unauthenticated chat access blocked
    const unauthChats = await request(app).get('/api/chats');
    expect(unauthChats.status).toBe(401);

    // Invalid phone rejected with 400
    const badPhone = await request(app).post('/api/auth/send-code').send({ phoneNumber: 'bad' });
    expect(badPhone.status).toBe(400);

    // Valid send-code
    const codeSent = await request(app).post('/api/auth/send-code').send({
      apiId: 123456,
      apiHash: '0123456789abcdef0123456789abcdef',
      phoneNumber: '+14155552671',
    });
    expect(codeSent.status).toBe(200);
    expect(codeSent.body.data.stage).toBe('awaiting_code');

    // Verify code triggering 2FA
    const needsPw = await request(app).post('/api/auth/verify-code').send({ code: '22222' });
    expect(needsPw.status).toBe(200);
    expect(needsPw.body.data.stage).toBe('awaiting_password');

    // Verify 2FA password -> authenticated
    const authed = await request(app).post('/api/auth/verify-password').send({ password: 'my-2fa-password' });
    expect(authed.status).toBe(200);
    expect(authed.body.data.stage).toBe('authenticated');
    expect(authed.body.data.user.firstName).toBe('Alex');

    // Logout resets auth
    const loggedOut = await request(app).post('/api/auth/logout');
    expect(loggedOut.status).toBe(200);
    expect((await request(app).get('/api/chats')).status).toBe(401);
  });

  it('lists chats, videos, thumbnails, streams HTTP 206 byte ranges, clips video, downloads, and sends to Telegram', async () => {
    stage = 'authenticated';
    const clipService = createClipService({
      clipsDir: tempDir,
      runFfmpeg: async (args) => {
        await fs.writeFile(args[args.length - 1], Buffer.from('clipped-mp4-data'));
      },
    });
    const app = createApp({ gateway, clipService, getInternalBaseUrl: () => 'http://127.0.0.1:3001' });

    const chatsRes = await request(app).get('/api/chats');
    expect(chatsRes.status).toBe(200);
    expect(chatsRes.body.data).toHaveLength(2);

    const videosRes = await request(app).get('/api/chats/-100999/videos');
    expect(videosRes.status).toBe(200);
    expect(videosRes.body.data.items[0].title).toBe('Bicycle Kick');

    // Invalid chatId rejected
    expect((await request(app).get('/api/chats/invalid_id/videos')).status).toBe(400);

    // Thumbnail endpoint
    const thumbRes = await request(app).get('/api/chats/-100999/videos/101/thumb');
    expect(thumbRes.status).toBe(200);
    expect(thumbRes.headers['content-type']).toContain('image/jpeg');

    // HTTP 206 Partial Content Range streaming
    const rangeRes = await request(app)
      .get('/api/chats/-100999/videos/101/stream')
      .set('Range', 'bytes=4-9');
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers['content-range']).toBe('bytes 4-9/26');
    expect(Buffer.from(rangeRes.body).toString('utf8')).toBe('efghij');

    // HTTP 416 Unsatisfiable Range
    const badRange = await request(app)
      .get('/api/chats/-100999/videos/101/stream')
      .set('Range', 'bytes=100-200');
    expect(badRange.status).toBe(416);

    // Full 200 stream
    const fullStream = await request(app).get('/api/chats/-100999/videos/101/stream');
    expect(fullStream.status).toBe(200);
    expect(Buffer.from(fullStream.body).toString('utf8')).toBe('abcdefghijklmnopqrstuvwxyz');

    // Create clip
    const clipRes = await request(app).post('/api/clips').send({
      chatId: '-100999',
      messageId: 101,
      startTime: 2,
      endTime: 8,
      mode: 'fast',
      title: 'Bicycle Kick',
    });
    expect(clipRes.status).toBe(201);
    const clipId: string = clipRes.body.data.clipId;
    expect(clipId).toBeTruthy();

    // Download clip
    const downloadRes = await request(app).get(`/api/clips/${clipId}/download`);
    expect(downloadRes.status).toBe(200);
    expect(downloadRes.headers['content-disposition']).toContain('attachment');

    // Send clip to Telegram Saved Messages
    const sendRes = await request(app).post(`/api/clips/${clipId}/send`).send({
      targetChatId: 'me',
      caption: 'Clipped highlight',
    });
    expect(sendRes.status).toBe(200);
    expect(sendRes.body.data.sentMessageId).toBe('5001');
    expect(gateway.sendClipToChat).toHaveBeenCalledTimes(1);
  });
});

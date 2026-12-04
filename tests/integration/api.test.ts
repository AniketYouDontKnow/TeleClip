import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createApp } from '../../src/server/app';
import { createClipService } from '../../src/server/clipService';
import type { TelegramGateway } from '../../src/server/telegramGateway';
import type { AuthStatus, ChatSummary, VideoPage } from '../../src/shared/types';
import { invokeApp } from '../helpers/httpHarness';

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

  it('completes auth flow (send-code -> 2FA -> password), enforces CSRF origin, and blocks unauthenticated chat access', async () => {
    const clipService = createClipService({
      clipsDir: tempDir,
      runFfmpeg: async (args) => {
        await fs.writeFile(args[args.length - 1], Buffer.from('mp4-clip-content'));
      },
    });
    const app = createApp({ gateway, clipService, getInternalBaseUrl: () => 'http://127.0.0.1:3001' });

    // DNS rebinding Host header blocked with 403
    const dnsRebind = await invokeApp(app, {
      path: '/api/chats',
      headers: { Host: 'attacker.rebind.example.com:3001' },
    });
    expect(dnsRebind.status).toBe(403);

    // Sec-Fetch-Site: cross-site blocked with 403
    const crossSite = await invokeApp(app, {
      method: 'POST',
      path: '/api/auth/logout',
      headers: { 'Sec-Fetch-Site': 'cross-site' },
      body: {},
    });
    expect(crossSite.status).toBe(403);

    // Non-JSON POST blocked with 415 (prevents HTML form CSRF)
    const formPost = await invokeApp(app, {
      method: 'POST',
      path: '/api/auth/logout',
      headers: { 'Content-Type': 'text/plain' },
    });
    expect(formPost.status).toBe(415);

    // IPv6 loopback Host header allowed
    const ipv6Status = await invokeApp(app, {
      path: '/api/auth/status',
      headers: { Host: '[::1]:3001' },
    });
    expect(ipv6Status.status).toBe(200);

    // Cross-origin POST blocked by CSRF guard
    const csrfBlocked = await invokeApp(app, {
      method: 'POST',
      path: '/api/auth/logout',
      headers: { Origin: 'https://evil.example.com' },
      body: {},
    });
    expect(csrfBlocked.status).toBe(403);

    const malformedOrigin = await invokeApp(app, {
      method: 'POST',
      path: '/api/auth/logout',
      headers: { Origin: ':::not-a-url:::' },
      body: {},
    });
    expect(malformedOrigin.status).toBe(403);

    const sameOriginAllowed = await invokeApp(app, {
      method: 'POST',
      path: '/api/auth/logout',
      headers: { Origin: 'http://localhost:5173' },
      body: {},
    });
    expect(sameOriginAllowed.status).toBe(200);

    // Unauthenticated chat access blocked
    const unauthChats = await invokeApp(app, { path: '/api/chats' });
    expect(unauthChats.status).toBe(401);

    // Invalid phone rejected with 400
    const badPhone = await invokeApp(app, {
      method: 'POST',
      path: '/api/auth/send-code',
      body: { phoneNumber: 'bad' },
    });
    expect(badPhone.status).toBe(400);

    // Valid send-code
    const codeSent = await invokeApp(app, {
      method: 'POST',
      path: '/api/auth/send-code',
      body: {
        apiId: 123456,
        apiHash: '0123456789abcdef0123456789abcdef',
        phoneNumber: '+14155552671',
      },
    });
    expect(codeSent.status).toBe(200);
    expect(codeSent.body.data.stage).toBe('awaiting_code');

    // Verify code triggering 2FA
    const needsPw = await invokeApp(app, {
      method: 'POST',
      path: '/api/auth/verify-code',
      body: { code: '22222' },
    });
    expect(needsPw.status).toBe(200);
    expect(needsPw.body.data.stage).toBe('awaiting_password');

    // Verify 2FA password -> authenticated
    const authed = await invokeApp(app, {
      method: 'POST',
      path: '/api/auth/verify-password',
      body: { password: 'my-2fa-password' },
    });
    expect(authed.status).toBe(200);
    expect(authed.body.data.stage).toBe('authenticated');
    expect(authed.body.data.user.firstName).toBe('Alex');

    // Logout resets auth
    const loggedOut = await invokeApp(app, {
      method: 'POST',
      path: '/api/auth/logout',
      body: {},
    });
    expect(loggedOut.status).toBe(200);
    expect((await invokeApp(app, { path: '/api/chats' })).status).toBe(401);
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

    const chatsRes = await invokeApp(app, { path: '/api/chats' });
    expect(chatsRes.status).toBe(200);
    expect(chatsRes.body.data).toHaveLength(2);

    const videosRes = await invokeApp(app, { path: '/api/chats/-100999/videos' });
    expect(videosRes.status).toBe(200);
    expect(videosRes.body.data.items[0].title).toBe('Bicycle Kick');

    // Invalid chatId rejected
    expect((await invokeApp(app, { path: '/api/chats/invalid_id/videos' })).status).toBe(400);

    // Thumbnail endpoint
    const thumbRes = await invokeApp(app, { path: '/api/chats/-100999/videos/101/thumb' });
    expect(thumbRes.status).toBe(200);
    expect(thumbRes.headers['content-type']).toContain('image/jpeg');

    // HTTP 206 Partial Content Range streaming
    const rangeRes = await invokeApp(app, {
      path: '/api/chats/-100999/videos/101/stream',
      headers: { Range: 'bytes=4-9' },
    });
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers['content-range']).toBe('bytes 4-9/26');
    expect(rangeRes.rawBody.toString('utf8')).toBe('efghij');

    // HTTP 416 Unsatisfiable Range
    const badRange = await invokeApp(app, {
      path: '/api/chats/-100999/videos/101/stream',
      headers: { Range: 'bytes=100-200' },
    });
    expect(badRange.status).toBe(416);

    // HEAD probe returns headers without streaming body
    const headStream = await invokeApp(app, {
      method: 'HEAD' as 'GET',
      path: '/api/chats/-100999/videos/101/stream',
    });
    expect(headStream.status).toBe(200);
    expect(headStream.headers['content-length']).toBe('26');

    // Full 200 stream
    const fullStream = await invokeApp(app, {
      path: '/api/chats/-100999/videos/101/stream',
    });
    expect(fullStream.status).toBe(200);
    expect(fullStream.rawBody.toString('utf8')).toBe('abcdefghijklmnopqrstuvwxyz');

    // Create clip
    const clipRes = await invokeApp(app, {
      method: 'POST',
      path: '/api/clips',
      body: {
        chatId: '-100999',
        messageId: 101,
        startTime: 2,
        endTime: 8,
        mode: 'fast',
        title: 'Bicycle Kick',
      },
    });
    expect(clipRes.status).toBe(201);
    const clipId: string = clipRes.body.data.clipId;
    expect(clipId).toBeTruthy();

    // Download clip
    const downloadRes = await invokeApp(app, { path: `/api/clips/${clipId}/download` });
    expect(downloadRes.status).toBe(200);
    expect(downloadRes.headers['content-disposition']).toContain('attachment');
    expect(downloadRes.rawBody.toString('utf8')).toBe('clipped-mp4-data');

    // Send clip to Telegram Saved Messages
    const sendRes = await invokeApp(app, {
      method: 'POST',
      path: `/api/clips/${clipId}/send`,
      body: {
        targetChatId: 'me',
        caption: 'Clipped highlight',
      },
    });
    expect(sendRes.status).toBe(200);
    expect(sendRes.body.data.sentMessageId).toBe('5001');
    expect(gateway.sendClipToChat).toHaveBeenCalledTimes(1);

    // Unknown clip returns 404 on download and send
    expect(
      (await invokeApp(app, { path: '/api/clips/00000000-0000-0000-0000-000000000000/download' }))
        .status,
    ).toBe(404);
    expect(
      (
        await invokeApp(app, {
          method: 'POST',
          path: '/api/clips/00000000-0000-0000-0000-000000000000/send',
          body: { targetChatId: 'me' },
        })
      ).status,
    ).toBe(404);

    // Internal stream endpoint streams valid ticket during clip creation and blocks unknown tokens
    let capturedInputUrl = '';
    const appWithLiveTicket = createApp({
      gateway,
      clipService: createClipService({
        clipsDir: tempDir,
        runFfmpeg: async (args) => {
          capturedInputUrl = args[args.indexOf('-i') + 1];
          const tokenPath = new URL(capturedInputUrl).pathname;
          const internalRes = await invokeApp(appWithLiveTicket, {
            path: tokenPath,
            headers: { Range: 'bytes=0-3' },
          });
          expect(internalRes.status).toBe(206);
          expect(internalRes.rawBody.toString('utf8')).toBe('abcd');
          await fs.writeFile(args[args.length - 1], Buffer.from('live-ticket-mp4'));
        },
      }),
      getInternalBaseUrl: () => 'http://127.0.0.1:3001',
    });

    const liveClip = await invokeApp(appWithLiveTicket, {
      method: 'POST',
      path: '/api/clips',
      body: {
        chatId: '-100999',
        messageId: 101,
        startTime: 0,
        endTime: 4,
        mode: 'accurate',
      },
    });
    expect(liveClip.status).toBe(201);

    // Ticket is revoked immediately after clip job finishes
    const revokedPath = new URL(capturedInputUrl).pathname;
    expect((await invokeApp(appWithLiveTicket, { path: revokedPath })).status).toBe(404);

    // Sanitized FFmpeg error & concurrency error responses
    const failingApp = createApp({
      gateway,
      clipService: createClipService({
        clipsDir: tempDir,
        runFfmpeg: async () => {
          throw new Error('FFmpeg exited with code 1: C:\\secret\\path.mp4');
        },
      }),
      getInternalBaseUrl: () => 'http://127.0.0.1:3001',
    });
    const sanitized500 = await invokeApp(failingApp, {
      method: 'POST',
      path: '/api/clips',
      body: { chatId: '-100999', messageId: 101, startTime: 0, endTime: 2, mode: 'fast' },
    });
    expect(sanitized500.status).toBe(500);
    expect((sanitized500.body as { error: string }).error).not.toContain('C:\\secret');

    // Missing FFmpeg & concurrency limit mapping
    const missingFfmpegApp = createApp({
      gateway,
      clipService: createClipService({
        clipsDir: tempDir,
        runFfmpeg: async () => {
          throw new Error('Failed to launch FFmpeg: ENOENT');
        },
      }),
      getInternalBaseUrl: () => 'http://127.0.0.1:3001',
    });
    const missingRes = await invokeApp(missingFfmpegApp, {
      method: 'POST',
      path: '/api/clips',
      body: { chatId: '-100999', messageId: 101, startTime: 0, endTime: 2, mode: 'fast' },
    });
    expect(missingRes.status).toBe(500);
    expect((missingRes.body as { error: string }).error).toContain('FFmpeg is not installed');

    // Auth verify-code & verify-password invalid input routes (400 via next(err))
    expect(
      (await invokeApp(app, { method: 'POST', path: '/api/auth/verify-code', body: { code: 'x' } }))
        .status,
    ).toBe(400);
    expect(
      (
        await invokeApp(app, {
          method: 'POST',
          path: '/api/auth/verify-password',
          body: { password: '' },
        })
      ).status,
    ).toBe(400);

    // Missing thumbnail returns 404
    vi.mocked(gateway.getVideoThumbnail).mockResolvedValueOnce(null);
    expect((await invokeApp(app, { path: '/api/chats/-100999/videos/101/thumb' })).status).toBe(404);
  });
});

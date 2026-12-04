import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { loadServerConfig } from '../../src/server/config';
import { createSessionStore } from '../../src/server/sessionStore';
import {
  createTelegramGateway,
  type MinimalTelegramClient,
} from '../../src/server/telegramGateway';

describe('telegramGateway & config', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'teleclip-gw-test-'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('loads server config defaults and env overrides cleanly', () => {
    const def = loadServerConfig({});
    expect(def.port).toBe(3001);
    expect(def.defaultApiId).toBeNull();

    const custom = loadServerConfig({
      PORT: '4500',
      TELEGRAM_API_ID: '12345',
      TELEGRAM_API_HASH: '0123456789abcdef0123456789abcdef',
      DATA_DIR: tempDir,
      SESSION_SECRET: 's3cr3t',
    });
    expect(custom.port).toBe(4500);
    expect(custom.defaultApiId).toBe(12345);
    expect(custom.sessionSecret).toBe('s3cr3t');
  });

  it('handles session restore, interactive login, 2FA, video listing, thumbnails, streaming, and clip sending', async () => {
    const store = createSessionStore({ dataDir: tempDir, secret: 'gw-secret' });
    const closedIterSpy = vi.fn(async () => {});

    const fakeClient: MinimalTelegramClient = {
      connect: vi.fn(async () => true),
      disconnect: vi.fn(async () => {}),
      checkAuthorization: vi.fn(async () => true),
      getMe: vi.fn(async () => ({
        id: { toString: () => '999' },
        firstName: 'Dana',
        lastName: 'Scully',
        username: 'scully',
        phone: '14155550199',
      })),
      sendCode: vi.fn(async () => ({ phoneCodeHash: 'hash_abc', isCodeViaApp: true })),
      invoke: vi.fn(async (req: unknown) => {
        const phoneCode = (req as { phoneCode?: string } | null)?.phoneCode;
        if (phoneCode === '00000') {
          const err = Object.assign(new Error('SESSION_PASSWORD_NEEDED'), {
            errorMessage: 'SESSION_PASSWORD_NEEDED',
          });
          throw err;
        }
        if (phoneCode === '99999') {
          throw Object.assign(new Error('PHONE_CODE_INVALID'), {
            errorMessage: 'PHONE_CODE_INVALID',
          });
        }
        return {};
      }),
      signInWithPassword: vi.fn(async () => ({})),
      getDialogs: vi.fn(async () => [
        {
          id: { toString: () => '-100777' },
          title: 'X-Files Archive',
          unreadCount: 1,
          isUser: false,
          isGroup: false,
          isChannel: true,
          date: 1700000000,
          entity: { username: 'xfiles' },
          inputEntity: { peerId: '-100777' },
        },
      ]),
      getMessages: vi.fn(async () => [
        {
          id: 55,
          message: 'UFO Footage',
          date: 1700000200,
          media: {
            document: {
              mimeType: 'video/mp4',
              size: { toString: () => '1024' },
              thumbs: [{ type: 'j' }],
              attributes: [
                { className: 'DocumentAttributeVideo', duration: 15, w: 1280, h: 720 },
                { className: 'DocumentAttributeFilename', fileName: 'ufo.mp4' },
              ],
            },
          },
        },
      ]),
      getInputEntity: vi.fn(async (peer) => peer),
      downloadMedia: vi.fn(async () => Buffer.from([0xff, 0xd8, 0x01, 0xff, 0xd9])),
      iterDownload: vi.fn(() => ({
        close: closedIterSpy,
        async *[Symbol.asyncIterator]() {
          yield Buffer.from('chunk-1-');
          yield Buffer.from('chunk-2');
        },
      })),
      sendFile: vi.fn(async () => ({ id: 8888 })),
      session: {
        save: () => 'serialized-gramjs-session',
      },
    };

    const gw = createTelegramGateway({
      sessionStore: store,
      thumbsDir: path.join(tempDir, 'thumbs'),
      defaultApiId: null,
      defaultApiHash: null,
      createClient: () => fakeClient,
    });

    // Missing API credentials rejected
    await expect(gw.sendCode({ phoneNumber: '+14155550199' })).rejects.toThrow(/API ID/);

    // Send code
    const codeStatus = await gw.sendCode({
      apiId: 12345,
      apiHash: '0123456789abcdef0123456789abcdef',
      phoneNumber: '+14155550199',
    });
    expect(codeStatus.stage).toBe('awaiting_code');

    // Wrong code surfaces clean error while keeping awaiting_code
    await expect(gw.verifyCode('99999')).rejects.toThrow(/Invalid verification code/);

    // 2FA required code
    const pwStatus = await gw.verifyCode('00000');
    expect(pwStatus.stage).toBe('awaiting_password');

    // Complete 2FA password
    const authed = await gw.verifyPassword('truth-is-out-there');
    expect(authed.stage).toBe('authenticated');
    expect(authed.user?.firstName).toBe('Dana');

    // List chats prepends Saved Messages when not in dialogs
    const chats = await gw.listChats();
    expect(chats[0].id).toBe('me');
    expect(chats[1].title).toBe('X-Files Archive');

    // List videos (both standard filter and includeFiles overflow pagination)
    const videos = await gw.listVideos('-100777', { limit: 20, offsetId: 0, includeFiles: false });
    expect(videos.items).toHaveLength(1);
    expect(videos.items[0].title).toBe('UFO Footage');

    vi.mocked(fakeClient.getMessages).mockResolvedValueOnce([
      {
        id: 60,
        message: 'Part 1',
        date: 1700000200,
        media: { document: { mimeType: 'video/mp4', size: 512, thumbs: [], attributes: [] } },
      },
      {
        id: 59,
        message: 'Part 2',
        date: 1700000100,
        media: { document: { mimeType: 'video/mp4', size: 512, thumbs: [], attributes: [] } },
      },
    ]);
    const fileScanPage = await gw.listVideos('-100777', { limit: 1, offsetId: 100, includeFiles: true });
    expect(fileScanPage.items).toHaveLength(1);
    expect(fileScanPage.hasMore).toBe(true);
    expect(fileScanPage.nextOffsetId).toBe(60);

    // Thumbnail download uses index 0 safely for 1-element thumbs + disk cache hit on second call
    const thumb1 = await gw.getVideoThumbnail('-100777', 55);
    const thumb2 = await gw.getVideoThumbnail('-100777', 55);
    expect(thumb1?.length).toBeGreaterThan(0);
    expect(thumb2).toEqual(thumb1);
    expect(fakeClient.downloadMedia).toHaveBeenCalledTimes(1);
    expect(fakeClient.downloadMedia).toHaveBeenCalledWith(expect.anything(), { thumb: 0 });

    // Stream chunks and verify iter.close() called on early break
    const meta = await gw.getVideoMeta('-100777', 55);
    expect(meta.size).toBe(1024);

    const collected: Buffer[] = [];
    for await (const chunk of gw.streamVideoAlignedChunks('-100777', 55, 0)) {
      collected.push(chunk);
      break;
    }
    expect(collected[0].toString()).toBe('chunk-1-');
    expect(closedIterSpy).toHaveBeenCalledTimes(1);

    // Send clip
    const sent = await gw.sendClipToChat('me', '/tmp/clip.mp4', 'Check this out');
    expect(sent.sentMessageId).toBe('8888');

    // Restore session in a brand-new gateway instance
    const gwRestored = createTelegramGateway({
      sessionStore: store,
      thumbsDir: path.join(tempDir, 'thumbs'),
      defaultApiId: null,
      defaultApiHash: null,
      createClient: () => fakeClient,
    });
    const restoredStatus = await gwRestored.getAuthStatus();
    expect(restoredStatus.stage).toBe('authenticated');

    // Logout clears session
    await gwRestored.logout();
    expect((await gwRestored.getAuthStatus()).stage).toBe('unauthenticated');
  });

  it('maps Telegram RPC errors and clears stale unauthorized stored sessions', async () => {
    const store = createSessionStore({ dataDir: tempDir, secret: 'gw-secret-2' });
    await store.save({
      apiId: 12345,
      apiHash: '0123456789abcdef0123456789abcdef',
      sessionString: 'stale-revoked-session',
    });

    let rpcMode = 'API_ID_INVALID';
    const client: MinimalTelegramClient = {
      connect: vi.fn(async () => true),
      disconnect: vi.fn(async () => {}),
      checkAuthorization: vi.fn(async () => false),
      getMe: vi.fn(async () => ({})),
      sendCode: vi.fn(async () => {
        throw Object.assign(new Error(rpcMode), { errorMessage: rpcMode });
      }),
      invoke: vi.fn(async () => ({})),
      signInWithPassword: vi.fn(async () => ({})),
      getDialogs: vi.fn(async () => []),
      getMessages: vi.fn(async () => []),
      getInputEntity: vi.fn(async () => 'peer'),
      downloadMedia: vi.fn(async () => undefined),
      iterDownload: vi.fn(() => ({
        close: async () => {},
        async *[Symbol.asyncIterator]() {},
      })),
      sendFile: vi.fn(async () => ({ id: 1 })),
      session: { save: () => '' },
    };

    const gw = createTelegramGateway({
      sessionStore: store,
      thumbsDir: path.join(tempDir, 'thumbs'),
      defaultApiId: 12345,
      defaultApiHash: '0123456789abcdef0123456789abcdef',
      createClient: () => client,
    });

    // Stale session is cleared automatically
    const status = await gw.getAuthStatus();
    expect(status.stage).toBe('unauthenticated');
    expect(await store.load()).toBeNull();

    await expect(gw.sendCode({ phoneNumber: '+14155550100' })).rejects.toThrow(/Invalid Telegram API ID/);

    rpcMode = 'PHONE_NUMBER_INVALID';
    await expect(gw.sendCode({ phoneNumber: '+14155550100' })).rejects.toThrow(/Invalid phone number/);

    rpcMode = 'FLOOD_WAIT_42';
    await expect(gw.sendCode({ phoneNumber: '+14155550100' })).rejects.toThrow(/rate limit/);

    rpcMode = 'CHAT_WRITE_FORBIDDEN';
    await expect(gw.sendCode({ phoneNumber: '+14155550100' })).rejects.toThrow(/permission/);

    await expect(gw.verifyCode('12345')).rejects.toThrow(/No active verification/);
    await expect(gw.verifyPassword('pw')).rejects.toThrow(/Two-factor password is not currently requested/);
    await expect(gw.listChats()).rejects.toThrow(/Not signed in/);
  });
});

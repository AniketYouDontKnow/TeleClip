import fs from 'node:fs/promises';
import path from 'node:path';
import { Api, TelegramClient, helpers, sessions } from 'telegram';
import { LogLevel } from 'telegram/extensions/Logger.js';
import type {
  AuthStage,
  AuthStatus,
  ChatSummary,
  SendClipResult,
  TelegramUserSummary,
  VideoPage,
} from '../shared/types.js';
import { MTPROTO_CHUNK_SIZE } from './rangeParser.js';
import { maskPhoneNumber, type SessionStore } from './sessionStore.js';
import {
  mapDialogToChatSummary,
  mapMessageToVideoItem,
  type RawDialogLike,
  type RawMessageLike,
} from './telegramMapper.js';

export class AppError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
  }
}

export interface VideoStreamMeta {
  readonly size: number;
  readonly mimeType: string;
  readonly fileName: string;
}

export interface TelegramGateway {
  getAuthStatus(): Promise<AuthStatus>;
  sendCode(params: {
    readonly apiId?: number;
    readonly apiHash?: string;
    readonly phoneNumber: string;
  }): Promise<AuthStatus>;
  verifyCode(code: string): Promise<AuthStatus>;
  verifyPassword(password: string): Promise<AuthStatus>;
  logout(): Promise<void>;
  listChats(): Promise<readonly ChatSummary[]>;
  listVideos(
    chatId: string,
    options: { readonly limit: number; readonly offsetId: number; readonly includeFiles: boolean },
  ): Promise<VideoPage>;
  getVideoThumbnail(chatId: string, messageId: number): Promise<Buffer | null>;
  getVideoMeta(chatId: string, messageId: number): Promise<VideoStreamMeta>;
  streamVideoAlignedChunks(
    chatId: string,
    messageId: number,
    alignedOffset: number,
  ): AsyncGenerator<Buffer, void, undefined>;
  sendClipToChat(
    targetChatId: string,
    filePath: string,
    caption?: string,
    fileName?: string,
  ): Promise<SendClipResult>;
}

interface PendingAuthFlow {
  readonly apiId: number;
  readonly apiHash: string;
  readonly phoneNumber: string;
  readonly phoneCodeHash: string;
}

export interface MinimalTelegramClient {
  connect(): Promise<boolean | void>;
  disconnect(): Promise<void>;
  checkAuthorization(): Promise<boolean>;
  getMe(): Promise<unknown>;
  sendCode(
    creds: { apiId: number; apiHash: string },
    phoneNumber: string,
  ): Promise<{ phoneCodeHash: string; isCodeViaApp: boolean }>;
  invoke(request: unknown): Promise<unknown>;
  signInWithPassword(
    creds: { apiId: number; apiHash: string },
    params: { password: () => Promise<string>; onError: (err: Error) => void },
  ): Promise<unknown>;
  getDialogs(params?: { limit?: number }): Promise<readonly unknown[]>;
  getMessages(entity: unknown, params: Record<string, unknown>): Promise<readonly unknown[]>;
  getInputEntity(peer: unknown): Promise<unknown>;
  downloadMedia(media: unknown, params?: Record<string, unknown>): Promise<Buffer | string | undefined>;
  iterDownload(params: Record<string, unknown>): {
    close(): Promise<void>;
    [Symbol.asyncIterator](): AsyncIterator<Buffer>;
  };
  sendFile(entity: unknown, params: Record<string, unknown>): Promise<{ id: number | string }>;
  session: { save(): unknown };
}

function defaultCreateClient(
  sessionString: string,
  apiId: number,
  apiHash: string,
): MinimalTelegramClient {
  const client = new TelegramClient(new sessions.StringSession(sessionString), apiId, apiHash, {
    connectionRetries: 5,
  });
  client.setLogLevel(LogLevel.ERROR);
  return client as unknown as MinimalTelegramClient;
}

function extractUserSummary(rawMe: unknown): TelegramUserSummary {
  const me = rawMe as {
    id?: { toString(): string } | string | number;
    firstName?: string;
    lastName?: string;
    username?: string;
    phone?: string;
  };
  const phone = me.phone ? (me.phone.startsWith('+') ? me.phone : `+${me.phone}`) : null;
  return {
    id: me.id != null ? me.id.toString() : '',
    firstName: me.firstName ?? 'Telegram User',
    lastName: me.lastName ?? '',
    username: me.username ?? null,
    phone,
  };
}

function mapTelegramAuthError(err: unknown): AppError {
  const rpcCode =
    typeof err === 'object' && err !== null && 'errorMessage' in err
      ? String((err as { errorMessage?: unknown }).errorMessage)
      : '';
  const message = err instanceof Error ? err.message : String(err);

  if (rpcCode === 'PHONE_CODE_INVALID' || message.includes('PHONE_CODE_INVALID')) {
    return new AppError('Invalid verification code. Please check the code and try again.', 400);
  }
  if (rpcCode === 'PHONE_CODE_EXPIRED' || message.includes('PHONE_CODE_EXPIRED')) {
    return new AppError('Verification code expired. Please request a new login code.', 400);
  }
  if (rpcCode === 'PASSWORD_HASH_INVALID' || message.includes('PASSWORD_HASH_INVALID')) {
    return new AppError('Incorrect 2FA cloud password. Please try again.', 400);
  }
  if (rpcCode === 'API_ID_INVALID' || message.includes('API_ID_INVALID')) {
    return new AppError('Invalid Telegram API ID or API Hash. Check my.telegram.org.', 400);
  }
  if (rpcCode === 'PHONE_NUMBER_INVALID' || message.includes('PHONE_NUMBER_INVALID')) {
    return new AppError('Invalid phone number format for Telegram.', 400);
  }
  if (rpcCode === 'CHAT_WRITE_FORBIDDEN' || message.includes('CHAT_WRITE_FORBIDDEN')) {
    return new AppError('You do not have permission to post videos in that chat.', 403);
  }
  if (rpcCode.startsWith('FLOOD_WAIT') || message.includes('FLOOD_WAIT')) {
    return new AppError('Telegram rate limit reached. Please wait a moment and try again.', 429);
  }
  return new AppError('Telegram request failed. Please try again.', 502);
}

export function createTelegramGateway(options: {
  readonly sessionStore: SessionStore;
  readonly thumbsDir: string;
  readonly defaultApiId: number | null;
  readonly defaultApiHash: string | null;
  readonly createClient?: (
    sessionString: string,
    apiId: number,
    apiHash: string,
  ) => MinimalTelegramClient;
}): TelegramGateway {
  const clientFactory = options.createClient ?? defaultCreateClient;

  let activeClient: MinimalTelegramClient | null = null;
  let stage: AuthStage = 'unauthenticated';
  let currentUser: TelegramUserSummary | null = null;
  let pendingAuth: PendingAuthFlow | null = null;
  let restorePromise: Promise<void> | null = null;
  let peerCache = new Map<string, unknown>();
  let messageCache = new Map<
    string,
    { readonly msg: RawMessageLike & { media: unknown }; readonly expiresAt: number }
  >();

  async function disconnectCurrentClient(): Promise<void> {
    const prev = activeClient;
    activeClient = null;
    peerCache = new Map<string, unknown>();
    messageCache = new Map();
    if (prev) {
      await prev.disconnect().catch(() => undefined);
    }
  }

  async function ensureSessionRestored(): Promise<void> {
    if (activeClient || pendingAuth) {
      return;
    }
    if (restorePromise) {
      await restorePromise;
      return;
    }

    restorePromise = (async () => {
      const saved = await options.sessionStore.load();
      if (!saved) {
        return;
      }

      const client = clientFactory(saved.sessionString, saved.apiId, saved.apiHash);
      try {
        await client.connect();
        const authorized = await client.checkAuthorization();
        if (!authorized) {
          await client.disconnect().catch(() => undefined);
          await options.sessionStore.clear();
          return;
        }
        const me = await client.getMe();
        activeClient = client;
        currentUser = extractUserSummary(me);
        stage = 'authenticated';
      } catch {
        await client.disconnect().catch(() => undefined);
      }
    })();

    try {
      await restorePromise;
    } finally {
      restorePromise = null;
    }
  }

  function requireAuthenticatedClient(): MinimalTelegramClient {
    if (stage !== 'authenticated' || !activeClient) {
      throw new AppError('Not signed in to Telegram.', 401);
    }
    return activeClient;
  }

  async function warmPeerCache(client: MinimalTelegramClient): Promise<readonly RawDialogLike[]> {
    const dialogs = (await client.getDialogs({ limit: 200 })) as readonly (RawDialogLike & {
      inputEntity?: unknown;
    })[];
    const nextCache = new Map(peerCache);
    for (const dialog of dialogs) {
      if (dialog.id != null) {
        const key = dialog.id.toString();
        nextCache.set(key, dialog.inputEntity ?? dialog.entity ?? key);
      }
    }
    peerCache = nextCache;
    return dialogs;
  }

  async function resolvePeer(client: MinimalTelegramClient, chatId: string): Promise<unknown> {
    if (chatId === 'me') {
      return 'me';
    }
    const cached = peerCache.get(chatId);
    if (cached) {
      return cached;
    }
    await warmPeerCache(client);
    const warmed = peerCache.get(chatId);
    if (warmed) {
      return warmed;
    }
    return await client.getInputEntity(helpers.returnBigInt(chatId));
  }

  async function fetchVideoMessage(
    client: MinimalTelegramClient,
    chatId: string,
    messageId: number,
  ): Promise<RawMessageLike & { media: unknown }> {
    const cacheKey = `${chatId}:${messageId}`;
    const cached = messageCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.msg;
    }

    const peer = await resolvePeer(client, chatId);
    const messages = (await client.getMessages(peer, { ids: [messageId] })) as readonly (
      | (RawMessageLike & { media: unknown })
      | undefined
    )[];
    const msg = messages[0];
    if (!msg || !msg.media) {
      throw new AppError('Video message not found in this chat.', 404);
    }
    const mapped = mapMessageToVideoItem(msg, chatId);
    if (!mapped) {
      throw new AppError('Selected message does not contain a playable video.', 404);
    }

    const nextCache = new Map(messageCache);
    if (nextCache.size >= 60) {
      const oldestKey = nextCache.keys().next().value;
      if (oldestKey) nextCache.delete(oldestKey);
    }
    nextCache.set(cacheKey, { msg, expiresAt: Date.now() + 30_000 });
    messageCache = nextCache;

    return msg;
  }

  async function finalizeLogin(
    client: MinimalTelegramClient,
    apiId: number,
    apiHash: string,
  ): Promise<AuthStatus> {
    const sessionString = String(client.session.save() ?? '');
    await options.sessionStore.save({ apiId, apiHash, sessionString });
    const me = await client.getMe();
    currentUser = extractUserSummary(me);
    stage = 'authenticated';
    pendingAuth = null;
    return await getAuthStatus();
  }

  async function getAuthStatus(): Promise<AuthStatus> {
    await ensureSessionRestored();
    const saved = await options.sessionStore.load();
    const hasConfiguredApiCredentials = Boolean(
      (options.defaultApiId && options.defaultApiHash) || (saved?.apiId && saved?.apiHash),
    );
    const resolvedDefaultApiId = options.defaultApiId ?? saved?.apiId ?? null;
    const rawPhone = pendingAuth?.phoneNumber ?? currentUser?.phone ?? null;

    return {
      stage,
      hasConfiguredApiCredentials,
      defaultApiId: resolvedDefaultApiId,
      maskedPhone: rawPhone ? maskPhoneNumber(rawPhone) : null,
      user: stage === 'authenticated' ? currentUser : null,
    };
  }

  return {
    getAuthStatus,

    async sendCode(params): Promise<AuthStatus> {
      const saved = await options.sessionStore.load();
      const apiId = params.apiId ?? options.defaultApiId ?? saved?.apiId ?? null;
      const apiHash = params.apiHash ?? options.defaultApiHash ?? saved?.apiHash ?? null;

      if (!apiId || !apiHash) {
        throw new AppError(
          'Telegram API ID and API Hash are required. Get them free at https://my.telegram.org.',
          400,
        );
      }

      await disconnectCurrentClient();
      currentUser = null;
      pendingAuth = null;
      stage = 'unauthenticated';

      const client = clientFactory('', apiId, apiHash);
      try {
        await client.connect();
        const { phoneCodeHash } = await client.sendCode({ apiId, apiHash }, params.phoneNumber);
        activeClient = client;
        pendingAuth = {
          apiId,
          apiHash,
          phoneNumber: params.phoneNumber,
          phoneCodeHash,
        };
        stage = 'awaiting_code';
        return await getAuthStatus();
      } catch (err) {
        await client.disconnect().catch(() => undefined);
        throw mapTelegramAuthError(err);
      }
    },

    async verifyCode(code: string): Promise<AuthStatus> {
      if (!activeClient || !pendingAuth || stage !== 'awaiting_code') {
        throw new AppError('No active verification code request. Please request a code first.', 400);
      }

      try {
        const signInRes = await activeClient.invoke(
          new Api.auth.SignIn({
            phoneNumber: pendingAuth.phoneNumber,
            phoneCodeHash: pendingAuth.phoneCodeHash,
            phoneCode: code,
          }),
        );
        if (
          typeof signInRes === 'object' &&
          signInRes !== null &&
          'className' in signInRes &&
          (signInRes as { className?: string }).className === 'auth.AuthorizationSignUpRequired'
        ) {
          throw new AppError('This phone number does not have an existing Telegram account.', 400);
        }
        return await finalizeLogin(activeClient, pendingAuth.apiId, pendingAuth.apiHash);
      } catch (err) {
        if (err instanceof AppError) {
          throw err;
        }
        const rpcCode =
          typeof err === 'object' && err !== null && 'errorMessage' in err
            ? String((err as { errorMessage?: unknown }).errorMessage)
            : '';
        const message = err instanceof Error ? err.message : '';
        if (rpcCode === 'SESSION_PASSWORD_NEEDED' || message.includes('SESSION_PASSWORD_NEEDED')) {
          stage = 'awaiting_password';
          return await getAuthStatus();
        }
        throw mapTelegramAuthError(err);
      }
    },

    async verifyPassword(rawPassword: string): Promise<AuthStatus> {
      if (!activeClient || !pendingAuth || stage !== 'awaiting_password') {
        throw new AppError('Two-factor password is not currently requested.', 400);
      }

      try {
        await activeClient.signInWithPassword(
          { apiId: pendingAuth.apiId, apiHash: pendingAuth.apiHash },
          {
            password: async () => rawPassword,
            onError: (err) => {
              throw err;
            },
          },
        );
        return await finalizeLogin(activeClient, pendingAuth.apiId, pendingAuth.apiHash);
      } catch (err) {
        throw mapTelegramAuthError(err);
      }
    },

    async logout(): Promise<void> {
      if (activeClient && stage === 'authenticated') {
        await activeClient.invoke(new Api.auth.LogOut()).catch(() => undefined);
      }
      await disconnectCurrentClient();
      await options.sessionStore.clear();
      stage = 'unauthenticated';
      currentUser = null;
      pendingAuth = null;
    },

    async listChats(): Promise<readonly ChatSummary[]> {
      await ensureSessionRestored();
      const client = requireAuthenticatedClient();
      const dialogs = await warmPeerCache(client);
      const selfId = currentUser?.id ?? null;

      const mapped = dialogs.map((d) => mapDialogToChatSummary(d, selfId));
      const hasSaved = mapped.some((c) => c.id === 'me');
      if (hasSaved) {
        const savedItem = mapped.find((c) => c.id === 'me')!;
        const others = mapped.filter((c) => c.id !== 'me');
        return [savedItem, ...others];
      }

      return [
        {
          id: 'me',
          title: 'Saved Messages',
          kind: 'saved',
          unreadCount: 0,
          lastMessageDate: null,
          username: currentUser?.username ?? null,
        },
        ...mapped,
      ];
    },

    async listVideos(chatId, query): Promise<VideoPage> {
      await ensureSessionRestored();
      const client = requireAuthenticatedClient();
      const peer = await resolvePeer(client, chatId);

      const fetchLimit = query.includeFiles ? Math.min(query.limit * 2, 100) : query.limit;
      const queryParams: Record<string, unknown> = {
        limit: fetchLimit,
      };
      if (query.offsetId > 0) {
        queryParams.offsetId = query.offsetId;
      }
      if (!query.includeFiles) {
        queryParams.filter = new Api.InputMessagesFilterVideo();
      }

      const rawMessages = (await client.getMessages(peer, queryParams)) as readonly RawMessageLike[];
      const matched = rawMessages
        .map((msg) => mapMessageToVideoItem(msg, chatId))
        .filter((item): item is NonNullable<typeof item> => item !== null);
      const items = matched.slice(0, query.limit);

      if (matched.length > query.limit && items.length > 0) {
        return {
          items,
          hasMore: true,
          nextOffsetId: items[items.length - 1].id,
        };
      }

      const lastRaw = rawMessages[rawMessages.length - 1];
      const hasMore = rawMessages.length >= fetchLimit && Boolean(lastRaw);

      return {
        items,
        hasMore,
        nextOffsetId: hasMore && lastRaw ? lastRaw.id : null,
      };
    },

    async getVideoThumbnail(chatId: string, messageId: number): Promise<Buffer | null> {
      await ensureSessionRestored();
      const client = requireAuthenticatedClient();
      await fs.mkdir(options.thumbsDir, { recursive: true });
      const safeChatTag = chatId.replace(/[^a-zA-Z0-9_-]/g, '_');
      const cachePath = path.join(options.thumbsDir, `${safeChatTag}_${messageId}.jpg`);

      try {
        return await fs.readFile(cachePath);
      } catch {
        // Not cached yet; fetch thumbnail from Telegram
      }

      const msg = await fetchVideoMessage(client, chatId, messageId);
      const rawThumbs = (
        msg.media as { document?: { thumbs?: readonly { className?: string }[] } } | null
      )?.document?.thumbs;
      const validThumbs = (rawThumbs ?? []).filter((t) => t?.className !== 'PhotoPathSize');
      if (validThumbs.length === 0) {
        return null;
      }

      const thumbIndex = Math.max(0, Math.min(1, validThumbs.length - 1));
      const downloaded = await client.downloadMedia(msg.media, { thumb: thumbIndex });
      if (!Buffer.isBuffer(downloaded) || downloaded.length === 0) {
        return null;
      }

      await fs.writeFile(cachePath, downloaded).catch(() => undefined);
      return downloaded;
    },

    async getVideoMeta(chatId: string, messageId: number): Promise<VideoStreamMeta> {
      await ensureSessionRestored();
      const client = requireAuthenticatedClient();
      const msg = await fetchVideoMessage(client, chatId, messageId);
      const item = mapMessageToVideoItem(msg, chatId);
      if (!item || item.size <= 0) {
        throw new AppError('Unable to determine video size for streaming.', 404);
      }
      return {
        size: item.size,
        mimeType: item.mimeType,
        fileName: item.fileName,
      };
    },

    async *streamVideoAlignedChunks(
      chatId: string,
      messageId: number,
      alignedOffset: number,
    ): AsyncGenerator<Buffer, void, undefined> {
      await ensureSessionRestored();
      const client = requireAuthenticatedClient();
      const msg = await fetchVideoMessage(client, chatId, messageId);

      const iter = client.iterDownload({
        file: msg.media as Api.TypeMessageMedia,
        offset: helpers.returnBigInt(alignedOffset),
        requestSize: MTPROTO_CHUNK_SIZE,
      });

      try {
        for await (const chunk of iter) {
          yield Buffer.from(chunk);
        }
      } finally {
        await iter.close().catch(() => undefined);
      }
    },

    async sendClipToChat(
      targetChatId: string,
      filePath: string,
      caption?: string,
      fileName?: string,
    ): Promise<SendClipResult> {
      await ensureSessionRestored();
      const client = requireAuthenticatedClient();
      const peer = await resolvePeer(client, targetChatId);

      try {
        const sent = await client.sendFile(peer, {
          file: filePath,
          caption: caption || undefined,
          supportsStreaming: true,
          ...(fileName
            ? { attributes: [new Api.DocumentAttributeFilename({ fileName })] }
            : {}),
        });

        return {
          sentMessageId: String(sent.id),
          targetChatId,
        };
      } catch (err) {
        throw mapTelegramAuthError(err);
      }
    },
  };
}

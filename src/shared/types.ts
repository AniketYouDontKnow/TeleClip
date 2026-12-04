export interface ApiMeta {
  readonly hasMore?: boolean;
  readonly nextOffsetId?: number | null;
  readonly total?: number;
}

export interface ApiEnvelope<T> {
  readonly success: boolean;
  readonly data: T | null;
  readonly error: string | null;
  readonly meta?: ApiMeta;
}

export type AuthStage =
  | 'unauthenticated'
  | 'awaiting_code'
  | 'awaiting_password'
  | 'authenticated';

export interface TelegramUserSummary {
  readonly id: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly username: string | null;
  readonly phone: string | null;
}

export interface AuthStatus {
  readonly stage: AuthStage;
  readonly hasConfiguredApiCredentials: boolean;
  readonly defaultApiId: number | null;
  readonly maskedPhone: string | null;
  readonly user: TelegramUserSummary | null;
}

export type ChatKind = 'saved' | 'user' | 'group' | 'channel';

export interface ChatSummary {
  readonly id: string;
  readonly title: string;
  readonly kind: ChatKind;
  readonly unreadCount: number;
  readonly lastMessageDate: string | null;
  readonly username: string | null;
}

export interface VideoItem {
  readonly id: number;
  readonly chatId: string;
  readonly title: string;
  readonly caption: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly size: number;
  readonly duration: number;
  readonly width: number;
  readonly height: number;
  readonly date: string;
  readonly hasThumb: boolean;
}

export interface VideoPage {
  readonly items: readonly VideoItem[];
  readonly hasMore: boolean;
  readonly nextOffsetId: number | null;
}

export type ClipMode = 'fast' | 'accurate';

export interface ClipRequest {
  readonly chatId: string;
  readonly messageId: number;
  readonly startTime: number;
  readonly endTime: number;
  readonly mode: ClipMode;
  readonly title?: string;
}

export interface ClipResult {
  readonly clipId: string;
  readonly fileName: string;
  readonly duration: number;
  readonly size: number;
  readonly downloadUrl: string;
  readonly createdAt: string;
}

export interface SendClipRequest {
  readonly targetChatId: string;
  readonly caption?: string;
}

export interface SendClipResult {
  readonly sentMessageId: string;
  readonly targetChatId: string;
}

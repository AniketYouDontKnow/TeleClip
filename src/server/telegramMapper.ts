import type { ChatKind, ChatSummary, VideoItem } from '../shared/types.js';

export interface RawDialogLike {
  readonly id?: { toString(): string } | string | number | null;
  readonly title?: string | null;
  readonly name?: string | null;
  readonly unreadCount?: number;
  readonly isUser?: boolean;
  readonly isGroup?: boolean;
  readonly isChannel?: boolean;
  readonly date?: number;
  readonly entity?: { readonly username?: string | null } | null;
}

export interface RawDocAttributeLike {
  readonly className?: string;
  readonly duration?: number;
  readonly w?: number;
  readonly h?: number;
  readonly fileName?: string;
  readonly roundMessage?: boolean;
}

export interface RawDocumentLike {
  readonly mimeType?: string;
  readonly size?: { toString(): string } | number | bigint;
  readonly thumbs?: readonly unknown[];
  readonly attributes?: readonly RawDocAttributeLike[];
}

export interface RawMessageLike {
  readonly id: number;
  readonly message?: string;
  readonly date?: number;
  readonly media?: {
    readonly document?: RawDocumentLike | null;
  } | null;
}

const VIDEO_FILE_EXTENSIONS = /\.(mp4|mkv|mov|webm|m4v|avi)$/i;

export function mapDialogToChatSummary(
  dialog: RawDialogLike,
  selfUserId: string | null,
): ChatSummary {
  const rawId = dialog.id != null ? dialog.id.toString() : '';
  const isSavedMessages = Boolean(selfUserId && rawId === selfUserId);

  let kind: ChatKind = 'user';
  if (isSavedMessages) {
    kind = 'saved';
  } else if (dialog.isChannel && !dialog.isGroup) {
    kind = 'channel';
  } else if (dialog.isGroup) {
    kind = 'group';
  }

  const fallbackTitle = isSavedMessages
    ? 'Saved Messages'
    : dialog.title || dialog.name || `Chat ${rawId}`;

  return {
    id: isSavedMessages ? 'me' : rawId,
    title: isSavedMessages ? 'Saved Messages' : fallbackTitle,
    kind,
    unreadCount: Math.max(0, dialog.unreadCount ?? 0),
    lastMessageDate:
      typeof dialog.date === 'number' && dialog.date > 0
        ? new Date(dialog.date * 1000).toISOString()
        : null,
    username: dialog.entity?.username ?? null,
  };
}

export function mapMessageToVideoItem(
  msg: RawMessageLike,
  chatId: string,
): VideoItem | null {
  const doc = msg.media?.document;
  if (!doc) {
    return null;
  }

  const attributes = doc.attributes ?? [];
  const videoAttr = attributes.find((attr) => attr.className === 'DocumentAttributeVideo');
  const fileAttr = attributes.find((attr) => attr.className === 'DocumentAttributeFilename');

  const mimeType = doc.mimeType ?? 'application/octet-stream';
  const fileName = fileAttr?.fileName ?? `video_${msg.id}.mp4`;
  const isVideoMime = mimeType.startsWith('video/') || VIDEO_FILE_EXTENSIONS.test(fileName);

  if (!videoAttr && !isVideoMime) {
    return null;
  }

  const caption = (msg.message ?? '').trim();
  const firstCaptionLine = caption.split('\n')[0]?.trim() ?? '';
  const title = firstCaptionLine || fileAttr?.fileName || `Video #${msg.id}`;

  const rawSize = doc.size != null ? Number(doc.size.toString()) : 0;

  return {
    id: msg.id,
    chatId,
    title,
    caption,
    fileName,
    mimeType: mimeType.startsWith('video/') ? mimeType : 'video/mp4',
    size: Number.isFinite(rawSize) && rawSize >= 0 ? rawSize : 0,
    duration: Math.max(0, Number(videoAttr?.duration ?? 0)),
    width: Math.max(0, Number(videoAttr?.w ?? 0)),
    height: Math.max(0, Number(videoAttr?.h ?? 0)),
    date:
      typeof msg.date === 'number' && msg.date > 0
        ? new Date(msg.date * 1000).toISOString()
        : new Date(0).toISOString(),
    hasThumb: Array.isArray(doc.thumbs) && doc.thumbs.length > 0,
  };
}

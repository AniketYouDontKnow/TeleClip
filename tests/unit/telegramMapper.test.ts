import { describe, it, expect } from 'vitest';
import { mapDialogToChatSummary, mapMessageToVideoItem } from '../../src/server/telegramMapper';

describe('telegramMapper', () => {
  it('maps Saved Messages, channels, groups, and private chats immutably', () => {
    const saved = mapDialogToChatSummary(
      {
        id: { toString: () => '777' },
        title: 'Me',
        unreadCount: 0,
        isUser: true,
        isGroup: false,
        isChannel: false,
        date: 1700000000,
        entity: { username: 'alice' },
      },
      '777',
    );
    expect(saved.id).toBe('me');
    expect(saved.kind).toBe('saved');
    expect(saved.title).toBe('Saved Messages');

    const channel = mapDialogToChatSummary(
      {
        id: { toString: () => '-100555666' },
        title: 'Cinema Archive',
        unreadCount: 4,
        isUser: false,
        isGroup: false,
        isChannel: true,
        date: 1700000100,
        entity: { username: 'cinema_archive' },
      },
      '777',
    );
    expect(channel.id).toBe('-100555666');
    expect(channel.kind).toBe('channel');
    expect(channel.username).toBe('cinema_archive');
    const group = mapDialogToChatSummary(
      {
        id: { toString: () => '-555111' },
        name: 'Editors Room',
        unreadCount: 0,
        isUser: false,
        isGroup: true,
        isChannel: false,
      },
      '777',
    );
    expect(group.kind).toBe('group');
    expect(group.title).toBe('Editors Room');
    expect(group.lastMessageDate).toBeNull();

    const dm = mapDialogToChatSummary(
      {
        id: 888,
        unreadCount: -1,
        isUser: true,
        isGroup: false,
        isChannel: false,
      },
      null,
    );
    expect(dm.kind).toBe('user');
    expect(dm.title).toBe('Chat 888');
    expect(dm.unreadCount).toBe(0);
  });

  it('maps uncompressed video file uploads by extension even without DocumentAttributeVideo', () => {
    const mkvDoc = mapMessageToVideoItem(
      {
        id: 99,
        message: '',
        media: {
          document: {
            mimeType: 'application/octet-stream',
            size: 2048,
            thumbs: [],
            attributes: [{ className: 'DocumentAttributeFilename', fileName: 'movie_cut.mkv' }],
          },
        },
      },
      'me',
    );
    expect(mkvDoc?.title).toBe('movie_cut.mkv');
    expect(mkvDoc?.mimeType).toBe('video/mp4');
    expect(mkvDoc?.hasThumb).toBe(false);

    const pdfDoc = mapMessageToVideoItem(
      {
        id: 100,
        message: 'report',
        media: {
          document: {
            mimeType: 'application/pdf',
            size: 1024,
            attributes: [{ className: 'DocumentAttributeFilename', fileName: 'report.pdf' }],
          },
        },
      },
      'me',
    );
    expect(pdfDoc).toBeNull();
  });

  it('extracts video metadata from Telegram document messages and ignores non-video messages', () => {
    const textOnly = mapMessageToVideoItem(
      { id: 1, message: 'hello', date: 1700000000, media: null },
      '-1001',
    );
    expect(textOnly).toBeNull();

    const videoMsg = mapMessageToVideoItem(
      {
        id: 42,
        message: 'Epic goal clip\nSecond line',
        date: 1700000500,
        media: {
          document: {
            mimeType: 'video/mp4',
            size: { toString: () => '15728640' },
            thumbs: [{ type: 'j' }],
            attributes: [
              { className: 'DocumentAttributeVideo', duration: 34.5, w: 1920, h: 1080, roundMessage: false },
              { className: 'DocumentAttributeFilename', fileName: 'goal_1080p.mp4' },
            ],
          },
        },
      },
      '-1001',
    );

    expect(videoMsg).toEqual({
      id: 42,
      chatId: '-1001',
      title: 'Epic goal clip',
      caption: 'Epic goal clip\nSecond line',
      fileName: 'goal_1080p.mp4',
      mimeType: 'video/mp4',
      size: 15728640,
      duration: 34.5,
      width: 1920,
      height: 1080,
      date: new Date(1700000500 * 1000).toISOString(),
      hasThumb: true,
    });
  });
});

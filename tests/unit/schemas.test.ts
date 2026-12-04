import { describe, it, expect } from 'vitest';
import {
  sendCodeSchema,
  verifyCodeSchema,
  verifyPasswordSchema,
  chatIdParamSchema,
  videosQuerySchema,
  clipRequestSchema,
  sendClipRequestSchema,
  clipIdParamSchema,
} from '../../src/shared/schemas';

describe('validation schemas', () => {
  it('validates and normalizes sendCode payload', () => {
    const parsed = sendCodeSchema.parse({
      apiId: '123456',
      apiHash: '0123456789abcdef0123456789abcdef',
      phoneNumber: ' +1 (415) 555-2671 ',
    });
    expect(parsed.apiId).toBe(123456);
    expect(parsed.phoneNumber).toBe('+14155552671');
  });

  it('rejects invalid phone numbers in sendCodeSchema', () => {
    expect(() => sendCodeSchema.parse({ phoneNumber: 'not-a-phone' })).toThrow();
  });

  it('validates OTP code and 2FA password schemas', () => {
    expect(verifyCodeSchema.parse({ code: ' 12345 ' }).code).toBe('12345');
    expect(() => verifyCodeSchema.parse({ code: 'ab' })).toThrow();
    expect(verifyPasswordSchema.parse({ password: 'secret' }).password).toBe('secret');
    expect(() => verifyPasswordSchema.parse({ password: '' })).toThrow();
  });

  it('accepts "me" and signed numeric Telegram chat IDs while rejecting traversal', () => {
    expect(chatIdParamSchema.parse({ chatId: 'me' }).chatId).toBe('me');
    expect(chatIdParamSchema.parse({ chatId: '-1001982736455' }).chatId).toBe('-1001982736455');
    expect(() => chatIdParamSchema.parse({ chatId: '../etc/passwd' })).toThrow();
  });

  it('coerces videosQuerySchema pagination params with defaults', () => {
    expect(videosQuerySchema.parse({})).toEqual({
      limit: 40,
      offsetId: 0,
      includeFiles: false,
    });
    expect(videosQuerySchema.parse({ limit: '20', offsetId: '105', includeFiles: 'true' })).toEqual({
      limit: 20,
      offsetId: 105,
      includeFiles: true,
    });
  });

  it('validates clipRequestSchema range bounds and duration limits', () => {
    const valid = clipRequestSchema.parse({
      chatId: '-10012345',
      messageId: 42,
      startTime: 5,
      endTime: 20.5,
      mode: 'fast',
      title: 'Highlight',
    });
    expect(valid.endTime - valid.startTime).toBe(15.5);

    // End before start
    expect(() =>
      clipRequestSchema.parse({
        chatId: '-10012345',
        messageId: 42,
        startTime: 20,
        endTime: 10,
        mode: 'fast',
      }),
    ).toThrow();

    // Too short (< 0.5s)
    expect(() =>
      clipRequestSchema.parse({
        chatId: '-10012345',
        messageId: 42,
        startTime: 10,
        endTime: 10.2,
        mode: 'accurate',
      }),
    ).toThrow();
  });

  it('validates sendClipRequestSchema and clipIdParamSchema', () => {
    expect(sendClipRequestSchema.parse({ targetChatId: 'me', caption: 'My clip' })).toEqual({
      targetChatId: 'me',
      caption: 'My clip',
    });
    expect(() => clipIdParamSchema.parse({ clipId: '../../secret' })).toThrow();
    expect(clipIdParamSchema.parse({ clipId: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890' }).clipId).toBe(
      'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
    );
  });
});

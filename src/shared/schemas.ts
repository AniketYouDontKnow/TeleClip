import { z } from 'zod';

const TELEGRAM_CHAT_ID_REGEX = /^(me|-?\d{1,22})$/;
const PHONE_DIGITS_REGEX = /^\+?\d{7,18}$/;
const CLIP_ID_REGEX = /^[a-f0-9-]{8,64}$/i;

const MIN_CLIP_SECONDS = 0.5;
const MAX_CLIP_SECONDS = 3600;
const MAX_VIDEO_TIMESTAMP_SECONDS = 86400;

export const sendCodeSchema = z.object({
  apiId: z.coerce.number().int().positive().optional(),
  apiHash: z
    .string()
    .trim()
    .regex(/^[a-fA-F0-9]{16,64}$/, 'API Hash must be a valid hex string from my.telegram.org')
    .optional(),
  phoneNumber: z
    .string()
    .transform((raw) => raw.replace(/[\s()-]/g, ''))
    .refine((cleaned) => PHONE_DIGITS_REGEX.test(cleaned), {
      message: 'Enter a valid international phone number (e.g. +14155552671)',
    })
    .transform((cleaned) => (cleaned.startsWith('+') ? cleaned : `+${cleaned}`)),
});

export const verifyCodeSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{3,10}$/, 'Verification code must contain 3 to 10 digits'),
});

export const verifyPasswordSchema = z.object({
  password: z.string().min(1, '2FA password is required').max(256),
});

export const chatIdParamSchema = z.object({
  chatId: z.string().regex(TELEGRAM_CHAT_ID_REGEX, 'Invalid Telegram chat ID'),
});

export const videoParamsSchema = z.object({
  chatId: z.string().regex(TELEGRAM_CHAT_ID_REGEX, 'Invalid Telegram chat ID'),
  messageId: z.coerce.number().int().positive('Invalid message ID'),
});

export const videosQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(40),
  offsetId: z.coerce.number().int().min(0).default(0),
  includeFiles: z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((val) => val === true || val === 'true'),
});

export const clipRequestSchema = z
  .object({
    chatId: z.string().regex(TELEGRAM_CHAT_ID_REGEX, 'Invalid Telegram chat ID'),
    messageId: z.coerce.number().int().positive(),
    startTime: z.number().finite().min(0).max(MAX_VIDEO_TIMESTAMP_SECONDS),
    endTime: z.number().finite().positive().max(MAX_VIDEO_TIMESTAMP_SECONDS),
    mode: z.enum(['fast', 'accurate']).default('fast'),
    title: z.string().trim().max(160).optional(),
  })
  .refine((data) => data.endTime > data.startTime, {
    message: 'End time must be greater than start time',
    path: ['endTime'],
  })
  .refine((data) => data.endTime - data.startTime >= MIN_CLIP_SECONDS, {
    message: `Clip must be at least ${MIN_CLIP_SECONDS} seconds long`,
    path: ['endTime'],
  })
  .refine((data) => data.endTime - data.startTime <= MAX_CLIP_SECONDS, {
    message: 'Clip duration cannot exceed 60 minutes',
    path: ['endTime'],
  });

export const sendClipRequestSchema = z.object({
  targetChatId: z.string().regex(TELEGRAM_CHAT_ID_REGEX, 'Invalid target Telegram chat ID'),
  caption: z.string().trim().max(1024).optional(),
});

export const clipIdParamSchema = z.object({
  clipId: z.string().regex(CLIP_ID_REGEX, 'Invalid clip ID'),
});

import crypto from 'node:crypto';
import { Router } from 'express';
import {
  clipIdParamSchema,
  clipRequestSchema,
  sendClipRequestSchema,
} from '../../shared/schemas.js';
import type { ApiEnvelope, ClipResult, SendClipResult } from '../../shared/types.js';
import type { ClipService } from '../clipService.js';
import { pipeTelegramVideoStream } from './chatRoutes.js';
import { AppError, type TelegramGateway } from '../telegramGateway.js';

interface InternalStreamTicket {
  readonly chatId: string;
  readonly messageId: number;
  readonly expiresAt: number;
}

const STREAM_TICKET_TTL_MS = 15 * 60 * 1000;

export function createClipRouters(options: {
  readonly gateway: TelegramGateway;
  readonly clipService: ClipService;
  readonly getInternalBaseUrl: () => string;
}): {
  readonly clipRouter: Router;
  readonly internalStreamRouter: Router;
} {
  let tickets = new Map<string, InternalStreamTicket>();

  function issueStreamTicket(chatId: string, messageId: number): string {
    const token = crypto.randomBytes(32).toString('hex');
    const next = new Map(tickets);
    next.set(token, {
      chatId,
      messageId,
      expiresAt: Date.now() + STREAM_TICKET_TTL_MS,
    });
    tickets = next;
    return token;
  }

  function revokeStreamTicket(token: string): void {
    const next = new Map(tickets);
    next.delete(token);
    tickets = next;
  }

  const internalStreamRouter = Router();

  internalStreamRouter.get('/:token', async (req, res, next) => {
    try {
      const remoteAddr = req.socket?.remoteAddress ?? '';
      const isLoopback =
        remoteAddr === '127.0.0.1' ||
        remoteAddr === '::1' ||
        remoteAddr === '::ffff:127.0.0.1';

      if (!isLoopback) {
        res.status(403).end();
        return;
      }

      const ticket = tickets.get(req.params.token);
      if (!ticket || ticket.expiresAt < Date.now()) {
        res.status(404).end();
        return;
      }

      await pipeTelegramVideoStream(
        req,
        res,
        options.gateway,
        ticket.chatId,
        ticket.messageId,
      );
    } catch (err) {
      if (!res.headersSent) {
        next(err);
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  });

  const clipRouter = Router();

  clipRouter.use(async (_req, _res, next) => {
    try {
      const status = await options.gateway.getAuthStatus();
      if (status.stage !== 'authenticated') {
        throw new AppError('Authentication required. Please log in to Telegram first.', 401);
      }
      next();
    } catch (err) {
      next(err);
    }
  });

  clipRouter.post('/', async (req, res, next) => {
    try {
      const parsed = clipRequestSchema.parse(req.body);
      const token = issueStreamTicket(parsed.chatId, parsed.messageId);
      const inputUrl = `${options.getInternalBaseUrl()}/api/internal/stream/${token}`;

      try {
        const clip = await options.clipService.createClip({
          inputUrl,
          title: parsed.title || `video_${parsed.messageId}`,
          startTime: parsed.startTime,
          endTime: parsed.endTime,
          mode: parsed.mode,
        });

        const body: ApiEnvelope<ClipResult> = {
          success: true,
          data: clip,
          error: null,
        };
        res.status(201).json(body);
      } finally {
        revokeStreamTicket(token);
      }
    } catch (err) {
      next(err);
    }
  });

  clipRouter.get('/:clipId/download', async (req, res, next) => {
    try {
      const { clipId } = clipIdParamSchema.parse(req.params);
      const clip = await options.clipService.getClip(clipId);
      if (!clip) {
        throw new AppError('Clip expired or not found.', 404);
      }

      res.download(clip.filePath, clip.fileName);
    } catch (err) {
      next(err);
    }
  });

  clipRouter.post('/:clipId/send', async (req, res, next) => {
    try {
      const { clipId } = clipIdParamSchema.parse(req.params);
      const payload = sendClipRequestSchema.parse(req.body);
      const clip = await options.clipService.getClip(clipId);
      if (!clip) {
        throw new AppError('Clip expired or not found.', 404);
      }

      const result = await options.gateway.sendClipToChat(
        payload.targetChatId,
        clip.filePath,
        payload.caption,
        clip.fileName,
      );

      const body: ApiEnvelope<SendClipResult> = {
        success: true,
        data: result,
        error: null,
      };
      res.json(body);
    } catch (err) {
      next(err);
    }
  });

  return { clipRouter, internalStreamRouter };
}

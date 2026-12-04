import { Router, type Request, type Response } from 'express';
import {
  chatIdParamSchema,
  videoParamsSchema,
  videosQuerySchema,
} from '../../shared/schemas.js';
import type { ApiEnvelope, ChatSummary, VideoPage } from '../../shared/types.js';
import { computeAlignedChunkPlan, parseHttpRange } from '../rangeParser.js';
import { AppError, type TelegramGateway } from '../telegramGateway.js';

const ALLOWED_STREAM_MIMES = new Set([
  'video/mp4',
  'video/webm',
  'video/ogg',
  'video/quicktime',
  'video/x-matroska',
]);

export async function pipeTelegramVideoStream(
  req: Request,
  res: Response,
  gateway: TelegramGateway,
  chatId: string,
  messageId: number,
): Promise<void> {
  const meta = await gateway.getVideoMeta(chatId, messageId);
  const rangePlan = parseHttpRange(req.headers.range, meta.size);

  if (rangePlan.kind === 'unsatisfiable') {
    res.status(416).setHeader('Content-Range', `bytes */${meta.size}`).end();
    return;
  }

  const chunkPlan = computeAlignedChunkPlan(rangePlan.start, rangePlan.end);

  const safeMime = ALLOWED_STREAM_MIMES.has(meta.mimeType) ? meta.mimeType : 'video/mp4';
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', safeMime);
  res.setHeader('Content-Length', String(rangePlan.contentLength));
  res.setHeader('Cache-Control', 'no-store');

  if (rangePlan.kind === 'partial') {
    res.status(206);
    res.setHeader('Content-Range', `bytes ${rangePlan.start}-${rangePlan.end}/${meta.size}`);
  } else {
    res.status(200);
  }

  if (req.method === 'HEAD') {
    res.end();
    return;
  }

  let closed = false;
  req.on('close', () => {
    closed = true;
  });

  let remainingSkip = chunkPlan.skipFirstChunkBytes;
  let remainingSend = chunkPlan.totalBytesToSend;

  for await (const rawChunk of gateway.streamVideoAlignedChunks(
    chatId,
    messageId,
    chunkPlan.alignedOffset,
  )) {
    if (closed || res.writableEnded || remainingSend <= 0) {
      break;
    }

    let slice = rawChunk;
    if (remainingSkip > 0) {
      if (slice.length <= remainingSkip) {
        remainingSkip -= slice.length;
        continue;
      }
      slice = slice.subarray(remainingSkip);
      remainingSkip = 0;
    }

    if (slice.length > remainingSend) {
      slice = slice.subarray(0, remainingSend);
    }

    remainingSend -= slice.length;

    const canContinue = res.write(slice);
    if (!canContinue && !closed && !res.writableEnded) {
      await new Promise<void>((resolve) => {
        const onDone = (): void => {
          res.off('drain', onDone);
          res.off('close', onDone);
          resolve();
        };
        res.on('drain', onDone);
        res.on('close', onDone);
      });
    }

    if (remainingSend <= 0) {
      break;
    }
  }

  if (!res.writableEnded) {
    res.end();
  }
}

export function createChatRouter(gateway: TelegramGateway): Router {
  const router = Router();

  router.use(async (_req, _res, next) => {
    try {
      const status = await gateway.getAuthStatus();
      if (status.stage !== 'authenticated') {
        throw new AppError('Authentication required. Please log in to Telegram first.', 401);
      }
      next();
    } catch (err) {
      next(err);
    }
  });

  router.get('/', async (_req, res, next) => {
    try {
      const chats = await gateway.listChats();
      const body: ApiEnvelope<readonly ChatSummary[]> = {
        success: true,
        data: chats,
        error: null,
        meta: { total: chats.length },
      };
      res.json(body);
    } catch (err) {
      next(err);
    }
  });

  router.get('/:chatId/videos', async (req, res, next) => {
    try {
      const { chatId } = chatIdParamSchema.parse(req.params);
      const query = videosQuerySchema.parse(req.query);
      const page = await gateway.listVideos(chatId, query);
      const body: ApiEnvelope<VideoPage> = {
        success: true,
        data: page,
        error: null,
        meta: {
          hasMore: page.hasMore,
          nextOffsetId: page.nextOffsetId,
        },
      };
      res.json(body);
    } catch (err) {
      next(err);
    }
  });

  router.get('/:chatId/videos/:messageId/thumb', async (req, res, next) => {
    try {
      const { chatId, messageId } = videoParamsSchema.parse(req.params);
      const thumb = await gateway.getVideoThumbnail(chatId, messageId);
      if (!thumb) {
        res.status(404).end();
        return;
      }
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'private, max-age=86400');
      res.send(thumb);
    } catch (err) {
      next(err);
    }
  });

  router.get('/:chatId/videos/:messageId/stream', async (req, res, next) => {
    try {
      const { chatId, messageId } = videoParamsSchema.parse(req.params);
      await pipeTelegramVideoStream(req, res, gateway, chatId, messageId);
    } catch (err) {
      if (!res.headersSent) {
        next(err);
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  });

  return router;
}

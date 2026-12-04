import fs from 'node:fs';
import path from 'node:path';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { ZodError } from 'zod';
import type { ApiEnvelope } from '../shared/types.js';
import type { ClipService } from './clipService.js';
import { createAuthRouter } from './routes/authRoutes.js';
import { createChatRouter } from './routes/chatRoutes.js';
import { createClipRouters } from './routes/clipRoutes.js';
import { AppError, type TelegramGateway } from './telegramGateway.js';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

function verifySameOriginCsrf(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    next();
    return;
  }

  const origin = req.headers.origin;
  if (origin) {
    try {
      const originUrl = new URL(origin);
      const reqHostHeader = (req.headers.host ?? '').split(':')[0];
      if (!LOCAL_HOSTS.has(originUrl.hostname) && originUrl.hostname !== reqHostHeader) {
        const body: ApiEnvelope<null> = {
          success: false,
          data: null,
          error: 'Cross-origin state-changing request blocked.',
        };
        res.status(403).json(body);
        return;
      }
    } catch {
      const body: ApiEnvelope<null> = {
        success: false,
        data: null,
        error: 'Invalid Origin header.',
      };
      res.status(403).json(body);
      return;
    }
  }

  next();
}

export function createApp(deps: {
  readonly gateway: TelegramGateway;
  readonly clipService: ClipService;
  readonly getInternalBaseUrl: () => string;
  readonly staticDistDir?: string;
}): Express {
  const app = express();
  app.disable('x-powered-by');

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  app.use(express.json({ limit: '64kb' }));
  app.use('/api', verifySameOriginCsrf);

  const { clipRouter, internalStreamRouter } = createClipRouters({
    gateway: deps.gateway,
    clipService: deps.clipService,
    getInternalBaseUrl: deps.getInternalBaseUrl,
  });

  app.use('/api/auth', createAuthRouter(deps.gateway));
  app.use('/api/chats', createChatRouter(deps.gateway));
  app.use('/api/clips', clipRouter);
  app.use('/api/internal/stream', internalStreamRouter);

  if (deps.staticDistDir && fs.existsSync(path.join(deps.staticDistDir, 'index.html'))) {
    app.use(express.static(deps.staticDistDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(deps.staticDistDir!, 'index.html'));
    });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      const message = err.issues.map((issue) => issue.message).join('; ');
      const body: ApiEnvelope<null> = {
        success: false,
        data: null,
        error: message || 'Invalid request input.',
      };
      res.status(400).json(body);
      return;
    }

    if (err instanceof AppError) {
      const body: ApiEnvelope<null> = {
        success: false,
        data: null,
        error: err.message,
      };
      res.status(err.statusCode).json(body);
      return;
    }

    const fallbackMessage =
      err instanceof Error && err.message.startsWith('FFmpeg')
        ? err.message
        : 'An unexpected server error occurred.';

    const body: ApiEnvelope<null> = {
      success: false,
      data: null,
      error: fallbackMessage,
    };
    res.status(500).json(body);
  });

  return app;
}

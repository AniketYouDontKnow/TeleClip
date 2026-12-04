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

function extractHostName(hostHeader: string | undefined): string {
  if (!hostHeader) return '';
  const trimmed = hostHeader.trim().toLowerCase();
  if (trimmed.startsWith('[')) {
    const closeIdx = trimmed.indexOf(']');
    return closeIdx >= 0 ? trimmed.slice(0, closeIdx + 1) : '';
  }
  return trimmed.split(':')[0] ?? '';
}

function verifyLocalHostHeader(req: Request, res: Response, next: NextFunction): void {
  const hostName = extractHostName(req.headers.host);
  if (!LOCAL_HOSTS.has(hostName)) {
    const body: ApiEnvelope<null> = {
      success: false,
      data: null,
      error: 'Forbidden Host header (DNS rebinding protection).',
    };
    res.status(403).json(body);
    return;
  }
  next();
}

function verifySameOriginCsrf(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    next();
    return;
  }

  if (req.headers['sec-fetch-site'] === 'cross-site') {
    const body: ApiEnvelope<null> = {
      success: false,
      data: null,
      error: 'Cross-site request blocked.',
    };
    res.status(403).json(body);
    return;
  }

  const contentType = req.headers['content-type'] ?? '';
  if (!contentType.toLowerCase().includes('application/json')) {
    const body: ApiEnvelope<null> = {
      success: false,
      data: null,
      error: 'JSON Content-Type required for state-changing requests.',
    };
    res.status(415).json(body);
    return;
  }

  const origin = req.headers.origin;
  if (origin) {
    try {
      const originUrl = new URL(origin);
      if (!LOCAL_HOSTS.has(originUrl.hostname.toLowerCase())) {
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

function createWindowRateLimiter(maxRequests: number, windowMs: number) {
  let buckets = new Map<string, { readonly count: number; readonly resetAt: number }>();

  return (req: Request, res: Response, next: NextFunction): void => {
    if (req.method === 'GET') {
      next();
      return;
    }
    const now = Date.now();
    const key = req.socket?.remoteAddress ?? 'local';
    const current = buckets.get(key);

    if (!current || current.resetAt <= now) {
      const nextMap = new Map(buckets);
      nextMap.set(key, { count: 1, resetAt: now + windowMs });
      buckets = nextMap;
      next();
      return;
    }

    if (current.count >= maxRequests) {
      const body: ApiEnvelope<null> = {
        success: false,
        data: null,
        error: 'Too many requests. Please wait briefly before retrying.',
      };
      res.status(429).json(body);
      return;
    }

    const nextMap = new Map(buckets);
    nextMap.set(key, { count: current.count + 1, resetAt: current.resetAt });
    buckets = nextMap;
    next();
  };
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
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    );
    next();
  });

  app.use(verifyLocalHostHeader);
  app.use(express.json({ limit: '64kb' }));
  app.use('/api', verifySameOriginCsrf);

  const authLimiter = createWindowRateLimiter(20, 60_000);
  const clipLimiter = createWindowRateLimiter(30, 60_000);

  const { clipRouter, internalStreamRouter } = createClipRouters({
    gateway: deps.gateway,
    clipService: deps.clipService,
    getInternalBaseUrl: deps.getInternalBaseUrl,
  });

  app.use('/api/auth', authLimiter, createAuthRouter(deps.gateway));
  app.use('/api/chats', createChatRouter(deps.gateway));
  app.use('/api/clips', clipLimiter, clipRouter);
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

    const msg = err instanceof Error ? err.message : '';
    let safeErrorMessage = 'An unexpected server error occurred.';
    let statusCode = 500;

    if (msg.startsWith('Failed to launch FFmpeg')) {
      safeErrorMessage = 'FFmpeg is not installed or could not be started on the server.';
    } else if (msg.startsWith('Too many concurrent clip jobs')) {
      safeErrorMessage = msg;
      statusCode = 429;
    } else if (msg.startsWith('FFmpeg')) {
      safeErrorMessage =
        'FFmpeg failed to clip this video segment. Try switching Clip Engine Mode to Accurate.';
    }

    const body: ApiEnvelope<null> = {
      success: false,
      data: null,
      error: safeErrorMessage,
    };
    res.status(statusCode).json(body);
  });

  return app;
}

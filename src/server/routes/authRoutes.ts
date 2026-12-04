import { Router } from 'express';
import {
  sendCodeSchema,
  verifyCodeSchema,
  verifyPasswordSchema,
} from '../../shared/schemas.js';
import type { ApiEnvelope, AuthStatus } from '../../shared/types.js';
import type { TelegramGateway } from '../telegramGateway.js';

export function createAuthRouter(gateway: TelegramGateway): Router {
  const router = Router();

  router.get('/status', async (_req, res, next) => {
    try {
      const status = await gateway.getAuthStatus();
      const body: ApiEnvelope<AuthStatus> = {
        success: true,
        data: status,
        error: null,
      };
      res.json(body);
    } catch (err) {
      next(err);
    }
  });

  router.post('/send-code', async (req, res, next) => {
    try {
      const parsed = sendCodeSchema.parse(req.body);
      const status = await gateway.sendCode(parsed);
      const body: ApiEnvelope<AuthStatus> = {
        success: true,
        data: status,
        error: null,
      };
      res.json(body);
    } catch (err) {
      next(err);
    }
  });

  router.post('/verify-code', async (req, res, next) => {
    try {
      const parsed = verifyCodeSchema.parse(req.body);
      const status = await gateway.verifyCode(parsed.code);
      const body: ApiEnvelope<AuthStatus> = {
        success: true,
        data: status,
        error: null,
      };
      res.json(body);
    } catch (err) {
      next(err);
    }
  });

  router.post('/verify-password', async (req, res, next) => {
    try {
      const parsed = verifyPasswordSchema.parse(req.body);
      const status = await gateway.verifyPassword(parsed.password);
      const body: ApiEnvelope<AuthStatus> = {
        success: true,
        data: status,
        error: null,
      };
      res.json(body);
    } catch (err) {
      next(err);
    }
  });

  router.post('/logout', async (_req, res, next) => {
    try {
      await gateway.logout();
      const status = await gateway.getAuthStatus();
      const body: ApiEnvelope<AuthStatus> = {
        success: true,
        data: status,
        error: null,
      };
      res.json(body);
    } catch (err) {
      next(err);
    }
  });

  return router;
}

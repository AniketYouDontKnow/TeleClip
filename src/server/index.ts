import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApp } from './app.js';
import { createClipService } from './clipService.js';
import { loadServerConfig } from './config.js';
import { createSessionStore } from './sessionStore.js';
import { createTelegramGateway } from './telegramGateway.js';

try {
  process.loadEnvFile?.();
} catch {
  // Optional .env file not present; continue with environment defaults
}

const config = loadServerConfig();

const sessionStore = createSessionStore({
  dataDir: config.dataDir,
  secret: config.sessionSecret,
});

const gateway = createTelegramGateway({
  sessionStore,
  thumbsDir: config.thumbsDir,
  defaultApiId: config.defaultApiId,
  defaultApiHash: config.defaultApiHash,
});

const clipService = createClipService({
  clipsDir: config.clipsDir,
});

let boundPort = config.port;

const app = createApp({
  gateway,
  clipService,
  getInternalBaseUrl: () => `http://127.0.0.1:${boundPort}`,
  staticDistDir: path.resolve('dist'),
});

const server = app.listen(config.port, '127.0.0.1', () => {
  const addr = server.address() as AddressInfo | null;
  if (addr && typeof addr === 'object') {
    boundPort = addr.port;
  }
  process.stdout.write(`TeleClip API server listening on http://127.0.0.1:${boundPort}\n`);
});

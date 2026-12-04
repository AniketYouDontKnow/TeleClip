import path from 'node:path';

export interface ServerConfig {
  readonly port: number;
  readonly dataDir: string;
  readonly clipsDir: string;
  readonly thumbsDir: string;
  readonly defaultApiId: number | null;
  readonly defaultApiHash: string | null;
  readonly sessionSecret: string | undefined;
}

export function loadServerConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const parsedPort = Number(env.PORT || 3001);
  const port = Number.isInteger(parsedPort) && parsedPort > 0 ? parsedPort : 3001;
  const dataDir = path.resolve(env.DATA_DIR || '.data');
  const rawApiId = env.TELEGRAM_API_ID ? Number(env.TELEGRAM_API_ID) : Number.NaN;

  return {
    port,
    dataDir,
    clipsDir: path.join(dataDir, 'clips'),
    thumbsDir: path.join(dataDir, 'thumbs'),
    defaultApiId: Number.isInteger(rawApiId) && rawApiId > 0 ? rawApiId : null,
    defaultApiHash: env.TELEGRAM_API_HASH?.trim() || null,
    sessionSecret: env.SESSION_SECRET?.trim() || undefined,
  };
}

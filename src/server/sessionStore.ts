import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export interface PersistedTelegramSession {
  readonly apiId: number;
  readonly apiHash: string;
  readonly sessionString: string;
}

export interface SessionStore {
  load(): Promise<PersistedTelegramSession | null>;
  save(session: PersistedTelegramSession): Promise<void>;
  clear(): Promise<void>;
}

const SESSION_FILE = 'session.enc';
const KEY_FILE = '.master.key';
const AES_ALGO = 'aes-256-gcm';
const IV_LENGTH = 12;

export function maskPhoneNumber(phone: string): string {
  const trimmed = phone.trim();
  if (trimmed.length <= 6) {
    return '****';
  }
  const prefix = trimmed.slice(0, 3);
  const suffix = trimmed.slice(-4);
  const hiddenCount = Math.max(4, trimmed.length - 7);
  return `${prefix}${'*'.repeat(hiddenCount)}${suffix}`;
}

async function resolveEncryptionKey(dataDir: string, explicitSecret?: string): Promise<Buffer> {
  await fs.mkdir(dataDir, { recursive: true });
  if (explicitSecret) {
    return crypto.scryptSync(explicitSecret, 'teleclip-session-salt-v1', 32);
  }

  const keyPath = path.join(dataDir, KEY_FILE);
  try {
    const existingHex = (await fs.readFile(keyPath, 'utf8')).trim();
    if (existingHex.length === 64) {
      return Buffer.from(existingHex, 'hex');
    }
  } catch {
    // Key does not exist yet; generate a new random 256-bit key below
  }

  const generated = crypto.randomBytes(32);
  await fs.writeFile(keyPath, generated.toString('hex'), { mode: 0o600 });
  return generated;
}

export function createSessionStore(options: {
  readonly dataDir: string;
  readonly secret?: string;
}): SessionStore {
  const sessionPath = path.join(options.dataDir, SESSION_FILE);

  return {
    async load(): Promise<PersistedTelegramSession | null> {
      try {
        const raw = await fs.readFile(sessionPath, 'utf8');
        const envelope = JSON.parse(raw) as { iv: string; tag: string; ciphertext: string };
        const key = await resolveEncryptionKey(options.dataDir, options.secret);

        const decipher = crypto.createDecipheriv(
          AES_ALGO,
          key,
          Buffer.from(envelope.iv, 'base64'),
        );
        decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));

        const decrypted = Buffer.concat([
          decipher.update(Buffer.from(envelope.ciphertext, 'base64')),
          decipher.final(),
        ]).toString('utf8');

        const parsed = JSON.parse(decrypted) as PersistedTelegramSession;
        if (!parsed.apiId || !parsed.apiHash || !parsed.sessionString) {
          return null;
        }

        return {
          apiId: Number(parsed.apiId),
          apiHash: String(parsed.apiHash),
          sessionString: String(parsed.sessionString),
        };
      } catch {
        return null;
      }
    },

    async save(session: PersistedTelegramSession): Promise<void> {
      const key = await resolveEncryptionKey(options.dataDir, options.secret);
      const iv = crypto.randomBytes(IV_LENGTH);
      const cipher = crypto.createCipheriv(AES_ALGO, key, iv);

      const plaintext = JSON.stringify({
        apiId: session.apiId,
        apiHash: session.apiHash,
        sessionString: session.sessionString,
      });

      const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
      const tag = cipher.getAuthTag();

      const serialized = JSON.stringify({
        iv: iv.toString('base64'),
        tag: tag.toString('base64'),
        ciphertext: ciphertext.toString('base64'),
      });

      await fs.mkdir(options.dataDir, { recursive: true });
      await fs.writeFile(sessionPath, serialized, { mode: 0o600 });
    },

    async clear(): Promise<void> {
      await fs.rm(sessionPath, { force: true });
    },
  };
}

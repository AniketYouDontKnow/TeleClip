import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createSessionStore, maskPhoneNumber } from '../../src/server/sessionStore';

describe('encrypted sessionStore', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'teleclip-session-test-'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('encrypts credentials and session at rest and decrypts them cleanly', async () => {
    const store = createSessionStore({ dataDir: tempDir, secret: 'unit-test-secret-key' });
    expect(await store.load()).toBeNull();

    await store.save({
      apiId: 987654,
      apiHash: 'abcdef0123456789abcdef0123456789',
      sessionString: '1BVtsO8Bu7SessionPayloadSecret',
    });

    const rawOnDisk = await fs.readFile(path.join(tempDir, 'session.enc'), 'utf8');
    expect(rawOnDisk).not.toContain('1BVtsO8Bu7SessionPayloadSecret');
    expect(rawOnDisk).not.toContain('abcdef0123456789abcdef0123456789');

    const loaded = await store.load();
    expect(loaded).toEqual({
      apiId: 987654,
      apiHash: 'abcdef0123456789abcdef0123456789',
      sessionString: '1BVtsO8Bu7SessionPayloadSecret',
    });

    await store.clear();
    expect(await store.load()).toBeNull();
  });

  it('auto-generates a persistent local key when no secret env var is provided', async () => {
    const storeA = createSessionStore({ dataDir: tempDir });
    await storeA.save({
      apiId: 111222,
      apiHash: '00112233445566778899aabbccddeeff',
      sessionString: 'persisted-session',
    });

    const storeB = createSessionStore({ dataDir: tempDir });
    const loaded = await storeB.load();
    expect(loaded?.sessionString).toBe('persisted-session');
  });

  it('masks phone numbers safely for UI display', () => {
    expect(maskPhoneNumber('+919876543210')).toBe('+91******3210');
    expect(maskPhoneNumber('+1415')).toBe('****');
  });
});

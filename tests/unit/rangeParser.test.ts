import { describe, it, expect } from 'vitest';
import {
  MTPROTO_CHUNK_SIZE,
  parseHttpRange,
  computeAlignedChunkPlan,
} from '../../src/server/rangeParser';

describe('HTTP Range and MTProto chunk alignment', () => {
  it('returns full response plan when Range header is absent', () => {
    expect(parseHttpRange(undefined, 1000)).toEqual({
      kind: 'full',
      start: 0,
      end: 999,
      contentLength: 1000,
    });
  });

  it('parses open-ended and bounded byte ranges', () => {
    expect(parseHttpRange('bytes=0-', 5000)).toEqual({
      kind: 'partial',
      start: 0,
      end: 4999,
      contentLength: 5000,
    });

    expect(parseHttpRange('bytes=100-299', 5000)).toEqual({
      kind: 'partial',
      start: 100,
      end: 299,
      contentLength: 200,
    });
  });

  it('parses suffix byte ranges and clamps oversized end bounds', () => {
    expect(parseHttpRange('bytes=-400', 1000)).toEqual({
      kind: 'partial',
      start: 600,
      end: 999,
      contentLength: 400,
    });

    expect(parseHttpRange('bytes=900-9999', 1000)).toEqual({
      kind: 'partial',
      start: 900,
      end: 999,
      contentLength: 100,
    });
  });

  it('marks out-of-bounds or malformed ranges as unsatisfiable', () => {
    expect(parseHttpRange('bytes=1000-1200', 1000)).toEqual({ kind: 'unsatisfiable' });
    expect(parseHttpRange('bytes=500-200', 1000)).toEqual({ kind: 'unsatisfiable' });
    expect(parseHttpRange('items=0-10', 1000)).toEqual({ kind: 'unsatisfiable' });
    expect(parseHttpRange('bytes=-0', 1000)).toEqual({ kind: 'unsatisfiable' });
    expect(parseHttpRange('bytes=0-10', 0)).toEqual({ kind: 'unsatisfiable' });
  });

  it('aligns offsets down to 512 KB boundaries for MTProto getFile compatibility', () => {
    expect(MTPROTO_CHUNK_SIZE).toBe(512 * 1024);
    const plan = computeAlignedChunkPlan(600_000, 699_999);
    expect(plan.alignedOffset).toBe(524_288);
    expect(plan.skipFirstChunkBytes).toBe(600_000 - 524_288);
    expect(plan.totalBytesToSend).toBe(100_000);
  });
});

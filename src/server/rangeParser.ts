export const MTPROTO_CHUNK_SIZE = 512 * 1024; // 512 KB (divides 1 MB evenly for MTProto upload.getFile)

export type ParsedHttpRange =
  | {
      readonly kind: 'full';
      readonly start: 0;
      readonly end: number;
      readonly contentLength: number;
    }
  | {
      readonly kind: 'partial';
      readonly start: number;
      readonly end: number;
      readonly contentLength: number;
    }
  | {
      readonly kind: 'unsatisfiable';
    };

export interface AlignedChunkPlan {
  readonly alignedOffset: number;
  readonly skipFirstChunkBytes: number;
  readonly totalBytesToSend: number;
}

export function parseHttpRange(rangeHeader: string | undefined, totalSize: number): ParsedHttpRange {
  if (!Number.isFinite(totalSize) || totalSize <= 0) {
    return { kind: 'unsatisfiable' };
  }

  if (!rangeHeader || !rangeHeader.trim()) {
    return {
      kind: 'full',
      start: 0,
      end: totalSize - 1,
      contentLength: totalSize,
    };
  }

  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) {
    return { kind: 'unsatisfiable' };
  }

  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) {
    return { kind: 'unsatisfiable' };
  }

  let start: number;
  let end: number;

  if (!rawStart) {
    const suffixLength = Number(rawEnd);
    if (!Number.isInteger(suffixLength) || suffixLength <= 0) {
      return { kind: 'unsatisfiable' };
    }
    start = Math.max(0, totalSize - suffixLength);
    end = totalSize - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd ? Math.min(Number(rawEnd), totalSize - 1) : totalSize - 1;
  }

  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    start >= totalSize ||
    start > end
  ) {
    return { kind: 'unsatisfiable' };
  }

  return {
    kind: 'partial',
    start,
    end,
    contentLength: end - start + 1,
  };
}

export function computeAlignedChunkPlan(
  start: number,
  end: number,
  chunkSize = MTPROTO_CHUNK_SIZE,
): AlignedChunkPlan {
  const alignedOffset = Math.floor(start / chunkSize) * chunkSize;
  const skipFirstChunkBytes = start - alignedOffset;
  const totalBytesToSend = end - start + 1;

  return {
    alignedOffset,
    skipFirstChunkBytes,
    totalBytesToSend,
  };
}

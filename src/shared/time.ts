const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3600;
const BYTES_PER_KB = 1024;
const BYTES_PER_MB = 1024 * 1024;
const BYTES_PER_GB = 1024 * 1024 * 1024;

function padTwo(value: number): string {
  return String(Math.floor(value)).padStart(2, '0');
}

export function formatTimestamp(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const hours = Math.floor(safe / SECONDS_PER_HOUR);
  const minutes = Math.floor((safe % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE);
  const secs = safe % SECONDS_PER_MINUTE;

  if (hours > 0) {
    return `${padTwo(hours)}:${padTwo(minutes)}:${padTwo(secs)}`;
  }
  return `${padTwo(minutes)}:${padTwo(secs)}`;
}

export function formatTimestampPrecise(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 10) / 10 : 0;
  const whole = Math.floor(safe);
  const tenths = Math.round((safe - whole) * 10);
  return `${formatTimestamp(whole)}.${tenths}`;
}

export function parseTimestamp(input: string): number | null {
  const trimmed = input.trim();
  if (!trimmed) {
    return null;
  }

  const parts = trimmed.split(':');
  if (parts.length > 3) {
    return null;
  }

  if (parts.length === 1) {
    const num = Number(parts[0]);
    if (!Number.isFinite(num) || num < 0) {
      return null;
    }
    return Math.round(num * 1000) / 1000;
  }

  const parsedParts = parts.map((part) => Number(part));
  if (parsedParts.some((n) => !Number.isFinite(n) || n < 0)) {
    return null;
  }

  if (parts.length === 2) {
    const [minutes, seconds] = parsedParts;
    if (!Number.isInteger(minutes) || seconds >= SECONDS_PER_MINUTE) {
      return null;
    }
    return Math.round((minutes * SECONDS_PER_MINUTE + seconds) * 1000) / 1000;
  }

  const [hours, minutes, seconds] = parsedParts;
  if (
    !Number.isInteger(hours) ||
    !Number.isInteger(minutes) ||
    minutes >= SECONDS_PER_MINUTE ||
    seconds >= SECONDS_PER_MINUTE
  ) {
    return null;
  }

  return Math.round((hours * SECONDS_PER_HOUR + minutes * SECONDS_PER_MINUTE + seconds) * 1000) / 1000;
}

export function clampClipRange(
  start: number,
  end: number,
  maxDuration: number,
  minGap = 0.5,
): { readonly start: number; readonly end: number } {
  const safeMax = Math.max(minGap, Number.isFinite(maxDuration) ? maxDuration : minGap);
  const clampedStart = Math.max(0, Math.min(Number.isFinite(start) ? start : 0, safeMax));
  const clampedEnd = Math.max(0, Math.min(Number.isFinite(end) ? end : safeMax, safeMax));

  let nextStart = Math.min(clampedStart, clampedEnd);
  let nextEnd = Math.max(clampedStart, clampedEnd);

  if (nextEnd - nextStart < minGap) {
    if (nextStart + minGap <= safeMax) {
      nextEnd = nextStart + minGap;
    } else {
      nextEnd = safeMax;
      nextStart = Math.max(0, safeMax - minGap);
    }
  }

  return {
    start: Math.round(nextStart * 100) / 100,
    end: Math.round(nextEnd * 100) / 100,
  };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }
  if (bytes < BYTES_PER_KB) {
    return `${Math.round(bytes)} B`;
  }
  if (bytes < BYTES_PER_MB) {
    return `${(bytes / BYTES_PER_KB).toFixed(1)} KB`;
  }
  if (bytes < BYTES_PER_GB) {
    return `${(bytes / BYTES_PER_MB).toFixed(1)} MB`;
  }
  return `${(bytes / BYTES_PER_GB).toFixed(2)} GB`;
}

function formatRangeTag(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = String(Math.floor(safe / SECONDS_PER_MINUTE)).padStart(2, '0');
  const secs = String(safe % SECONDS_PER_MINUTE).padStart(2, '0');
  return `${mins}m${secs}s`;
}

export function sanitizeClipFileName(title: string, start: number, end: number): string {
  const withoutExt = title.replace(/\.[a-z0-9]{2,5}$/i, '');
  const cleanBase = withoutExt
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);

  const safeTitle = cleanBase || 'telegram_clip';
  return `${safeTitle}_${formatRangeTag(start)}-${formatRangeTag(end)}.mp4`;
}

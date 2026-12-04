import { describe, it, expect } from 'vitest';
import {
  formatTimestamp,
  formatTimestampPrecise,
  parseTimestamp,
  clampClipRange,
  formatBytes,
  sanitizeClipFileName,
} from '../../src/shared/time';

describe('time utilities', () => {
  describe('formatTimestamp', () => {
    it('formats sub-hour durations as MM:SS', () => {
      expect(formatTimestamp(0)).toBe('00:00');
      expect(formatTimestamp(65)).toBe('01:05');
      expect(formatTimestamp(3599)).toBe('59:59');
    });

    it('formats hour+ durations as HH:MM:SS', () => {
      expect(formatTimestamp(3600)).toBe('01:00:00');
      expect(formatTimestamp(3661)).toBe('01:01:01');
    });

    it('clamps negative or non-finite values to 00:00', () => {
      expect(formatTimestamp(-10)).toBe('00:00');
      expect(formatTimestamp(Number.NaN)).toBe('00:00');
    });
  });

  describe('formatTimestampPrecise', () => {
    it('includes tenths of a second for trimmer precision', () => {
      expect(formatTimestampPrecise(12.4)).toBe('00:12.4');
      expect(formatTimestampPrecise(3661.75)).toBe('01:01:01.8');
    });
  });

  describe('parseTimestamp', () => {
    it('parses plain seconds, MM:SS, and HH:MM:SS.ms', () => {
      expect(parseTimestamp('42.5')).toBe(42.5);
      expect(parseTimestamp('01:30')).toBe(90);
      expect(parseTimestamp('01:02:03.5')).toBe(3723.5);
    });

    it('returns null for invalid, empty, or out-of-range minute/second strings', () => {
      expect(parseTimestamp('')).toBeNull();
      expect(parseTimestamp('abc')).toBeNull();
      expect(parseTimestamp('-5')).toBeNull();
      expect(parseTimestamp('01:75')).toBeNull();
      expect(parseTimestamp('1:2:3:4')).toBeNull();
    });
  });

  describe('clampClipRange', () => {
    it('returns a new immutable object clamped within [0, maxDuration]', () => {
      const result = clampClipRange(-5, 150, 120);
      expect(result).toEqual({ start: 0, end: 120 });
    });

    it('enforces minimum gap when start and end overlap', () => {
      expect(clampClipRange(10, 10.1, 60, 0.5)).toEqual({ start: 10, end: 10.5 });
      expect(clampClipRange(59.8, 59.9, 60, 0.5)).toEqual({ start: 59.5, end: 60 });
    });
  });

  describe('formatBytes', () => {
    it('formats bytes into B, KB, MB, and GB', () => {
      expect(formatBytes(0)).toBe('0 B');
      expect(formatBytes(512)).toBe('512 B');
      expect(formatBytes(2048)).toBe('2.0 KB');
      expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
      expect(formatBytes(1.5 * 1024 * 1024 * 1024)).toBe('1.50 GB');
    });
  });

  describe('sanitizeClipFileName', () => {
    it('strips unsafe path characters and appends timestamp range', () => {
      const name = sanitizeClipFileName('../../My Cool: Video!?.mp4', 10, 25.4);
      expect(name).not.toContain('..');
      expect(name).not.toContain('/');
      expect(name).not.toContain(':');
      expect(name.endsWith('.mp4')).toBe(true);
      expect(name).toContain('My_Cool_Video');
    });
  });
});

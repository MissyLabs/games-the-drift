/**
 * Tests for the empty pattern guard in countPatternOccurrences.
 *
 * Verifies that the infinite loop fix works correctly.
 */

import { describe, it, expect } from 'vitest';
import { countPatternOccurrences } from '../src/host/challenge-generator.js';

describe('countPatternOccurrences empty pattern guard', () => {
  it('returns 0 for empty pattern', () => {
    const hash = Buffer.alloc(32, 0xFF);
    expect(countPatternOccurrences(hash, '')).toBe(0);
  });

  it('returns 0 for pattern not found', () => {
    const hash = Buffer.alloc(32, 0x00);
    expect(countPatternOccurrences(hash, 'ff')).toBe(0);
  });

  it('counts single occurrence', () => {
    const hash = Buffer.alloc(32, 0);
    hash[0] = 0xAB;
    expect(countPatternOccurrences(hash, 'ab')).toBe(1);
  });

  it('counts multiple non-overlapping occurrences', () => {
    const hash = Buffer.from('abab'.repeat(8), 'hex');
    expect(countPatternOccurrences(hash, 'ab')).toBe(16);
  });

  it('handles case-insensitive matching', () => {
    const hash = Buffer.from('AABB', 'hex');
    expect(countPatternOccurrences(hash, 'aa')).toBe(1);
    expect(countPatternOccurrences(hash, 'AA')).toBe(1);
    expect(countPatternOccurrences(hash, 'Aa')).toBe(1);
  });
});

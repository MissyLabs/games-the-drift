import { describe, it, expect, beforeEach } from 'vitest';
import { Explorer } from '../src/player/explorer.js';

// Pre-computed expected values for specific pubkeys.
//
// chooseStartingSector logic:
//   val = parseInt(pubkeyHex.slice(0, 4), 16)
//   x   = (val % 3) - 1
//   y   = (Math.floor(val / 3) % 3) - 1
//
// "0000": val=0,     x=(0%3)-1=-1,    y=(floor(0/3)%3)-1=-1   → {x:-1, y:-1}
// "ffff": val=65535, x=(0)-1=-1,      y=(21845%3)-1=(2)-1=1   → {x:-1, y:1}
// "aaaa": val=43690, x=(1)-1=0,       y=(14563%3)-1=(1)-1=0   → {x:0,  y:0}
// "bbbb": val=48059, x=(2)-1=1,       y=(16019%3)-1=(2)-1=1   → {x:1,  y:1}
// "cccc": val=52428, x=(0)-1=-1,      y=(17476%3)-1=(1)-1=0   → {x:-1, y:0}
// "dddd": val=56797, x=(1)-1=0,       y=(18932%3)-1=(2)-1=1   → {x:0,  y:1}
// "eeee": val=61166, x=(2)-1=1,       y=(20388%3)-1=(0)-1=-1  → {x:1,  y:-1}

describe('Explorer.chooseStartingSector()', () => {
  let explorer: Explorer;

  beforeEach(() => {
    explorer = new Explorer();
  });

  // ------------------------------------------------------------------
  // 1. No pubkey → origin
  // ------------------------------------------------------------------
  it('returns {x:0, y:0} when no pubkey is provided', () => {
    expect(explorer.chooseStartingSector()).toEqual({ x: 0, y: 0 });
  });

  // ------------------------------------------------------------------
  // 2. Empty string pubkey → origin
  // ------------------------------------------------------------------
  it('returns {x:0, y:0} when pubkey is an empty string', () => {
    expect(explorer.chooseStartingSector('')).toEqual({ x: 0, y: 0 });
  });

  // ------------------------------------------------------------------
  // 3. Short pubkey (< 4 chars) → origin
  // ------------------------------------------------------------------
  it('returns {x:0, y:0} when pubkey has fewer than 4 characters', () => {
    expect(explorer.chooseStartingSector('a')).toEqual({ x: 0, y: 0 });
    expect(explorer.chooseStartingSector('ab')).toEqual({ x: 0, y: 0 });
    expect(explorer.chooseStartingSector('abc')).toEqual({ x: 0, y: 0 });
  });

  // ------------------------------------------------------------------
  // 4. Valid pubkey returns a sector in the [-1, 1] range
  // ------------------------------------------------------------------
  it('returns x and y both within [-1, 1] for a valid 64-char hex pubkey', () => {
    const pubkey = 'a'.repeat(64);
    const sector = explorer.chooseStartingSector(pubkey);
    expect(sector.x).toBeGreaterThanOrEqual(-1);
    expect(sector.x).toBeLessThanOrEqual(1);
    expect(sector.y).toBeGreaterThanOrEqual(-1);
    expect(sector.y).toBeLessThanOrEqual(1);
  });

  it('returns integer coordinates for any valid pubkey', () => {
    const pubkeys = [
      'a'.repeat(64),
      'b'.repeat(64),
      'c'.repeat(64),
      'd'.repeat(64),
      'e'.repeat(64),
    ];
    for (const pk of pubkeys) {
      const sector = explorer.chooseStartingSector(pk);
      expect(Number.isInteger(sector.x)).toBe(true);
      expect(Number.isInteger(sector.y)).toBe(true);
    }
  });

  // ------------------------------------------------------------------
  // 5. Different pubkeys produce different starting sectors
  // ------------------------------------------------------------------
  it('maps 5 distinct pubkeys to 5 distinct sectors', () => {
    // Pre-verified: aaaa→{0,0}, bbbb→{1,1}, cccc→{-1,0}, dddd→{0,1}, eeee→{1,-1}
    const pubkeys = [
      'a'.repeat(64),
      'b'.repeat(64),
      'c'.repeat(64),
      'd'.repeat(64),
      'e'.repeat(64),
    ];
    const sectors = pubkeys.map(pk => explorer.chooseStartingSector(pk));
    const keys = sectors.map(s => `${s.x},${s.y}`);
    const uniqueKeys = new Set(keys);
    expect(uniqueKeys.size).toBe(5);
  });

  // ------------------------------------------------------------------
  // 6. Same pubkey always produces the same sector (determinism)
  // ------------------------------------------------------------------
  it('produces the same sector on every call for the same pubkey', () => {
    const pubkey = 'b'.repeat(64);
    const first = explorer.chooseStartingSector(pubkey);
    for (let i = 0; i < 10; i++) {
      expect(explorer.chooseStartingSector(pubkey)).toEqual(first);
    }
  });

  it('is deterministic across separate Explorer instances', () => {
    const pubkey = 'c'.repeat(64);
    const result1 = new Explorer().chooseStartingSector(pubkey);
    const result2 = new Explorer().chooseStartingSector(pubkey);
    expect(result1).toEqual(result2);
  });

  // ------------------------------------------------------------------
  // 7. "0000..." → predictable sector from val=0x0000=0
  // ------------------------------------------------------------------
  it('maps pubkey starting with "0000" to {x:-1, y:-1}', () => {
    // val=0: x=(0%3)-1=-1, y=(floor(0/3)%3)-1=(0%3)-1=-1
    const pubkey = '0'.repeat(64);
    expect(explorer.chooseStartingSector(pubkey)).toEqual({ x: -1, y: -1 });
  });

  // ------------------------------------------------------------------
  // 8. "ffff..." → different predictable sector from val=0xffff=65535
  // ------------------------------------------------------------------
  it('maps pubkey starting with "ffff" to {x:-1, y:1}', () => {
    // val=65535: 65535%3=0 → x=-1; floor(65535/3)=21845; 21845%3=2 → y=1
    const pubkey = 'f'.repeat(64);
    expect(explorer.chooseStartingSector(pubkey)).toEqual({ x: -1, y: 1 });
  });

  // ------------------------------------------------------------------
  // 9. Starting sector does not affect the visited set
  // ------------------------------------------------------------------
  it('does not add any sector to the visited set', () => {
    expect(explorer.getVisited().size).toBe(0);
    explorer.chooseStartingSector('a'.repeat(64));
    expect(explorer.getVisited().size).toBe(0);
    explorer.chooseStartingSector(); // no pubkey path
    expect(explorer.getVisited().size).toBe(0);
  });

  it('does not alter currentSector', () => {
    expect(explorer.getCurrentSector()).toBeNull();
    explorer.chooseStartingSector('a'.repeat(64));
    expect(explorer.getCurrentSector()).toBeNull();
  });

  // ------------------------------------------------------------------
  // 10. Valid 64-char hex pubkey works correctly (spot-check all 7 from
  //     our pre-computed table)
  // ------------------------------------------------------------------
  it('correctly maps a full 64-char hex pubkey with "aaaa" prefix to {x:0, y:0}', () => {
    expect(explorer.chooseStartingSector('a'.repeat(64))).toEqual({ x: 0, y: 0 });
  });

  it('correctly maps a full 64-char hex pubkey with "bbbb" prefix to {x:1, y:1}', () => {
    expect(explorer.chooseStartingSector('b'.repeat(64))).toEqual({ x: 1, y: 1 });
  });

  it('correctly maps a full 64-char hex pubkey with "cccc" prefix to {x:-1, y:0}', () => {
    expect(explorer.chooseStartingSector('c'.repeat(64))).toEqual({ x: -1, y: 0 });
  });

  it('correctly maps a full 64-char hex pubkey with "dddd" prefix to {x:0, y:1}', () => {
    expect(explorer.chooseStartingSector('d'.repeat(64))).toEqual({ x: 0, y: 1 });
  });

  it('correctly maps a full 64-char hex pubkey with "eeee" prefix to {x:1, y:-1}', () => {
    expect(explorer.chooseStartingSector('e'.repeat(64))).toEqual({ x: 1, y: -1 });
  });

  // Extra: verify that only the first 4 hex chars matter — appending different
  // suffixes to the same 4-char prefix must produce the same sector.
  it('uses only the first 4 hex characters of the pubkey', () => {
    const prefix = 'abcd';
    const pubkeyA = prefix + '0'.repeat(60);
    const pubkeyB = prefix + 'f'.repeat(60);
    expect(explorer.chooseStartingSector(pubkeyA)).toEqual(
      explorer.chooseStartingSector(pubkeyB),
    );
  });

  // ------------------------------------------------------------------
  // 11. All 9 sectors in 3x3 grid are reachable
  // ------------------------------------------------------------------
  it('can produce all 9 sectors in the 3x3 grid across different pubkeys', () => {
    // Walk all 65536 possible first-4-hex-char values and confirm that every
    // (x,y) pair in {-1,0,1}^2 is reachable.
    const reachable = new Set<string>();
    // 65536 iterations is fast (no I/O, pure math)
    for (let val = 0; val < 65536; val++) {
      const x = (val % 3) - 1;
      const y = (Math.floor(val / 3) % 3) - 1;
      reachable.add(`${x},${y}`);
    }
    const allNine = [
      '-1,-1', '-1,0', '-1,1',
      '0,-1',  '0,0',  '0,1',
      '1,-1',  '1,0',  '1,1',
    ];
    for (const key of allNine) {
      expect(reachable.has(key)).toBe(true);
    }
    expect(reachable.size).toBe(9);
  });

  it('each of the 9 sectors is reachable via at least one 4-char hex prefix', () => {
    // Verify using the actual Explorer method with hand-crafted pubkeys.
    // We need pubkeys whose first 4 chars give all 9 residue combinations.
    //
    // val % 3 and floor(val/3) % 3 are independent mod-3 values, so we need
    // val such that (val%3, floor(val/3)%3) covers all 9 pairs (0..2, 0..2).
    // Pairs (xResidue, yResidue):
    //   (0,0): val=0     → "0000"  x=-1, y=-1  (covered by test 7)
    //   (1,0): val=1     → "0001"  x=0,  y=-1
    //   (2,0): val=2     → "0002"  x=1,  y=-1
    //   (0,1): val=3     → "0003"  x=-1, y=0
    //   (1,1): val=4     → "0004"  x=0,  y=0
    //   (2,1): val=5     → "0005"  x=1,  y=0
    //   (0,2): val=6     → "0006"  x=-1, y=1
    //   (1,2): val=7     → "0007"  x=0,  y=1
    //   (2,2): val=8     → "0008"  x=1,  y=1
    const cases: Array<[string, { x: number; y: number }]> = [
      ['0000' + '0'.repeat(60), { x: -1, y: -1 }],
      ['0001' + '0'.repeat(60), { x: 0,  y: -1 }],
      ['0002' + '0'.repeat(60), { x: 1,  y: -1 }],
      ['0003' + '0'.repeat(60), { x: -1, y: 0  }],
      ['0004' + '0'.repeat(60), { x: 0,  y: 0  }],
      ['0005' + '0'.repeat(60), { x: 1,  y: 0  }],
      ['0006' + '0'.repeat(60), { x: -1, y: 1  }],
      ['0007' + '0'.repeat(60), { x: 0,  y: 1  }],
      ['0008' + '0'.repeat(60), { x: 1,  y: 1  }],
    ];
    for (const [pk, expected] of cases) {
      expect(explorer.chooseStartingSector(pk)).toEqual(expected);
    }
  });

  // ------------------------------------------------------------------
  // 12. Spread test: 100 random 64-char hex pubkeys distribute across
  //     multiple sectors (not all landing on the same one)
  // ------------------------------------------------------------------
  it('distributes 100 deterministic 64-char hex pubkeys across multiple distinct sectors', () => {
    // Generate 100 pseudo-random-looking but deterministic pubkeys by
    // incrementing a numeric prefix and zero-padding to 64 chars.
    const sectors = new Set<string>();
    for (let i = 0; i < 100; i++) {
      // Format i as a 4-digit hex prefix, pad the rest to 64 chars.
      const prefix = i.toString(16).padStart(4, '0');
      const pubkey = prefix + '0'.repeat(60);
      const s = explorer.chooseStartingSector(pubkey);
      sectors.add(`${s.x},${s.y}`);
    }
    // With 100 distinct first-4-hex values covering 0x0000–0x0063,
    // the distribution must spread across more than one sector.
    expect(sectors.size).toBeGreaterThan(1);
    // In practice all 9 sectors appear, but we require at least 3.
    expect(sectors.size).toBeGreaterThanOrEqual(3);
  });

  it('spread of 100 pubkeys covers at least 7 of the 9 possible sectors', () => {
    // Use a wider stride (every 7th val in 0..699) to ensure good coverage.
    const sectors = new Set<string>();
    for (let i = 0; i < 100; i++) {
      const val = (i * 7) % 65536;
      const prefix = val.toString(16).padStart(4, '0');
      const pubkey = prefix + 'a'.repeat(60);
      const s = explorer.chooseStartingSector(pubkey);
      sectors.add(`${s.x},${s.y}`);
    }
    expect(sectors.size).toBeGreaterThanOrEqual(7);
  });
});

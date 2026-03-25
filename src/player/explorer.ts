import type { Coords, TerrainType } from '../shared/types.js';
import { MAX_EXPLORE_RADIUS } from '../shared/constants.js';

/** Terrain desirability score: more resource types = more desirable. */
const TERRAIN_SCORE: Record<string, number> = {
  crystalline: 3, // CRYSTAL + PLASMA
  volcanic: 2,    // ORE + CRYSTAL
  plains: 1,      // CRYSTAL only
  barren: 1,      // ORE only
};

export class Explorer {
  private visited: Set<string> = new Set();
  private currentSector: Coords | null = null;
  /** Terrain type for sectors we've received state for. */
  private knownTerrain: Map<string, TerrainType> = new Map();

  getCurrentSector(): Coords | null {
    return this.currentSector;
  }

  getVisited(): Set<string> {
    return this.visited;
  }

  markVisited(coords: Coords): void {
    this.visited.add(`${coords.x},${coords.y}`);
    this.currentSector = coords;
  }

  /** Record the terrain type for a sector (from sector:state broadcasts). */
  recordTerrain(coords: Coords, terrain: TerrainType): void {
    this.knownTerrain.set(`${coords.x},${coords.y}`, terrain);
  }

  /** Get known terrain for a sector, or undefined if not yet seen. */
  getTerrain(coords: Coords): TerrainType | undefined {
    return this.knownTerrain.get(`${coords.x},${coords.y}`);
  }

  /**
   * Choose starting sector. With a pubkey, deterministically pick a sector
   * in the initial 3x3 grid to spread bots across sectors.
   * Without a pubkey, defaults to origin (0,0).
   */
  chooseStartingSector(pubkeyHex?: string): Coords {
    if (!pubkeyHex || pubkeyHex.length < 4) return { x: 0, y: 0 };
    // Use first 4 hex chars to pick a sector in the [-1,1] range
    const val = parseInt(pubkeyHex.slice(0, 4), 16);
    const x = (val % 3) - 1;
    const y = (Math.floor(val / 3) % 3) - 1;
    return { x, y };
  }

  // Choose next sector to explore - spiral outward, prefer unvisited
  // When multiple unvisited adjacent sectors exist, prefer those with
  // known resource-rich terrain (crystalline > volcanic > others).
  chooseNextSector(adjacentSectors: Coords[]): Coords | null {
    // First, try unvisited adjacent sectors (prefer resource-rich terrain)
    const unvisited = adjacentSectors.filter(
      adj => !this.visited.has(`${adj.x},${adj.y}`),
    );
    if (unvisited.length > 0) {
      // Sort by terrain desirability (highest first), unknowns in middle
      unvisited.sort((a, b) => {
        const ta = this.knownTerrain.get(`${a.x},${a.y}`);
        const tb = this.knownTerrain.get(`${b.x},${b.y}`);
        const sa = ta ? (TERRAIN_SCORE[ta] ?? 1) : 1.5;
        const sb = tb ? (TERRAIN_SCORE[tb] ?? 1) : 1.5;
        return sb - sa;
      });
      return unvisited[0];
    }

    // All adjacent visited - spiral outward looking for unvisited sectors
    // Start from the initial grid, then expand outward in rings
    const maxRadius = MAX_EXPLORE_RADIUS > 0 ? MAX_EXPLORE_RADIUS : 50;

    // Search in expanding rings from current position
    for (let r = 1; r <= maxRadius; r++) {
      const ring = this.getRing(r);
      for (const coords of ring) {
        const key = `${coords.x},${coords.y}`;
        if (!this.visited.has(key)) {
          return coords;
        }
      }
    }

    // All reachable sectors visited - cycle back through adjacent ones
    // Use visited count as a deterministic index to avoid Math.random()
    if (adjacentSectors.length > 0) {
      return adjacentSectors[this.visited.size % adjacentSectors.length];
    }

    return null;
  }

  /**
   * Get all coordinates forming a ring at distance `r` from the origin.
   * Returns coordinates in a deterministic order for consistent exploration.
   */
  private getRing(r: number): Coords[] {
    const coords: Coords[] = [];
    // Top edge: (-r,r) to (r,r)
    for (let x = -r; x <= r; x++) coords.push({ x, y: r });
    // Bottom edge: (-r,-r) to (r,-r)
    for (let x = -r; x <= r; x++) coords.push({ x, y: -r });
    // Left edge: (-r,-r+1) to (-r,r-1)
    for (let y = -r + 1; y < r; y++) coords.push({ x: -r, y });
    // Right edge: (r,-r+1) to (r,r-1)
    for (let y = -r + 1; y < r; y++) coords.push({ x: r, y });
    return coords;
  }

  /**
   * Choose a fallback sector when the current sector is inaccessible
   * (e.g. overcrowded or rate-limited). Picks the nearest unvisited sector
   * using the spiral search, skipping the current position.
   */
  chooseFallbackSector(): Coords | null {
    const maxRadius = MAX_EXPLORE_RADIUS > 0 ? MAX_EXPLORE_RADIUS : 50;

    for (let r = 1; r <= maxRadius; r++) {
      const ring = this.getRing(r);
      for (const coords of ring) {
        const key = `${coords.x},${coords.y}`;
        if (!this.visited.has(key)) {
          return coords;
        }
      }
    }

    return null;
  }

  // Get total sectors explored
  getSectorsExploredCount(): number {
    return this.visited.size;
  }
}

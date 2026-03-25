import type { Coords } from '../shared/types.js';
import { GRID_SIZE, MAX_EXPLORE_RADIUS } from '../shared/constants.js';

export class Explorer {
  private visited: Set<string> = new Set();
  private currentSector: Coords | null = null;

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

  // Choose starting sector - center of the grid
  chooseStartingSector(): Coords {
    return { x: 0, y: 0 };
  }

  // Choose next sector to explore - spiral outward, prefer unvisited
  chooseNextSector(adjacentSectors: Coords[]): Coords | null {
    // First, try unvisited adjacent sectors
    for (const adj of adjacentSectors) {
      const key = `${adj.x},${adj.y}`;
      if (!this.visited.has(key)) {
        return adj;
      }
    }

    // All adjacent visited - spiral outward looking for unvisited sectors
    // Start from the initial grid, then expand outward in rings
    const maxRadius = MAX_EXPLORE_RADIUS > 0 ? MAX_EXPLORE_RADIUS : 50;
    const currentRadius = this.currentSector
      ? Math.max(Math.abs(this.currentSector.x), Math.abs(this.currentSector.y))
      : 0;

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
    if (adjacentSectors.length > 0) {
      return adjacentSectors[Math.floor(Math.random() * adjacentSectors.length)];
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

  // Get total sectors explored
  getSectorsExploredCount(): number {
    return this.visited.size;
  }
}

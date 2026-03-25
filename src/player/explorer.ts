import type { Coords } from '../shared/types.js';
import { GRID_SIZE } from '../shared/constants.js';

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

    // All adjacent visited - find any unvisited sector in the grid
    const half = Math.floor(GRID_SIZE / 2);
    for (let x = -half; x <= half; x++) {
      for (let y = -half; y <= half; y++) {
        const key = `${x},${y}`;
        if (!this.visited.has(key)) {
          return { x, y };
        }
      }
    }

    // All sectors visited - cycle back through them, starting with the one
    // we've been away from longest (just return first adjacent for simplicity)
    if (adjacentSectors.length > 0) {
      return adjacentSectors[Math.floor(Math.random() * adjacentSectors.length)];
    }

    return null;
  }

  // Get total sectors explored
  getSectorsExploredCount(): number {
    return this.visited.size;
  }
}

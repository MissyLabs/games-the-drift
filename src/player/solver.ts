import type { Challenge } from '../shared/types.js';
import { solveChallenge, solveAnyChallenge } from '../host/challenge-generator.js';

export class Solver {
  private solving = false;
  private solvedCount = 0;

  isSolving(): boolean {
    return this.solving;
  }

  getSolvedCount(): number {
    return this.solvedCount;
  }

  // Attempt to solve a challenge. Returns solution or null.
  async solve(challenge: Challenge): Promise<{ preimage: string; nonce: number } | null> {
    if (this.solving) return null;
    this.solving = true;

    try {
      // Run in a microtask to not block the event loop too long
      const result = await new Promise<{ preimage: string; nonce: number } | null>((resolve) => {
        // Use setImmediate to yield to the event loop
        setImmediate(() => {
          const solution = solveAnyChallenge(challenge);
          resolve(solution);
        });
      });

      if (result) {
        this.solvedCount++;
      }
      return result;
    } finally {
      this.solving = false;
    }
  }
}

/**
 * Edge case tests for resource transfer validation logic.
 *
 * Tests the transfer validation rules:
 * - Amount validation (positive integers only)
 * - Balance caps (MAX_RESOURCE_BALANCE)
 * - Multi-resource transfers
 * - Zero and negative amounts
 * - Floating point amounts
 */

import { describe, it, expect } from 'vitest';
import { MAX_RESOURCE_BALANCE } from '../src/shared/constants.js';
import type { ResourceInventory } from '../src/shared/types.js';

// ---------------------------------------------------------------------------
// Transfer validation logic (extracted from drift-host.ts handleResourceTransfer)
// ---------------------------------------------------------------------------

function validateTransferAmounts(resources: Record<string, number>): string | null {
  for (const [resource, amount] of Object.entries(resources)) {
    if (typeof amount !== 'number' || amount <= 0 || !Number.isInteger(amount)) {
      return `Invalid transfer amount for ${resource}`;
    }
  }
  return null;
}

function checkSufficientResources(
  inventory: ResourceInventory,
  resources: Record<string, number>,
): string | null {
  for (const [resource, amount] of Object.entries(resources)) {
    if ((inventory[resource] ?? 0) < amount) {
      return `Insufficient ${resource}`;
    }
  }
  return null;
}

function executeTransfer(
  senderInv: ResourceInventory,
  recipientInv: ResourceInventory,
  resources: Record<string, number>,
): void {
  for (const [resource, amount] of Object.entries(resources)) {
    senderInv[resource] = (senderInv[resource] ?? 0) - amount;
    recipientInv[resource] = Math.min(
      MAX_RESOURCE_BALANCE,
      (recipientInv[resource] ?? 0) + amount,
    );
  }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Resource transfer validation', () => {
  describe('amount validation', () => {
    it('accepts valid positive integer amounts', () => {
      expect(validateTransferAmounts({ CRYSTAL: 10 })).toBeNull();
      expect(validateTransferAmounts({ ORE: 1 })).toBeNull();
      expect(validateTransferAmounts({ PLASMA: 9999 })).toBeNull();
    });

    it('rejects zero amounts', () => {
      expect(validateTransferAmounts({ CRYSTAL: 0 })).not.toBeNull();
    });

    it('rejects negative amounts', () => {
      expect(validateTransferAmounts({ CRYSTAL: -5 })).not.toBeNull();
    });

    it('rejects floating point amounts', () => {
      expect(validateTransferAmounts({ CRYSTAL: 1.5 })).not.toBeNull();
    });

    it('rejects NaN', () => {
      expect(validateTransferAmounts({ CRYSTAL: NaN })).not.toBeNull();
    });

    it('rejects Infinity', () => {
      expect(validateTransferAmounts({ CRYSTAL: Infinity })).not.toBeNull();
    });

    it('rejects negative Infinity', () => {
      expect(validateTransferAmounts({ CRYSTAL: -Infinity })).not.toBeNull();
    });

    it('validates all resources in a multi-resource transfer', () => {
      expect(validateTransferAmounts({ CRYSTAL: 10, ORE: 5 })).toBeNull();
      expect(validateTransferAmounts({ CRYSTAL: 10, ORE: -5 })).not.toBeNull();
    });

    it('validates empty transfer object', () => {
      // Empty transfer is technically valid (no invalid amounts)
      expect(validateTransferAmounts({})).toBeNull();
    });
  });

  describe('sufficient resources check', () => {
    it('passes when sender has exact amount', () => {
      expect(checkSufficientResources({ CRYSTAL: 10 }, { CRYSTAL: 10 })).toBeNull();
    });

    it('passes when sender has more than needed', () => {
      expect(checkSufficientResources({ CRYSTAL: 100 }, { CRYSTAL: 10 })).toBeNull();
    });

    it('fails when sender has insufficient resources', () => {
      expect(checkSufficientResources({ CRYSTAL: 5 }, { CRYSTAL: 10 })).not.toBeNull();
    });

    it('fails when sender has zero of requested resource', () => {
      expect(checkSufficientResources({ CRYSTAL: 0 }, { CRYSTAL: 1 })).not.toBeNull();
    });

    it('fails when sender lacks a resource type entirely', () => {
      expect(checkSufficientResources({}, { ORE: 5 })).not.toBeNull();
    });

    it('checks all resource types in multi-resource transfer', () => {
      expect(checkSufficientResources(
        { CRYSTAL: 100, ORE: 50 },
        { CRYSTAL: 10, ORE: 5 },
      )).toBeNull();

      expect(checkSufficientResources(
        { CRYSTAL: 100, ORE: 2 },
        { CRYSTAL: 10, ORE: 5 },
      )).not.toBeNull();
    });
  });

  describe('transfer execution', () => {
    it('deducts from sender and adds to recipient', () => {
      const sender: ResourceInventory = { CRYSTAL: 100 };
      const recipient: ResourceInventory = { CRYSTAL: 50 };
      executeTransfer(sender, recipient, { CRYSTAL: 20 });
      expect(sender.CRYSTAL).toBe(80);
      expect(recipient.CRYSTAL).toBe(70);
    });

    it('caps recipient at MAX_RESOURCE_BALANCE', () => {
      const sender: ResourceInventory = { CRYSTAL: 1000 };
      const recipient: ResourceInventory = { CRYSTAL: 9990 };
      executeTransfer(sender, recipient, { CRYSTAL: 100 });
      expect(sender.CRYSTAL).toBe(900);
      expect(recipient.CRYSTAL).toBe(MAX_RESOURCE_BALANCE);
    });

    it('handles multi-resource transfer', () => {
      const sender: ResourceInventory = { CRYSTAL: 100, ORE: 50 };
      const recipient: ResourceInventory = { CRYSTAL: 0, ORE: 0 };
      executeTransfer(sender, recipient, { CRYSTAL: 10, ORE: 5 });
      expect(sender.CRYSTAL).toBe(90);
      expect(sender.ORE).toBe(45);
      expect(recipient.CRYSTAL).toBe(10);
      expect(recipient.ORE).toBe(5);
    });

    it('initializes missing resource types to 0 before transfer', () => {
      const sender: ResourceInventory = { CRYSTAL: 100 };
      const recipient: ResourceInventory = {};
      executeTransfer(sender, recipient, { CRYSTAL: 10 });
      expect(recipient.CRYSTAL).toBe(10);
    });

    it('handles transfer of resource sender does not have (goes negative)', () => {
      // In practice this is blocked by checkSufficientResources, but
      // testing the raw execution behavior
      const sender: ResourceInventory = {};
      const recipient: ResourceInventory = {};
      executeTransfer(sender, recipient, { PLASMA: 5 });
      expect(sender.PLASMA).toBe(-5);
      expect(recipient.PLASMA).toBe(5);
    });
  });
});

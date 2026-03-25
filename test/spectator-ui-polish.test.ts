/**
 * Tests for spectator UI polish improvements (session 16).
 *
 * Covers:
 * - HTML: color legend, event filters, leaderboard tooltips
 * - app.js: event filtering logic, teleport event handling, node tooltips
 * - style.css: filter button styles, teleport event color, legend styles
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

const publicDir = join(process.cwd(), 'src', 'spectator', 'public');
const html = readFileSync(join(publicDir, 'index.html'), 'utf-8');
const css = readFileSync(join(publicDir, 'style.css'), 'utf-8');
const js = readFileSync(join(publicDir, 'app.js'), 'utf-8');

// ---------------------------------------------------------------------------
// HTML structure tests
// ---------------------------------------------------------------------------

describe('spectator HTML polish', () => {
  it('includes color legend element', () => {
    expect(html).toContain('id="color-legend"');
    expect(html).toContain('title="Resource colors"');
  });

  it('includes event filter buttons', () => {
    expect(html).toContain('id="event-filters"');
    expect(html).toContain('data-filter="all"');
    expect(html).toContain('data-filter="claim"');
    expect(html).toContain('data-filter="build"');
    expect(html).toContain('data-filter="player"');
    expect(html).toContain('data-filter="alliance"');
  });

  it('leaderboard headers have descriptive titles', () => {
    expect(html).toContain('title="Overall weighted score');
    expect(html).toContain('title="Territory score');
    expect(html).toContain('title="Exploration score');
    expect(html).toContain('title="Cooperation score');
  });

  it('filter buttons have tooltip titles', () => {
    expect(html).toContain('title="Show all events"');
    expect(html).toContain('title="Claims only"');
    expect(html).toContain('title="Builds &amp; upgrades"');
    expect(html).toContain('title="Joins, leaves, teleports"');
    expect(html).toContain('title="Alliances &amp; transfers"');
  });
});

// ---------------------------------------------------------------------------
// CSS style tests
// ---------------------------------------------------------------------------

describe('spectator CSS polish', () => {
  it('has filter button styles', () => {
    expect(css).toContain('.filter-btn');
    expect(css).toContain('.filter-btn.active');
    expect(css).toContain('.filter-btn:hover');
  });

  it('has teleport event type color', () => {
    expect(css).toContain('.event-type-teleport');
    expect(css).toContain('--accent-cyan');
  });

  it('has color legend styles', () => {
    expect(css).toContain('#color-legend');
    expect(css).toContain('.legend-item');
    expect(css).toContain('.legend-dot');
  });

  it('has tick pulse animation', () => {
    expect(css).toContain('.sector-cell.tick-pulse');
    expect(css).toContain('@keyframes tickPulse');
  });
});

// ---------------------------------------------------------------------------
// JavaScript logic tests
// ---------------------------------------------------------------------------

describe('spectator JS polish', () => {
  it('handles teleport:used event type', () => {
    expect(js).toContain("case 'teleport:used':");
  });

  it('formats teleport event description', () => {
    expect(js).toContain("case 'teleport:used':");
    expect(js).toContain('teleported');
  });

  it('maps teleport to event type class', () => {
    expect(js).toContain("type.includes('teleport')");
    expect(js).toContain('event-type-teleport');
  });

  it('has event filter category mapping function', () => {
    expect(js).toContain('function eventFilterCategory');
    expect(js).toContain("return 'claim'");
    expect(js).toContain("return 'build'");
    expect(js).toContain("return 'player'");
    expect(js).toContain("return 'alliance'");
  });

  it('has applyFilter function', () => {
    expect(js).toContain('function applyFilter');
    expect(js).toContain('activeFilter');
  });

  it('adds data-category to event log entries', () => {
    expect(js).toContain('entry.dataset.category');
  });

  it('respects active filter for new entries', () => {
    // Both category and bot filters are checked before hiding entries
    expect(js).toContain("activeFilter === 'all'");
    expect(js).toContain("activeBotFilter === 'all'");
    expect(js).toContain("entry.style.display");
  });

  it('renders color legend on init', () => {
    expect(js).toContain('function renderColorLegend');
    expect(js).toContain('renderColorLegend()');
    expect(js).toContain('Crystal');
    expect(js).toContain('Ore');
    expect(js).toContain('Plasma');
  });

  it('renders rich node tooltips with owner and structures', () => {
    expect(js).toContain("tooltip += ' - Owner: '");
    expect(js).toContain("tooltip += ' | '");
  });

  it('event filter click handler is wired up', () => {
    expect(js).toContain("eventFilters.addEventListener('click'");
    expect(js).toContain("btn.dataset.filter");
  });
});

// ---------------------------------------------------------------------------
// Teleport spectator event in spectator-publisher
// ---------------------------------------------------------------------------

describe('SpectatorPublisher teleport event', () => {
  it('teleportUsed method exists', async () => {
    const { SpectatorPublisher } = await import('../src/host/spectator-publisher.js');
    expect(typeof SpectatorPublisher.prototype.teleportUsed).toBe('function');
  });

  it('publishes teleport:used event with correct fields', async () => {
    const { SpectatorPublisher } = await import('../src/host/spectator-publisher.js');

    let published: Record<string, unknown> | null = null;
    const mockNode = {
      broadcast: async (_tags: string[], data: Uint8Array) => {
        published = JSON.parse(new TextDecoder().decode(data));
      },
    } as any;

    const publisher = new SpectatorPublisher(mockNode);
    await publisher.teleportUsed('a'.repeat(64), { x: 0, y: 0 }, { x: 2, y: 2 }, 10);

    expect(published).not.toBeNull();
    expect(published!.event).toBe('teleport:used');
    expect(published!.playerPubkey).toBe('a'.repeat(64));
    expect(published!.fromSector).toEqual({ x: 0, y: 0 });
    expect(published!.toSector).toEqual({ x: 2, y: 2 });
    expect(published!.tick).toBe(10);
  });
});

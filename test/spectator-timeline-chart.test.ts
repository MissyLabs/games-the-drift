/**
 * Tests for the production timeline chart in the spectator UI (session 18).
 *
 * Covers:
 * - HTML: timeline panel structure
 * - CSS: timeline chart styles
 * - JS: trackTimeline(), renderTimeline(), data tracking, chart rendering
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

const publicDir = join(process.cwd(), 'src', 'spectator', 'public');
const html = readFileSync(join(publicDir, 'index.html'), 'utf-8');
const css = readFileSync(join(publicDir, 'style.css'), 'utf-8');
const js = readFileSync(join(publicDir, 'app.js'), 'utf-8');

// ---------------------------------------------------------------------------
// HTML
// ---------------------------------------------------------------------------

describe('spectator HTML - timeline panel', () => {
  it('includes timeline panel section', () => {
    expect(html).toContain('id="timeline-panel"');
  });

  it('includes timeline-chart container', () => {
    expect(html).toContain('id="timeline-chart"');
  });

  it('has Production Timeline heading', () => {
    expect(html).toContain('Production Timeline');
  });

  it('has initial placeholder text', () => {
    expect(html).toContain('Waiting for data...');
  });

  it('timeline panel appears before details panel', () => {
    const timelineIdx = html.indexOf('id="timeline-panel"');
    const detailsIdx = html.indexOf('id="details-panel"');
    expect(timelineIdx).toBeLessThan(detailsIdx);
  });
});

// ---------------------------------------------------------------------------
// CSS
// ---------------------------------------------------------------------------

describe('spectator CSS - timeline chart', () => {
  it('has timeline-chart styles', () => {
    expect(css).toContain('#timeline-chart');
    expect(css).toContain('min-height: 80px');
  });

  it('has responsive SVG sizing', () => {
    expect(css).toContain('#timeline-chart svg');
    expect(css).toContain('width: 100%');
  });
});

// ---------------------------------------------------------------------------
// JavaScript
// ---------------------------------------------------------------------------

describe('spectator JS - trackTimeline', () => {
  it('defines trackTimeline function', () => {
    expect(js).toContain('function trackTimeline()');
  });

  it('defines timeline data array', () => {
    expect(js).toContain('var timeline = []');
  });

  it('defines TIMELINE_MAX constant', () => {
    expect(js).toContain('var TIMELINE_MAX = 60');
  });

  it('early returns when no world data', () => {
    expect(js).toContain('!world || !world.sectors) return');
  });

  it('tracks production, claims, and structures', () => {
    expect(js).toContain('production += n.productionRate');
    // trackTimeline has its own claims counter
    const fn = js.substring(js.indexOf('function trackTimeline()'), js.indexOf('function renderTimeline()'));
    expect(fn).toContain('claims++');
    expect(fn).toContain('structures += n.structures.length');
  });

  it('avoids duplicate tick entries', () => {
    expect(js).toContain('timeline[timeline.length - 1].tick === tick');
  });

  it('limits timeline to TIMELINE_MAX entries', () => {
    expect(js).toContain('timeline.length > TIMELINE_MAX');
    expect(js).toContain('timeline.shift()');
  });

  it('is called on snapshot', () => {
    const snapshotSection = js.substring(
      js.indexOf("case 'snapshot':"),
      js.indexOf("case 'event':")
    );
    expect(snapshotSection).toContain('trackTimeline()');
  });

  it('is called on tick', () => {
    const tickStart = js.indexOf("case 'tick':");
    const tickSection = js.substring(tickStart, tickStart + 300);
    expect(tickSection).toContain('trackTimeline()');
  });
});

describe('spectator JS - renderTimeline', () => {
  it('defines renderTimeline function', () => {
    expect(js).toContain('function renderTimeline()');
  });

  it('references timeline-chart element', () => {
    expect(js).toContain("getElementById('timeline-chart')");
  });

  it('shows placeholder when insufficient data', () => {
    expect(js).toContain('timeline.length < 2');
    expect(js).toContain('Waiting for data...');
  });

  it('renders SVG chart element', () => {
    const fn = js.substring(js.indexOf('function renderTimeline()'), js.indexOf('// -------', js.indexOf('function renderTimeline()') + 1));
    expect(fn).toContain('<svg');
    expect(fn).toContain('</svg>');
  });

  it('draws three series: production, claims, structures', () => {
    expect(js).toContain("key: 'production'");
    expect(js).toContain("key: 'claims'");
    expect(js).toContain("key: 'structures'");
  });

  it('uses distinct colors for each series', () => {
    expect(js).toContain("color: '#06b6d4'"); // production cyan
    expect(js).toContain("color: '#10b981'"); // claims green
    expect(js).toContain("color: '#3b82f6'"); // structures blue
  });

  it('renders grid lines', () => {
    const fn = js.substring(js.indexOf('function renderTimeline()'), js.indexOf('function renderTimeline()') + 2000);
    expect(fn).toContain('stroke="#374151"');
  });

  it('renders Y-axis labels', () => {
    const fn = js.substring(js.indexOf('function renderTimeline()'), js.indexOf('function renderTimeline()') + 2000);
    expect(fn).toContain('globalMax');
    expect(fn).toContain('font-size="8"');
  });

  it('renders chart legend', () => {
    const fn = js.substring(js.indexOf('function renderTimeline()'), js.indexOf('function renderTimeline()') + 2000);
    expect(fn).toContain('Prod');
    expect(fn).toContain('Claims');
    expect(fn).toContain('Struct');
  });

  it('uses polyline for chart lines', () => {
    const fn = js.substring(js.indexOf('function renderTimeline()'), js.indexOf('function renderTimeline()') + 2000);
    expect(fn).toContain('<polyline');
  });

  it('is called on snapshot', () => {
    const snapshotSection = js.substring(
      js.indexOf("case 'snapshot':"),
      js.indexOf("case 'event':")
    );
    expect(snapshotSection).toContain('renderTimeline()');
  });

  it('is called on tick', () => {
    const tickStart = js.indexOf("case 'tick':");
    const tickSection = js.substring(tickStart, tickStart + 300);
    expect(tickSection).toContain('renderTimeline()');
  });
});

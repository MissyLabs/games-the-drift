/**
 * Tests for the spectator mini-map feature (session 18).
 *
 * Covers:
 * - HTML: minimap container and canvas element
 * - CSS: minimap positioning, cursor, opacity
 * - JS: renderMinimap(), canvas context, click navigation, bounds calculation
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

describe('spectator HTML - minimap', () => {
  it('includes minimap-container div', () => {
    expect(html).toContain('id="minimap-container"');
  });

  it('includes minimap canvas element', () => {
    expect(html).toContain('id="minimap"');
    expect(html).toContain('<canvas');
  });

  it('canvas has width and height attributes', () => {
    expect(html).toContain('width="120"');
    expect(html).toContain('height="120"');
  });

  it('minimap has a tooltip', () => {
    expect(html).toContain('title="World overview');
  });

  it('minimap is inside grid-panel', () => {
    const gridPanelStart = html.indexOf('id="grid-panel"');
    const minimapStart = html.indexOf('id="minimap-container"');
    const gridPanelEnd = html.indexOf('</section>', gridPanelStart);
    expect(minimapStart).toBeGreaterThan(gridPanelStart);
    expect(minimapStart).toBeLessThan(gridPanelEnd);
  });
});

// ---------------------------------------------------------------------------
// CSS
// ---------------------------------------------------------------------------

describe('spectator CSS - minimap', () => {
  it('has minimap-container styles', () => {
    expect(css).toContain('#minimap-container');
  });

  it('minimap is positioned absolute in bottom-right', () => {
    const section = css.substring(
      css.indexOf('#minimap-container {'),
      css.indexOf('#minimap-container:hover')
    );
    expect(section).toContain('position: absolute');
    expect(section).toContain('bottom: 8px');
    expect(section).toContain('right: 8px');
  });

  it('minimap has cursor pointer', () => {
    const section = css.substring(
      css.indexOf('#minimap-container {'),
      css.indexOf('#minimap-container:hover')
    );
    expect(section).toContain('cursor: pointer');
  });

  it('minimap has hover opacity change', () => {
    expect(css).toContain('#minimap-container:hover');
    expect(css).toContain('opacity: 1');
  });

  it('grid-panel has position relative for minimap', () => {
    // Find the standalone #grid-panel { block (not the "main > #grid-panel" flex rule)
    const standaloneIdx = css.indexOf('\n#grid-panel {');
    const gridPanelSection = css.substring(standaloneIdx, standaloneIdx + 300);
    expect(gridPanelSection).toContain('position: relative');
  });
});

// ---------------------------------------------------------------------------
// JavaScript
// ---------------------------------------------------------------------------

describe('spectator JS - renderMinimap', () => {
  it('defines renderMinimap function', () => {
    expect(js).toContain('function renderMinimap()');
  });

  it('gets canvas 2D context', () => {
    expect(js).toContain("getContext('2d')");
  });

  it('clears canvas before drawing', () => {
    expect(js).toContain('minimapCtx.clearRect');
  });

  it('computes world bounds from sectors', () => {
    const fn = js.substring(js.indexOf('function renderMinimap()'), js.indexOf('function renderMinimap()') + 1500);
    expect(fn).toContain('minX = Infinity');
    expect(fn).toContain('maxX = -Infinity');
  });

  it('draws sectors as colored squares', () => {
    const fn = js.substring(js.indexOf('function renderMinimap()'), js.indexOf('function renderMinimap()') + 2000);
    expect(fn).toContain('minimapCtx.fillRect');
  });

  it('colors sectors by dominant owner using getBotColor', () => {
    const fn = js.substring(js.indexOf('function renderMinimap()'), js.indexOf('function renderMinimap()') + 2000);
    expect(fn).toContain('getBotColor(topOwner)');
  });

  it('uses neutral color for unclaimed sectors', () => {
    const fn = js.substring(js.indexOf('function renderMinimap()'), js.indexOf('function renderMinimap()') + 2000);
    expect(fn).toContain("'#374151'");
  });

  it('draws selected sector indicator', () => {
    const fnStart = js.indexOf('function renderMinimap()');
    const fnEnd = js.indexOf('// Click on minimap');
    const fn = js.substring(fnStart, fnEnd);
    expect(fn).toContain('selectedSector');
    expect(fn).toContain('minimapCtx.strokeRect');
    expect(fn).toContain("'#06b6d4'");
  });

  it('is called on snapshot', () => {
    const snapshotSection = js.substring(
      js.indexOf("case 'snapshot':"),
      js.indexOf("case 'event':")
    );
    expect(snapshotSection).toContain('renderMinimap()');
  });
});

describe('spectator JS - minimap click navigation', () => {
  it('adds click listener to minimap canvas', () => {
    expect(js).toContain("minimapCanvas.addEventListener('click'");
  });

  it('calculates clicked sector coordinates', () => {
    const clickStart = js.indexOf("minimapCanvas.addEventListener('click'");
    const clickEnd = js.indexOf('// -------', clickStart);
    const clickSection = js.substring(clickStart, clickEnd);
    expect(clickSection).toContain('getBoundingClientRect');
    expect(clickSection).toContain('Math.floor');
  });

  it('updates selectedSector on click', () => {
    const clickStart = js.indexOf("minimapCanvas.addEventListener('click'");
    const clickEnd = js.indexOf('// -------', clickStart);
    const clickSection = js.substring(clickStart, clickEnd);
    expect(clickSection).toContain('selectedSector = { x: clickX, y: clickY }');
  });

  it('re-renders grid and details after minimap click', () => {
    const clickStart = js.indexOf("minimapCanvas.addEventListener('click'");
    const clickEnd = js.indexOf('// -------', clickStart);
    const clickSection = js.substring(clickStart, clickEnd);
    expect(clickSection).toContain('renderGrid()');
    expect(clickSection).toContain('renderSectorDetails(selectedSector)');
    expect(clickSection).toContain('renderMinimap()');
  });
});

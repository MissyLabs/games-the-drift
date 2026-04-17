/**
 * Tests for Session 17 spectator UI enhancements.
 *
 * Covers:
 * - HTML: game stats panel, stat spans
 * - CSS: stat-row/stat-label styles, health bars, teleporter overlay
 * - app.js: renderStats, uptime, teleporter visualization, heat map,
 *           keyboard shortcuts, structure health bars
 * - spectator-server.ts: security headers, WorldSnapshot type fields
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const js = readFileSync(join(__dirname, '..', 'src', 'spectator', 'public', 'app.js'), 'utf-8');
const html = readFileSync(join(__dirname, '..', 'src', 'spectator', 'public', 'index.html'), 'utf-8');
const css = readFileSync(join(__dirname, '..', 'src', 'spectator', 'public', 'style.css'), 'utf-8');
const server = readFileSync(join(__dirname, '..', 'src', 'spectator', 'spectator-server.ts'), 'utf-8');

// ---------------------------------------------------------------------------
// Game Stats Panel
// ---------------------------------------------------------------------------

describe('game stats panel - HTML', () => {
  it('has #stats-panel section', () => {
    expect(html).toContain('id="stats-panel"');
  });

  it('has stat-sectors span', () => {
    expect(html).toContain('id="stat-sectors"');
  });

  it('has stat-claims span', () => {
    expect(html).toContain('id="stat-claims"');
  });

  it('has stat-structures span', () => {
    expect(html).toContain('id="stat-structures"');
  });

  it('has stat-teleporters span', () => {
    expect(html).toContain('id="stat-teleporters"');
  });

  it('has stat-alliances span', () => {
    expect(html).toContain('id="stat-alliances"');
  });
});

describe('game stats panel - CSS', () => {
  it('has .stat-row style', () => {
    expect(css).toContain('.stat-row');
  });

  it('has .stat-label style', () => {
    expect(css).toContain('.stat-label');
  });
});

describe('game stats panel - JS', () => {
  it('has renderStats function', () => {
    expect(js).toContain('function renderStats');
  });

  it('updates statSectors element', () => {
    expect(js).toContain('statSectors');
  });

  it('updates statClaims element', () => {
    expect(js).toContain('statClaims');
  });

  it('updates statStructures element', () => {
    expect(js).toContain('statStructures');
  });

  it('updates statTeleporters element', () => {
    expect(js).toContain('statTeleporters');
  });

  it('updates statAlliances element', () => {
    expect(js).toContain('statAlliances');
  });

  it('snapshot handler calls renderStats', () => {
    // The snapshot case should call renderStats()
    expect(js).toContain('renderStats()');
  });
});

// ---------------------------------------------------------------------------
// Uptime Display
// ---------------------------------------------------------------------------

describe('uptime display - JS', () => {
  it('calculates uptimeSec from world.startTime', () => {
    expect(js).toContain('world.startTime');
    expect(js).toContain('uptimeSec');
  });

  it('formats uptime with hours, minutes, and seconds', () => {
    expect(js).toContain("h + 'h '");
    expect(js).toContain("m + 'm '");
    // seconds variable is concatenated into the uptime string ending with 's)'
    expect(js).toContain("s + 's)'");
  });

  it('updates knownTickInterval from world snapshot', () => {
    expect(js).toContain('world.tickInterval');
    expect(js).toContain('knownTickInterval = world.tickInterval');
  });
});

// ---------------------------------------------------------------------------
// Teleporter Network Visualization
// ---------------------------------------------------------------------------

describe('teleporter network visualization - JS', () => {
  it('has renderTeleporterLinks function', () => {
    expect(js).toContain('function renderTeleporterLinks');
  });

  it('creates SVG element with id teleporter-overlay', () => {
    expect(js).toContain("svg.id = 'teleporter-overlay'");
  });

  it('filters structures for teleporter type', () => {
    expect(js).toContain("st.type === 'teleporter'");
  });

  it('requires buildProgress >= 100 for completed teleporters', () => {
    expect(js).toContain('st.buildProgress >= 100');
  });

  it('draws lines between teleporter sector pairs', () => {
    expect(js).toContain("'line'");
    expect(js).toContain("setAttribute('x1'");
    expect(js).toContain("setAttribute('x2'");
  });

  it('calls renderTeleporterLinks when a teleporter structure is built', () => {
    expect(js).toContain("e.structure === 'teleporter'");
    expect(js).toContain('renderTeleporterLinks()');
  });
});

describe('teleporter network visualization - CSS', () => {
  it('has #teleporter-overlay style with absolute positioning', () => {
    expect(css).toContain('#teleporter-overlay');
    expect(css).toContain('position: absolute');
  });

  it('sets pointer-events none on overlay', () => {
    expect(css).toContain('pointer-events: none');
  });
});

// ---------------------------------------------------------------------------
// Sector Heat Map
// ---------------------------------------------------------------------------

describe('sector heat map - JS', () => {
  it('renderGrid delegates to terrainRenderer', () => {
    const fn = js.substring(js.indexOf('function renderGrid'), js.indexOf('function renderGrid') + 300);
    expect(fn).toContain('terrainRenderer.render(');
  });

  it('terrainRenderer is initialised from terrain-canvas element', () => {
    expect(js).toContain('terrain-canvas');
    expect(js).toContain('TerrainRenderer');
  });

  it('terrainRenderer.render is called with world and getBotColor', () => {
    const fn = js.substring(js.indexOf('function renderGrid'), js.indexOf('function renderGrid') + 300);
    expect(fn).toContain('getBotColor');
  });

  it('flashSector maps flash classes to color strings for canvas renderer', () => {
    const fn = js.substring(js.indexOf('function flashSector'), js.indexOf('function flashSector') + 500);
    expect(fn).toContain('terrainRenderer.flashSector(coords,');
    expect(fn).toContain('#10b981');
  });
});

// ---------------------------------------------------------------------------
// Keyboard Shortcuts
// ---------------------------------------------------------------------------

describe('keyboard shortcuts - JS', () => {
  it('has a keydown event listener on document', () => {
    expect(js).toContain("document.addEventListener('keydown'");
  });

  it('handles + key for zoom in', () => {
    expect(js).toContain("case '+':");
  });

  it('handles - key for zoom out', () => {
    expect(js).toContain("case '-':");
  });

  it('handles Escape key to deselect sector', () => {
    expect(js).toContain("case 'Escape':");
    expect(js).toContain('selectedSector = null');
  });

  it('handles arrow keys for sector navigation', () => {
    expect(js).toContain("case 'ArrowUp':");
    expect(js).toContain("case 'ArrowDown':");
    expect(js).toContain("case 'ArrowLeft':");
    expect(js).toContain("case 'ArrowRight':");
    expect(js).toContain('navigateSector(evt.key)');
  });

  it('has navigateSector function', () => {
    expect(js).toContain('function navigateSector');
  });

  it('excludes INPUT elements from keyboard shortcuts', () => {
    expect(js).toContain("evt.target.tagName === 'INPUT'");
  });

  it('excludes SELECT elements from keyboard shortcuts', () => {
    expect(js).toContain("evt.target.tagName === 'SELECT'");
  });

  it('excludes TEXTAREA elements from keyboard shortcuts', () => {
    expect(js).toContain("evt.target.tagName === 'TEXTAREA'");
  });
});

// ---------------------------------------------------------------------------
// Structure Health Bars
// ---------------------------------------------------------------------------

describe('structure health bars - JS', () => {
  it('renders health-bar div for completed structures', () => {
    expect(js).toContain('"health-bar"');
  });

  it('applies green color for health above 60%', () => {
    expect(js).toContain('var(--accent-green)');
    expect(js).toContain('healthPct > 60');
  });

  it('applies yellow color for health between 30% and 60%', () => {
    expect(js).toContain('var(--accent-yellow)');
    expect(js).toContain('healthPct > 30');
  });

  it('applies red color for health at or below 30%', () => {
    expect(js).toContain('var(--accent-red)');
  });

  it('only renders health bar for completed structures (buildProgress >= 100)', () => {
    expect(js).toContain('s.buildProgress >= 100');
  });
});

describe('structure health bars - CSS', () => {
  it('has .health-bar style', () => {
    expect(css).toContain('.health-bar');
  });

  it('has .health-fill style', () => {
    expect(css).toContain('.health-fill');
  });

  it('has transition for health bar width', () => {
    expect(css).toContain('transition: width');
  });

  it('has transition for health bar background', () => {
    expect(css).toContain('background 0.3s');
  });
});

// ---------------------------------------------------------------------------
// Security Headers
// ---------------------------------------------------------------------------

describe('security headers - server', () => {
  it('sets X-Content-Type-Options: nosniff', () => {
    expect(server).toContain("'X-Content-Type-Options': 'nosniff'");
  });

  it('sets X-Frame-Options: SAMEORIGIN', () => {
    expect(server).toContain("'X-Frame-Options': 'SAMEORIGIN'");
  });

  it('sets Cache-Control: no-cache for HTML responses', () => {
    expect(server).toContain("'no-cache'");
  });

  it('sets Cache-Control: public, max-age for static assets', () => {
    expect(server).toContain("'public, max-age=");
  });
});

// ---------------------------------------------------------------------------
// WorldSnapshot Type Fields
// ---------------------------------------------------------------------------

describe('WorldSnapshot type - server', () => {
  it('WorldSnapshot interface includes tickInterval field', () => {
    expect(server).toContain('tickInterval');
  });

  it('WorldSnapshot interface includes startTime field', () => {
    expect(server).toContain('startTime');
  });
});
